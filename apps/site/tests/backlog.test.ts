import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resolution } from '@anki-inbox/core';
import { createApp } from '../src/app.ts';
import { runNext, type BacklogDeps } from '../src/backlog.ts';
import { loadConfig } from '../src/config.ts';
import { findPictures, rank, type Found } from '../src/pictures.ts';
import { Store } from '../src/store.ts';

const clear = (term: string, reading = 'x'): Resolution => ({ kind: 'clear', candidate: { term, reading } });
const WORDS: Record<string, Resolution> = {
  猫: clear('猫', 'ねこ'), 犬: clear('犬', 'いぬ'),
  辛い: { kind: 'ambiguous', candidates: [{ term: '辛い', reading: 'つらい' }, { term: '辛い', reading: 'からい' }] },
  はし: { kind: 'ambiguous', candidates: [{ term: '橋', reading: 'はし' }, { term: '箸', reading: 'はし' }] },
};
const jpeg = (text: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(text)]);
const picture = (title: string) => ({ title, type: 'image/jpeg' as const, data: jpeg(title) });

describe('backlog', () => {
  let store: Store;
  let user: string;
  let find: ReturnType<typeof vi.fn<BacklogDeps['findPictures']>>;
  let deps: BacklogDeps;
  beforeEach(() => {
    store = new Store(':memory:');
    user = store.signIn('test', 'a@example.com').user.id;
    find = vi.fn(async (word: string): Promise<Found> => ({ pictures: [picture(`${word}1`), picture(`${word}2`)], sure: true }));
    deps = { store, dictionary: { lookUp: (text) => WORDS[text] ?? { kind: 'not-found' }, close: () => {} }, findPictures: find, log: () => {} };
  });
  const capture = (text: string) => store.capture(user, { text, source: { kind: 'test' } }).id;
  const item = (id: string) => store.item(user, id)!;
  const runAll = async () => { for (let i = 0; i < 50; i++) if ((await runNext(deps)) === 'idle') return; throw new Error('never idle'); };

  it('gets a word ready to approve, picture and all, without the PC', async () => {
    const id = capture('猫');
    expect(item(id).waiting).toBe('lookup');
    await runNext(deps);
    expect(item(id).waiting).toBe('pictures');
    await runAll();
    expect(item(id)).toMatchObject({ lookup: clear('猫', 'ねこ'), waiting: null, imageAuto: true, suggestions: [{ title: '猫1' }, { title: '猫2' }] });
    expect(item(id).image).toBe(item(id).suggestions[0]!.hash);
    expect(store.approve(user, id)).toBe('ok');
  });

  it('looks every word up before spending time on pictures', async () => {
    capture('猫'); capture('犬');
    expect([await runNext(deps), await runNext(deps), await runNext(deps)]).toEqual(['looked-up', 'looked-up', 'pictures']);
  });

  it("leaves words it doesn't know to the PC, once", async () => {
    const id = capture('田中');
    expect(store.needingLookup(user, true)).toEqual([]);
    await runAll();
    expect(store.needingLookup(user, true)).toMatchObject([{ id, waiting: 'pc-lookup' }]);
    store.saveLookup(user, id, '田中', clear('田中', 'たなか'));
    await runAll();
    expect(find).toHaveBeenCalledWith('田中');
  });

  it("only offers a picture when the meaning isn't settled, and looks for none when the word isn't", async () => {
    const [spicy, bridge] = [capture('辛い'), capture('はし')];
    await runAll();
    expect(item(spicy)).toMatchObject({ image: null, suggestions: [{}, {}] });
    expect(item(bridge)).toMatchObject({ image: null, suggestions: [], waiting: null });
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("doesn't preselect an unsure match, or replace or bring back a picture against the user's wishes", async () => {
    find.mockResolvedValueOnce({ pictures: [picture('約束手形')], sure: false });
    const unsure = capture('猫');
    await runAll();
    expect(item(unsure)).toMatchObject({ image: null, suggestions: [{ title: '約束手形' }] });

    const own = capture('犬');
    store.setImage(user, own, 'image/jpeg', jpeg('mine'));
    await runAll();
    expect(item(own)).toMatchObject({ imageAuto: false, suggestions: [] });
    store.deleteImage(user, own);
    await runAll();
    expect(item(own).image).toBeNull();
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('starts again when the word is edited, and drops the old pictures', async () => {
    const id = capture('猫');
    await runAll();
    store.edit(user, id, { text: '犬' });
    expect(item(id)).toMatchObject({ image: null, suggestions: [], lookup: null });
    await runAll();
    expect(item(id).suggestions[0]!.title).toBe('犬1');
  });

  it('ignores pictures that arrive after the word was edited', async () => {
    const id = capture('猫');
    await runNext(deps);
    find.mockImplementationOnce(async () => { store.edit(user, id, { text: '犬' }); return { pictures: [picture('late')], sure: true }; });
    await runNext(deps);
    expect(item(id)).toMatchObject({ image: null, suggestions: [] });
  });

  it('tries a failed search again later, behind other words, and gives up in the end', async () => {
    find.mockImplementation(async (word) => { if (word === '猫') throw new Error('offline'); return { pictures: [], sure: false }; });
    const id = capture('猫'); capture('犬');
    await runNext(deps); await runNext(deps);
    expect(await runNext(deps)).toBe('failed');
    expect(await runNext(deps)).toBe('pictures');
    await runAll();
    expect(find.mock.calls.filter(([word]) => word === '猫')).toHaveLength(5);
    expect(item(id).waiting).toBeNull();
  });

  it('looks for no pictures when the user turned that off', async () => {
    store.setAutoPictures(user, false);
    const id = capture('猫');
    await runAll();
    expect(find).not.toHaveBeenCalled();
    expect(item(id).waiting).toBeNull();
  });

  it('forgets the suggestions once the card is made', async () => {
    const id = capture('猫');
    await runAll();
    const { hash } = item(id).suggestions[1]!;
    store.approve(user, id);
    store.saveResult(user, id, { kind: 'added' });
    expect(store.suggestion(user, id, hash)).toBeNull();
  });

  it('serves and swaps pictures for their owner only', async () => {
    const id = capture('猫');
    await runAll();
    const app = createApp(loadConfig({ ALLOWED_EMAILS: 'a@example.com,b@example.com' }), store);
    const as = (email: string, subject: string) => {
      const { session } = store.signIn(subject, email);
      return (path: string, method = 'GET', body?: unknown) => app.request(path, { method, headers: { cookie: `session=${session}`, origin: 'http://localhost:4680' }, body: body === undefined ? undefined : JSON.stringify(body) });
    };
    const [a, b] = [as('a@example.com', 'test'), as('b@example.com', 'other')];
    const second = item(id).suggestions[1]!.hash;
    const path = `/api/captures/${id}/suggestions/${second}`;
    for (const method of ['GET', 'POST']) expect((await b(path, method)).status).toBe(404);
    expect((await a(path)).headers.get('content-type')).toBe('image/jpeg');
    expect((await a(path, 'POST')).status).toBe(200);
    expect(item(id)).toMatchObject({ image: second, imageAuto: false });
    expect((await a('/api/me', 'PATCH', { autoPictures: 'no' })).status).toBe(400);
    expect((await a('/api/me', 'PATCH', { autoPictures: false })).status).toBe(200);
    expect([await (await a('/api/me')).json(), await (await b('/api/me')).json()]).toMatchObject([{ autoPictures: false }, { autoPictures: true }]);
  });
});

it('opens a database from before the backlog, keeping its words and pictures', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-'));
  try {
    const path = join(dir, 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, subject TEXT NOT NULL UNIQUE, email TEXT NOT NULL);
      CREATE TABLE captures (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, text TEXT NOT NULL, sentence TEXT, source TEXT NOT NULL, status TEXT NOT NULL,
        lookup TEXT, choice TEXT, problem TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE images (capture_id TEXT PRIMARY KEY REFERENCES captures ON DELETE CASCADE, hash TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL);
      INSERT INTO users VALUES ('u', 's', 'a@example.com');
      INSERT INTO captures VALUES ('c', 'u', '猫', NULL, '{"kind":"test"}', 'incoming', NULL, NULL, NULL, 1, 1);
      INSERT INTO images VALUES ('c', 'h', 'image/jpeg', x'ffd8ff');`);
    old.close();
    for (let time = 0; time < 2; time++) {
      const store = new Store(path);
      expect(store.item('u', 'c')).toMatchObject({ text: '猫', image: 'h', imageAuto: false, waiting: 'lookup' });
      expect(store.autoPictures('u')).toBe(true);
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('pictures', () => {
  it('ranks titles by how clearly they show the word', () => {
    expect(rank('図書館のイラスト「レンガ造りの図書館」', '図書館')).toBe(0);
    expect(rank('魚を食べる人のイラスト（女の子）', '食べる')).toBe(0.5);
    expect(rank('泳ぐイノシシのイラスト', '泳ぐ')).toBe(1);
    expect(rank('約束手形のイラスト', '約束')).toBe(2);
    expect(rank('化け猫のイラスト', '猫')).toBe(1);
    expect(rank('ボス猫のイラスト', '猫')).toBe(2);
    expect(rank('犬のイラスト（猫）', '猫')).toBeNull();
  });

  const HOST = 'https://blogger.googleusercontent.com/img/s600';
  /** Irasutoya and Google as given; any picture address answers with a JPEG of its own. */
  const world = (titles: string[], google?: unknown, pictures: Record<string, Response> = {}) => {
    const asked: string[] = [];
    const fetcher = (async (input: string) => {
      asked.push(input);
      if (input.includes('irasutoya')) return Response.json({ feed: { entry: titles.map((t, i) => ({ title: { $t: t }, content: { $t: `<img src="${HOST}/${i}.png">` } })) } });
      if (input.startsWith('https://serpapi.com/search')) return Response.json(google);
      return pictures[input] ?? new Response(jpeg(input));
    }) as typeof fetch;
    const log = vi.fn();
    return { asked, log, find: (word: string, serpapiKey: string | null = 'KEY') => findPictures(word, { serpapiKey, fetcher, log }) };
  };

  it("saves Google searches for words Irasutoya doesn't clearly show", async () => {
    const drawn = world(['黒い猫のイラスト', '猫のイラスト']);
    expect(await drawn.find('猫')).toMatchObject({ sure: true, pictures: [{ title: '猫のイラスト' }, {}] });
    expect(drawn.asked.some((url) => url.includes('serpapi'))).toBe(false);
    expect(drawn.asked).toContain('https://blogger.googleusercontent.com/img/s400/1.png');

    const compound = world(['約束手形のイラスト'], { images_results: [{ title: 'ゆびきり', thumbnail: 'https://encrypted-tbn0.gstatic.com/a' }] });
    expect(await compound.find('約束')).toMatchObject({ sure: true, pictures: [{ title: 'ゆびきり' }, { title: '約束手形のイラスト' }] });
    expect(await compound.find('約束', null)).toMatchObject({ sure: false, pictures: [{ title: '約束手形のイラスト' }] });
  });

  it('carries on without Google when it runs out of searches, never logging the key', async () => {
    const w = world([], { error: 'KEY has run out of searches.' });
    expect(await w.find('覚悟')).toEqual({ pictures: [], sure: false });
    expect(w.log).toHaveBeenCalledWith('Google search: *** has run out of searches.');
    const nothing = world([], { error: "Google hasn't returned any results for this query." });
    await nothing.find('覚悟');
    expect(nothing.log).not.toHaveBeenCalled();
  });

  it('fetches only from known places, and skips what is too big or not a picture', async () => {
    const from = (...urls: string[]) => ({ images_results: urls.map((thumbnail) => ({ title: thumbnail, thumbnail })) });
    const ok = 'https://encrypted-tbn0.gstatic.com/';
    const w = world([], from('http://192.168.1.1/a', 'https://evilgstatic.com/a', 'https://gstatic.com.evil.example/a', `${ok}big`, `${ok}html`, `${ok}good`), {
      [`${ok}big`]: new Response(jpeg('x'.repeat(300 * 1024))), [`${ok}html`]: new Response('<svg onload=alert(1)>'),
    });
    expect((await w.find('覚悟')).pictures.map((p) => p.title)).toEqual([`${ok}good`]);
    expect(w.asked.filter((url) => /192|evil/.test(url))).toEqual([]);
  });
});
