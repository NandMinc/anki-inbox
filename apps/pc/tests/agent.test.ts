import { expect, it, vi } from 'vitest';
import type { CardFormat, TermEntry } from '@anki-inbox/core';
import { createApp } from '../../site/src/app.ts';
import { loadConfig } from '../../site/src/config.ts';
import { Store } from '../../site/src/store.ts';
import { runOnce } from '../src/agent.ts';
import type { Anki } from '../src/anki.ts';
import { siteClient } from '../src/site.ts';
import type { Yomitan } from '../src/yomitan.ts';

const READINGS: Record<string, string[]> = { 猫: ['ねこ'], 辛い: ['つらい', 'からい'] };
const format = { name: 'F', type: 'term', deck: 'D', model: 'M', fields: { Word: { value: '{expression}' }, Reading: { value: '{reading}' } } };

/** The real site and agent, with only Yomitan and Anki faked. */
function setup(known = READINGS, cardFormat: CardFormat = format) {
  const store = new Store(':memory:');
  const app = createApp(loadConfig({ ALLOWED_EMAILS: 'a@example.com' }), store);
  const { user } = store.signIn('test', 'a@example.com');
  const yomitan: Yomitan = {
    version: async () => 'test',
    cardFormats: async () => [format],
    tokenize: async () => [],
    termEntries: async (term) => (known[term] ?? []).map((reading): TermEntry => ({
      score: 0, definitions: [{ dictionary: 'Jitendex', entries: ['meaning'] }], frequencies: [{ headwordIndex: 0 }],
      headwords: [{ term, reading, sources: [{ originalText: term, isPrimary: true }] }],
    })),
    ankiFields: async (text) => ({ fields: (known[text] ?? []).map((reading) => ({ expression: text, reading, 'frequency-harmonic-rank': '12', glossary: `<div data-sc-content="example-sentence-a">${reading}例</div>` })), dictionaryMedia: [], audioMedia: [] }),
  };
  const anki = {
    version: vi.fn<Anki['version']>(async () => 6),
    whyNotAddable: vi.fn<Anki['whyNotAddable']>(async () => null),
    storeMedia: vi.fn<Anki['storeMedia']>(async () => {}),
    addNote: vi.fn<Anki['addNote']>(async () => 1),
    sync: vi.fn<Anki['sync']>(async () => {}),
  };
  const site = siteClient('http://localhost:4680', store.createKey(user.id, 'PC', 'agent'), (async (url: string, init: RequestInit) => app.request(url, init)) as typeof fetch);
  const capture = (text: string) => store.capture(user.id, { text, source: { kind: 'test' } }).id;
  return { store, user, anki, capture, run: () => runOnce({ site, yomitan, anki, loadFormat: async () => cardFormat, log: () => {} }) };
}

it('takes a word from capture to card with the chosen reading, and never adds unapproved words', async () => {
  const { store, user, anki, capture, run } = setup();
  const id = capture('辛い');
  capture('猫');
  await run();
  expect(store.item(user.id, id)?.lookup).toMatchObject({ kind: 'ambiguous', candidates: [
    { reading: 'つらい', gloss: 'meaning', preview: { frequency: '12', example: 'つらい例', senses: [{ text: 'meaning' }] } },
    { reading: 'からい', preview: { example: 'からい例' } },
  ] });
  expect(anki.addNote).not.toHaveBeenCalled();

  store.approve(user.id, id, { term: '辛い', reading: 'からい' });
  await run();
  await run();
  expect(anki.addNote).toHaveBeenCalledTimes(1);
  expect(anki.addNote).toHaveBeenCalledWith(expect.objectContaining({ fields: { Word: '辛い', Reading: 'からい' } }));
  expect(anki.sync).toHaveBeenCalledTimes(1);
  expect(store.list(user.id, 'added')).toHaveLength(1);
});

it('sends a word back, with new previews, if its reading is gone from the dictionaries', async () => {
  const known = { 辛い: ['つらい', 'からい'] };
  const { store, user, anki, capture, run } = setup(known);
  const id = capture('辛い');
  await run();
  store.approve(user.id, id, { term: '辛い', reading: 'からい' });
  known.辛い = ['つらい', 'づらい'];
  await run();
  expect(store.item(user.id, id)).toMatchObject({ status: 'incoming', lookup: { kind: 'ambiguous', candidates: [{ preview: {} }, { reading: 'づらい', preview: {} }] } });
  expect(anki.addNote).not.toHaveBeenCalled();
});

it('keeps words in Outgoing while Anki is closed, and marks duplicates as done', async () => {
  const { store, user, anki, capture, run } = setup();
  const id = capture('猫');
  await run();
  store.approve(user.id, id);
  anki.version.mockRejectedValueOnce(new Error('closed'));
  await expect(run()).rejects.toThrow('closed');
  expect(store.item(user.id, id)?.status).toBe('approved');

  anki.whyNotAddable.mockResolvedValue('cannot create note because it is a duplicate');
  await run();
  expect(store.item(user.id, id)).toMatchObject({ status: 'added', problem: 'Already in Anki' });
});

it('puts the picture on the card, then lets the site forget it', async () => {
  const { store, user, anki, capture, run } = setup(READINGS, { ...format, fields: { ...format.fields, Image: { value: '{clipboard-image}' } } });
  const id = capture('猫');
  store.setImage(user.id, id, 'image/jpeg', Buffer.from('picture'));
  const file = `anki-inbox-${store.item(user.id, id)?.image}.jpeg`;
  await run();
  store.approve(user.id, id);
  await run();
  expect(anki.storeMedia).toHaveBeenCalledWith(file, Buffer.from('picture').toString('base64'));
  expect(anki.addNote).toHaveBeenCalledWith(expect.objectContaining({ fields: expect.objectContaining({ Image: `<img src="${file}">` }) }));
  expect(store.item(user.id, id)).toMatchObject({ status: 'added', image: null });
});

it("makes the card without a picture the site chose, if the format has no place for one", async () => {
  const { store, user, anki, capture, run } = setup();
  const id = capture('猫');
  await run();
  store.savePictures(user.id, id, '猫', [{ title: '', type: 'image/jpeg', data: Buffer.from('picture') }], true);
  expect(store.item(user.id, id)).toMatchObject({ imageAuto: true });
  store.approve(user.id, id);
  await run();
  expect(store.item(user.id, id)?.status).toBe('added');
  expect(anki.storeMedia).not.toHaveBeenCalled();
});

it('says so when the card format has no place for the picture', async () => {
  const { store, user, anki, capture, run } = setup();
  const id = capture('猫');
  store.setImage(user.id, id, 'image/jpeg', Buffer.from('picture'));
  await run();
  store.approve(user.id, id);
  await run();
  expect(store.item(user.id, id)).toMatchObject({ status: 'incoming', problem: expect.stringContaining('{clipboard-image}') });
  expect(store.item(user.id, id)?.image).not.toBeNull();
  expect(anki.addNote).not.toHaveBeenCalled();
});
