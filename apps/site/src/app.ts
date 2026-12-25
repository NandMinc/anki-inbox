import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { PREVIEW_LIMITS, type AgentResult, type AgentWork, type Candidate, type CardPreview, type InboxStatus, type Resolution } from '@anki-inbox/core';
import type { Config } from './config.ts';
import { IMAGE_BYTES, imageType } from './image.ts';
import { finishLogin, startLogin } from './google.ts';
import type { KeyScope, Store, User } from './store.ts';

type Env = { Variables: { user: User } };
type Access = 'session' | KeyScope;

const PAGES: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/about': ['about.html', 'text/html; charset=utf-8'],
  '/about.js': ['about.js', 'text/javascript; charset=utf-8'],
  '/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/icon-180.png': ['icon-180.png', 'image/png'],
};

/** `siteLooksFirst`: the site has its own dictionary, so the PC is only asked about words that isn't in. */
export function createApp(config: Config, store: Store, { siteLooksFirst = false } = {}): Hono<Env> {
  const app = new Hono<Env>();
  const secure = config.publicUrl.startsWith('https:');
  const redirectUri = `${config.publicUrl}/auth/google/callback`;
  const cookie = { httpOnly: true, sameSite: 'Lax', secure, path: '/' } as const;
  const allowed = (user: User) => config.allowedEmails.has(user.email.toLowerCase());

  /** Admits a signed-in browser and/or device keys of the given scopes. */
  const allow = (...access: Access[]): MiddlewareHandler<Env> => async (c, next) => {
    const secret = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    let user: User | null = null;
    if (secret) {
      const key = store.userByKey(secret);
      if (key && !access.includes(key.scope)) throw new HTTPException(403, { message: "This device key can't do that." });
      user = key?.user ?? null;
    } else if (access.includes('session')) {
      if (c.req.method !== 'GET' && c.req.header('origin') !== config.publicUrl) throw new HTTPException(403, { message: 'Wrong origin.' });
      user = store.userBySession(getCookie(c, 'session') ?? '');
    }
    if (!user || !allowed(user)) throw new HTTPException(401, { message: 'Not signed in.' });
    c.set('user', user);
    await next();
  };

  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message, message: error.message }, error.status);
    console.error(error);
    return c.json({ error: 'Something went wrong.' }, 500);
  });
  app.use(secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'self'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"] } }));
  const onError = () => { throw new HTTPException(413, { message: 'That is too big.' }); };
  const [small, picture] = [bodyLimit({ maxSize: 64 * 1024, onError }), bodyLimit({ maxSize: IMAGE_BYTES, onError })];
  app.use((c, next) => (c.req.method === 'PUT' && /^\/api\/captures\/[^/]+\/image$/.test(c.req.path) ? picture : small)(c, next));

  for (const [path, [file, type]] of Object.entries(PAGES)) {
    app.get(path, async (c) => c.body(await readFile(new URL(`../public/${file}`, import.meta.url)), 200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }));
  }
  app.get('/healthz', (c) => c.text('ok'));

  // Sign-in

  const enter = (c: Context, subject: string, email: string) => {
    if (!config.allowedEmails.has(email)) return c.redirect('/?error=not-invited');
    setCookie(c, 'session', store.signIn(subject, email).session, { ...cookie, maxAge: 30 * 24 * 60 * 60 });
    return c.redirect('/');
  };
  app.get('/api/login-options', (c) => c.json({ google: config.google !== null, dev: config.devUser !== null }));
  if (config.devUser) {
    const email = config.devUser;
    app.get('/auth/dev', (c) => enter(c, 'dev', email));
  }
  if (config.google) {
    const google = config.google;
    app.get('/auth/google', (c) => {
      const { url, state, verifier } = startLogin(google, redirectUri);
      setCookie(c, 'login', `${state}.${verifier}`, { ...cookie, maxAge: 600 });
      return c.redirect(url);
    });
    app.get('/auth/google/callback', async (c) => {
      const [state = '', verifier = ''] = (getCookie(c, 'login') ?? '').split('.');
      deleteCookie(c, 'login', cookie);
      const code = c.req.query('code');
      if (!code || !state || !same(state, c.req.query('state') ?? '')) return c.redirect('/?error=sign-in-failed');
      try {
        const user = await finishLogin(google, redirectUri, code, verifier);
        return enter(c, user.subject, user.email);
      } catch (error) {
        console.error(error);
        return c.redirect('/?error=sign-in-failed');
      }
    });
  }
  app.post('/auth/logout', allow('session'), (c) => {
    store.signOut(getCookie(c, 'session') ?? '');
    deleteCookie(c, 'session', cookie);
    return c.json({ ok: true });
  });
  app.get('/api/me', allow('session'), (c) => c.json({ email: c.var.user.email, autoPictures: store.autoPictures(c.var.user.id) }));
  app.patch('/api/me', allow('session'), async (c) => {
    const { autoPictures } = await readBody(c);
    if (typeof autoPictures !== 'boolean') throw new HTTPException(400, { message: 'autoPictures must be true or false.' });
    store.setAutoPictures(c.var.user.id, autoPictures);
    return c.json({ ok: true });
  });

  // Intake: every source posts here

  app.post('/api/captures', allow('session', 'capture', 'agent'), async (c) => {
    const body = await readBody(c);
    const source = isObject(body.source) ? body.source : {};
    const item = store.capture(c.var.user.id, {
      text: text(body.text, 'text', 100),
      sentence: optionalText(body.sentence, 'sentence', 1000),
      source: {
        kind: optionalText(source.kind, 'source.kind', 40) || 'unknown',
        title: optionalText(source.title, 'source.title', 300),
        url: optionalText(source.url, 'source.url', 2000),
      },
    });
    // `message` is what the iPhone Shortcut shows, for errors too.
    return c.json({ ...item, message: `Saved ${item.text}` }, 201);
  });

  // Review page

  app.get('/api/captures', allow('session'), (c) => {
    const status = c.req.query('status') ?? '';
    if (!['incoming', 'approved', 'added'].includes(status)) throw new HTTPException(400, { message: 'Unknown status.' });
    return c.json(store.list(c.var.user.id, status as InboxStatus));
  });
  app.post('/api/captures/approve-clear', allow('session'), (c) => c.json({ approved: store.approveClear(c.var.user.id) }));
  app.patch('/api/captures/:id', allow('session'), async (c) => {
    const body = await readBody(c);
    const changes = {
      text: body.text === undefined ? undefined : text(body.text, 'text', 100),
      sentence: optionalText(body.sentence, 'sentence', 1000),
    };
    return done(c, store.edit(c.var.user.id, c.req.param('id'), changes));
  });
  app.post('/api/captures/:id/approve', allow('session'), async (c) => {
    const { choice } = await readBody(c);
    const result = store.approve(c.var.user.id, c.req.param('id'), isObject(choice) ? (choice as unknown as Candidate) : undefined);
    if (result === 'needs-choice') throw new HTTPException(409, { message: 'Pick a reading first.' });
    if (result === 'not-looked-up') throw new HTTPException(409, { message: 'Your PC has to look this up first.' });
    if (result === 'not-in-dictionary') throw new HTTPException(409, { message: 'Not in your dictionaries. Edit the word first.' });
    return done(c, result === 'ok');
  });
  app.post('/api/captures/:id/unapprove', allow('session'), (c) => done(c, store.unapprove(c.var.user.id, c.req.param('id'))));
  app.delete('/api/captures/:id', allow('session'), (c) => done(c, store.delete(c.var.user.id, c.req.param('id'))));

  app.put('/api/captures/:id/image', allow('session'), async (c) => {
    const data = new Uint8Array(await c.req.arrayBuffer());
    const type = imageType(data);
    if (!type) throw new HTTPException(400, { message: 'That is not a picture we can use.' });
    return done(c, store.setImage(c.var.user.id, c.req.param('id'), type, data));
  });
  app.get('/api/captures/:id/image', allow('session'), (c) => {
    const image = store.image(c.var.user.id, c.req.param('id'));
    if (!image) throw new HTTPException(404, { message: 'No picture.' });
    // The page asks with the picture's hash in the address, so a new picture is a new address.
    return c.body(image.data, 200, { 'Content-Type': image.type, 'Cache-Control': 'private, max-age=86400' });
  });
  app.delete('/api/captures/:id/image', allow('session'), (c) => done(c, store.deleteImage(c.var.user.id, c.req.param('id'))));

  app.get('/api/captures/:id/suggestions/:hash', allow('session'), (c) => {
    const picture = store.suggestion(c.var.user.id, c.req.param('id'), c.req.param('hash'));
    if (!picture) throw new HTTPException(404, { message: 'No picture.' });
    return c.body(picture.data, 200, { 'Content-Type': picture.type, 'Cache-Control': 'private, max-age=86400' });
  });
  app.post('/api/captures/:id/suggestions/:hash', allow('session'), (c) => done(c, store.chooseSuggestion(c.var.user.id, c.req.param('id'), c.req.param('hash'))));

  app.get('/api/keys', allow('session'), (c) => c.json(store.keys(c.var.user.id)));
  app.post('/api/keys', allow('session'), async (c) => {
    const body = await readBody(c);
    if (body.scope !== 'capture' && body.scope !== 'agent') throw new HTTPException(400, { message: 'Unknown key type.' });
    return c.json({ secret: store.createKey(c.var.user.id, text(body.name, 'name', 60), body.scope) }, 201);
  });
  app.delete('/api/keys/:id', allow('session'), (c) => done(c, store.deleteKey(c.var.user.id, c.req.param('id'))));

  // PC agent

  app.get('/api/agent/work', allow('agent'), (c) =>
    c.json({ lookup: store.needingLookup(c.var.user.id, siteLooksFirst), approved: store.list(c.var.user.id, 'approved') } satisfies AgentWork));
  app.get('/api/agent/captures/:id/image', allow('agent'), (c) => {
    const image = store.image(c.var.user.id, c.req.param('id'));
    if (!image) throw new HTTPException(404, { message: 'No picture.' });
    return c.json({ ankiFilename: `anki-inbox-${image.hash}.${image.type.slice('image/'.length)}`, content: image.data.toString('base64') });
  });
  app.post('/api/agent/captures/:id/lookup', allow('agent'), async (c) => {
    const body = await readBody(c);
    return c.json({ saved: store.saveLookup(c.var.user.id, c.req.param('id'), text(body.text, 'text', 100), resolution(body.lookup)) });
  });
  app.post('/api/agent/captures/:id/result', allow('agent'), async (c) => {
    const body = await readBody(c);
    let result: AgentResult;
    if (body.kind === 'added' || body.kind === 'duplicate') result = { kind: body.kind };
    else if (body.kind === 'returned') result = { kind: 'returned', problem: text(body.problem, 'problem', 500), lookup: body.lookup === undefined ? undefined : resolution(body.lookup) };
    else throw new HTTPException(400, { message: 'Unknown result.' });
    return c.json({ saved: store.saveResult(c.var.user.id, c.req.param('id'), result) });
  });

  return app;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

