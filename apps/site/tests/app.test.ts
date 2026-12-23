import { beforeEach, describe, expect, it } from 'vitest';
import type { InboxItem, Resolution } from '@anki-inbox/core';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { readIdToken } from '../src/google.ts';
import { Store, type KeyScope } from '../src/store.ts';

const ORIGIN = 'http://localhost:4680';
const config = loadConfig({ ALLOWED_EMAILS: 'a@example.com, B@example.com', DATABASE: ':memory:', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'x' });
const ambiguous: Resolution = { kind: 'ambiguous', candidates: [{ term: '辛い', reading: 'つらい' }, { term: '辛い', reading: 'からい' }] };
const clear: Resolution = { kind: 'clear', candidate: { term: '猫', reading: 'ねこ' } };

let store: Store;
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  store = new Store(':memory:');
  app = createApp(config, store);
});

function browser(email: string) {
  const { user, session } = store.signIn(`test:${email}`, email);
  const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method, headers: { cookie: `session=${session}`, origin: ORIGIN, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const list = async (status = 'incoming') => (await (await send(`/api/captures?status=${status}`)).json()) as InboxItem[];
  return { user, send, list };
}
function device(userId: string, scope: KeyScope) {
  const secret = store.createKey(userId, scope, scope);
  return (path: string, method = 'GET', body?: unknown) =>
    app.request(path, { method, headers: { authorization: `Bearer ${secret}` }, body: body === undefined ? undefined : JSON.stringify(body) });
}

describe('access', () => {
  it('needs a sign-in, an invited email and our own origin', async () => {
    expect((await app.request('/api/captures?status=incoming')).status).toBe(401);
    expect((await browser('stranger@example.com').send('/api/me')).status).toBe(401);
    const a = browser('a@example.com');
    expect((await a.send('/api/me')).status).toBe(200);
    expect((await a.send('/api/captures', 'POST', { text: '猫' }, { origin: 'https://evil.example' })).status).toBe(403);
  });
  it('keeps users apart', async () => {
    const [a, b] = [browser('a@example.com'), browser('b@example.com')];
    const { id } = store.capture(a.user.id, { text: '猫', source: { kind: 'test' } });
    expect(await b.list()).toEqual([]);
    for (const [path, method] of [[`/api/captures/${id}`, 'DELETE'], [`/api/captures/${id}/approve`, 'POST']] as const) {
      expect((await b.send(path, method, {})).status).toBe(404);
    }
    const agentB = device(b.user.id, 'agent');
    expect(await (await agentB(`/api/agent/captures/${id}/result`, 'POST', { kind: 'added' })).json()).toEqual({ saved: false });
    expect(await a.list()).toHaveLength(1);
  });
  it('limits phone keys to adding words, until they are removed', async () => {
    const a = browser('a@example.com');
    const phone = device(a.user.id, 'capture');
    expect((await phone('/api/captures', 'POST', { text: '猫', source: { kind: 'ios-shortcut' } })).status).toBe(201);
    expect(await (await phone('/api/captures', 'POST', { text: '猫' })).json()).toMatchObject({ message: 'Saved 猫' });
    expect(await (await phone('/api/captures', 'POST', { text: '' })).json()).toMatchObject({ message: 'text is missing.' });
    expect((await phone('/api/captures?status=incoming')).status).toBe(403);
    expect((await phone('/api/agent/work')).status).toBe(403);
    const [key] = store.keys(a.user.id);
    expect((await a.send(`/api/keys/${key!.id}`, 'DELETE')).status).toBe(200);
    expect((await phone('/api/captures', 'POST', { text: '犬' })).status).toBe(401);
  });
});

it('serves the pages, and everything they link to, without a sign-in', async () => {
  for (const page of ['/', '/about']) {
    const response = await app.request(page);
    expect(response.headers.get('content-type')).toContain('text/html');
    const assets = [...(await response.text()).matchAll(/(?:src|href)="(\/[^"]*\.\w+)"/g)].map((match) => match[1]!);
    expect(assets).toContain('/logo.svg');
    for (const asset of assets) expect((await app.request(asset)).status, asset).toBe(200);
  }
  expect((await app.request('/icon-180.png')).headers.get('content-type')).toBe('image/png');
});

describe('inbox', () => {
  it('rejects bad input and treats a repeated word as the same one', async () => {
    const a = browser('a@example.com');
    for (const body of [{}, { text: '  ' }, { text: 5 }, { text: 'あ'.repeat(101) }]) expect((await a.send('/api/captures', 'POST', body)).status).toBe(400);
    await a.send('/api/captures', 'POST', { text: '猫' });
    await a.send('/api/captures', 'POST', { text: '猫', sentence: '猫がいる。' });
    expect(await a.list()).toMatchObject([{ text: '猫', sentence: '猫がいる。' }]);
  });
  it('makes the user pick between readings', async () => {
    const a = browser('a@example.com');
    const { id } = store.capture(a.user.id, { text: '辛い', source: { kind: 'test' } });
    store.saveLookup(a.user.id, id, '辛い', ambiguous);
    expect((await a.send(`/api/captures/${id}/approve`, 'POST', {})).status).toBe(409);
    expect((await a.send(`/api/captures/${id}/approve`, 'POST', { choice: { term: '辛い', reading: 'にがい' } })).status).toBe(409);
    expect((await a.send(`/api/captures/${id}/approve`, 'POST', { choice: { term: '辛い', reading: 'からい' } })).status).toBe(200);
    expect(await a.list('approved')).toMatchObject([{ choice: { reading: 'からい' } }]);
  });
  it('bulk-approves only clear words', async () => {
    const a = browser('a@example.com');
    for (const [text, lookup] of [['猫', clear], ['辛い', ambiguous], ['ぬぬ', { kind: 'not-found' }], ['犬', null]] as const) {
      const { id } = store.capture(a.user.id, { text, source: { kind: 'test' } });
      if (lookup) store.saveLookup(a.user.id, id, text, lookup);
    }
    expect(await (await a.send('/api/captures/approve-clear', 'POST', {})).json()).toEqual({ approved: 1 });
    expect(await a.list()).toHaveLength(3);
  });
  it('refuses to approve a word that was not looked up yet', async () => {
    const a = browser('a@example.com');
    const { id } = store.capture(a.user.id, { text: '猫', source: { kind: 'test' } });
    expect((await a.send(`/api/captures/${id}/approve`, 'POST', {})).status).toBe(409);
    expect(await a.list()).toHaveLength(1);
  });
  it('keeps previews for review only, and refuses malformed ones', async () => {
    const a = browser('a@example.com');
    const agent = device(a.user.id, 'agent');
    const { id } = store.capture(a.user.id, { text: '猫', source: { kind: 'test' } });
    const save = (preview: unknown) => agent(`/api/agent/captures/${id}/lookup`, 'POST', { text: '猫', lookup: { kind: 'clear', candidate: { term: '猫', reading: 'ねこ', preview } } });
    for (const bad of ['x', {}, { senses: [{}] }, { senses: Array(31).fill({ text: 'cat' }) }]) expect((await save(bad)).status).toBe(400);
    expect((await save({ frequency: '1327', senses: [{ tags: ['noun'], text: 'cat' }] })).status).toBe(200);
    expect(await a.list()).toMatchObject([{ lookup: { candidate: { preview: { frequency: '1327', senses: [{ tags: ['noun'], text: 'cat' }] } } } }]);
    await a.send(`/api/captures/${id}/approve`, 'POST', {});
    const [approved] = await a.list('approved');
    expect(approved).toMatchObject({ lookup: null, choice: { reading: 'ねこ' } });
    expect(approved?.choice?.preview).toBeUndefined();
  });
  it('keeps one picture per word, for its owner only', async () => {
    const [a, b] = [browser('a@example.com'), browser('b@example.com')];
    const { id } = store.capture(a.user.id, { text: '猫', source: { kind: 'test' } });
    const path = `/api/captures/${id}/image`;
    const put = (user: ReturnType<typeof browser>, body: Uint8Array<ArrayBuffer>) => app.request(path, { method: 'PUT', headers: { cookie: `session=${store.signIn(`test:${user.user.email}`, user.user.email).session}`, origin: ORIGIN }, body });
    const jpeg = (size: number) => { const data = new Uint8Array(size); data.set([0xff, 0xd8, 0xff]); return data; };
    expect((await put(a, new TextEncoder().encode('<svg onload="alert(1)">'))).status).toBe(400);
    expect((await put(a, jpeg(2 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await put(b, jpeg(9))).status).toBe(404);
    expect((await put(a, jpeg(100_000))).status).toBe(200);
    expect((await a.list())[0]?.image).toMatch(/^[0-9a-f]{16}$/);
    const shown = await a.send(path);
    expect([shown.headers.get('content-type'), (await shown.arrayBuffer()).byteLength]).toEqual(['image/jpeg', 100_000]);
    for (const [path_, method] of [[path, 'GET'], [path, 'DELETE']] as const) expect((await b.send(path_, method)).status).toBe(404);
    expect((await device(b.user.id, 'agent')(`/api/agent/captures/${id}/image`)).status).toBe(404);
    expect((await device(a.user.id, 'capture')(path)).status).toBe(403);
    expect((await a.send(path, 'DELETE')).status).toBe(200);
    expect((await a.list())[0]?.image).toBeNull();
  });
  it('drops a lookup for text that was edited meanwhile', () => {
    const { user } = browser('a@example.com');
    const { id } = store.capture(user.id, { text: '描', source: { kind: 'test' } });
    store.edit(user.id, id, { text: '猫' });
    expect(store.saveLookup(user.id, id, '描', { kind: 'not-found' })).toBe(false);
    expect(store.needingLookup(user.id)).toMatchObject([{ text: '猫' }]);
  });
});

it('refuses to go public half-configured', () => {
  const ready = { PUBLIC_URL: 'https://inbox.example', GOOGLE_CLIENT_ID: 'i', GOOGLE_CLIENT_SECRET: 's', ALLOWED_EMAILS: 'a@example.com' };
  expect(loadConfig(ready).publicUrl).toBe('https://inbox.example');
  for (const name of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ALLOWED_EMAILS']) expect(() => loadConfig({ ...ready, [name]: '' })).toThrow(name);
  expect(() => loadConfig({ ...ready, PUBLIC_URL: 'http://inbox.example' })).toThrow('https');
});

describe('sign-in', () => {
  const token = (claims: object) => `x.${Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: 'id', exp: 2000, email_verified: true, email: 'A@example.com', sub: '1', ...claims })).toString('base64url')}.x`;
  it('accepts only a valid Google token', () => {
    expect(readIdToken(token({}), 'id', 1_000_000)).toEqual({ subject: 'google:1', email: 'a@example.com' });
    for (const bad of [{ iss: 'evil' }, { aud: 'other' }, { exp: 1 }, { email_verified: false }]) expect(() => readIdToken(token(bad), 'id', 1_000_000)).toThrow();
  });
  it('refuses a callback whose state does not match', async () => {
    const response = await app.request('/auth/google/callback?code=x&state=wrong', { headers: { cookie: 'login=right.verifier' } });
    expect(response.headers.get('location')).toBe('/?error=sign-in-failed');
  });
  it('allows the test login only on localhost', async () => {
    expect((await app.request('/auth/dev')).status).toBe(404);
    expect(() => loadConfig({ DEV_LOGIN: '1', HOST: '0.0.0.0' })).toThrow();
    expect(() => loadConfig({ DEV_LOGIN: '1', PUBLIC_URL: 'https://inbox.example' })).toThrow();
  });
});
