import { beforeEach, expect, it } from 'vitest';
import type { Resolution } from '@anki-inbox/core';
import { createApp } from '../src/app.ts';
import { lookUpNext } from '../src/backlog.ts';
import { loadConfig } from '../src/config.ts';
import type { Dictionary } from '../src/dictionary.ts';
import { Store } from '../src/store.ts';

const clear = (term: string, reading: string): Resolution => ({ kind: 'clear', candidate: { term, reading } });
const WORDS: Record<string, Resolution> = { 猫: clear('猫', 'ねこ'), 犬: clear('犬', 'いぬ') };
const dictionary: Dictionary = {
  lookUp: (text) => { if (text === '壊') throw new Error('broken'); return WORDS[text] ?? { kind: 'not-found' }; },
  close: () => {},
};

let store: Store;
let user: string;
beforeEach(() => {
  store = new Store(':memory:');
  user = store.signIn('test', 'a@example.com').user.id;
});
const capture = (text: string) => store.capture(user, { text, source: { kind: 'test' } }).id;
const item = (id: string) => store.item(user, id)!;
const runAll = () => { for (let i = 0; i < 50; i++) if (!lookUpNext(store, dictionary, () => {})) return; throw new Error('never done'); };

it('gets words ready to approve without the PC', () => {
  const ids = [capture('猫'), capture('犬')];
  runAll();
  expect(ids.map((id) => item(id).lookup)).toEqual([WORDS['猫'], WORDS['犬']]);
  expect(ids.map((id) => store.approve(user, id))).toEqual(['ok', 'ok']);
});

it("leaves words it doesn't have, or fails on, to the PC", () => {
  const ids = [capture('田中'), capture('壊')];
  expect(store.needingLookup(user, true)).toEqual([]);
  runAll();
  expect(store.needingLookup(user, true).map((i) => i.id)).toEqual(ids);
  expect(item(ids[0]!)).toMatchObject({ lookup: null, leftToPc: true });
  store.saveLookup(user, ids[0]!, '田中', clear('田中', 'たなか'));
  expect(store.approve(user, ids[0]!)).toBe('ok');
});

it('looks an edited word up again', () => {
  const id = capture('田中');
  runAll();
  store.edit(user, id, { text: '猫' });
  expect(item(id).leftToPc).toBe(false);
  runAll();
  expect(item(id).lookup).toEqual(WORDS['猫']);
});

it('gives the PC every new word when the site has no dictionary', async () => {
  capture('猫');
  const secret = store.createKey(user, 'PC', 'agent');
  const work = async (siteLooksFirst: boolean) => {
    const app = createApp(loadConfig({ ALLOWED_EMAILS: 'a@example.com' }), store, { siteLooksFirst });
    return ((await (await app.request('/api/agent/work', { headers: { authorization: `Bearer ${secret}` } })).json()) as { lookup: unknown[] }).lookup.length;
  };
  expect([await work(false), await work(true)]).toEqual([1, 0]);
});