async function readBody(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (!isObject(body)) throw new HTTPException(400, { message: 'Expected a JSON object.' });
  return body;
}

function optionalText(value: unknown, name: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new HTTPException(400, { message: `${name} must be text.` });
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HTTPException(400, { message: `${name} is too long (${max} characters at most).` });
  return trimmed;
}

function text(value: unknown, name: string, max: number): string {
  const result = optionalText(value, name, max);
  if (!result) throw new HTTPException(400, { message: `${name} is missing.` });
  return result;
}

function preview(value: unknown): CardPreview | undefined {
  if (value === undefined) return undefined;
  const list = (items: unknown, max: number): unknown[] => {
    if (!Array.isArray(items) || items.length > max) throw new HTTPException(400, { message: 'Bad preview.' });
    return items;
  };
  if (!isObject(value)) throw new HTTPException(400, { message: 'Bad preview.' });
  return {
    example: optionalText(value.example, 'example', PREVIEW_LIMITS.example),
    frequency: optionalText(value.frequency, 'frequency', PREVIEW_LIMITS.frequency),
    senses: list(value.senses, PREVIEW_LIMITS.senses).map((sense) => {
      if (!isObject(sense)) throw new HTTPException(400, { message: 'Bad preview.' });
      return {
        tags: sense.tags === undefined ? undefined : list(sense.tags, PREVIEW_LIMITS.tags).map((tag) => text(tag, 'tag', PREVIEW_LIMITS.tag)),
        text: text(sense.text, 'sense', PREVIEW_LIMITS.text),
      };
    }),
  };
}

function resolution(value: unknown): Resolution {
  const candidate = (c: unknown): Candidate => {
    if (!isObject(c)) throw new HTTPException(400, { message: 'Bad candidate.' });
    return { term: text(c.term, 'term', 200), reading: text(c.reading, 'reading', 200), gloss: optionalText(c.gloss, 'gloss', 200), preview: preview(c.preview) };
  };
  if (isObject(value)) {
    if (value.kind === 'not-found') return { kind: 'not-found' };
    if (value.kind === 'clear') return { kind: 'clear', candidate: candidate(value.candidate) };
    if (value.kind === 'ambiguous' && Array.isArray(value.candidates)) return { kind: 'ambiguous', candidates: value.candidates.map(candidate) };
  }
  throw new HTTPException(400, { message: 'Bad lookup.' });
}

function done(c: Context, ok: boolean): Response {
  if (!ok) throw new HTTPException(404, { message: 'That word is no longer here.' });
  return c.json({ ok: true });
}

function same(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
