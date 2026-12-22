import { describe, expect, it, vi } from 'vitest';
import type { Anki } from '../src/anki.ts';
import { addCard, buildCard, pickFormat } from '../src/pipeline.ts';
import type { Yomitan } from '../src/yomitan.ts';

const format = {
  name: 'Expression', type: 'term', deck: 'Mining', model: 'Japanese',
  fields: { Word: { value: '{expression}' }, Reading: { value: '{reading}' }, Audio: { value: '{audio}' }, Sentence: { value: '{sentence}' } },
};
const readings = ['からい', 'つらい'];

function fakeYomitan(): Yomitan {
  return {
    version: async () => 'test',
    cardFormats: async () => [format],
    termEntries: async (term) => readings.map((reading) => ({ score: 0, definitions: [{ dictionary: 'Jitendex' }], frequencies: [{ headwordIndex: 0 }], headwords: [{ term, reading, sources: [{ originalText: term, isPrimary: true }] }] })),
    tokenize: async (text) => [[{ text, reading: '' }]],
    ankiFields: vi.fn<Yomitan['ankiFields']>(async (text, _markers, { maxEntries = readings.length }) => {
      const used = readings.slice(0, maxEntries);
      return {
        fields: used.map((reading) => ({ expression: text, reading, audio: `[sound:${reading}.mp3]`, sentence: text, glossary: '<div data-sc-content="example-sentence-a">辞書の例。</div>' })),
        dictionaryMedia: [],
        audioMedia: used.map((reading) => ({ ankiFilename: `${reading}.mp3`, content: 'AA==' })),
      };
    }),
  };
}

const fakeAnki = (reason: string | null): Anki => ({
  version: async () => 6,
  whyNotAddable: async () => reason,
  storeMedia: vi.fn(async () => {}),
  addNote: vi.fn(async () => 42),
  sync: async () => {},
});

const capture = { text: '辛い', sentence: '人生は辛い。', source: { kind: 'test' } };

describe('buildCard', () => {
  it('asks instead of guessing between readings', async () => {
    expect(await buildCard(fakeYomitan(), format, capture)).toMatchObject({ kind: 'ambiguous', candidates: [{ reading: 'からい' }, { reading: 'つらい' }] });
  });
  it('builds the chosen reading with its own audio and the captured sentence', async () => {
    const result = await buildCard(fakeYomitan(), format, capture, { reading: 'つらい' });
    expect(result).toMatchObject({
      kind: 'built',
      card: {
        note: { deckName: 'Mining', modelName: 'Japanese', fields: { Word: '辛い', Reading: 'つらい', Audio: '[sound:つらい.mp3]', Sentence: '人生は辛い。' } },
        media: [{ ankiFilename: 'つらい.mp3' }],
      },
    });
  });
});

it('falls back to a dictionary example when no sentence was captured', async () => {
  const result = await buildCard(fakeYomitan(), format, { text: '辛い', source: { kind: 'test' } }, { reading: 'つらい' });
  expect(result).toMatchObject({ kind: 'built', card: { note: { fields: { Sentence: '辞書の例。' } } } });
});

describe('addCard', () => {
  const card = { note: { deckName: 'D', modelName: 'M', fields: {}, tags: [] }, media: [{ ankiFilename: 'a.mp3', content: 'AA==' }] };
  it('uploads media and adds the note', async () => {
    const anki = fakeAnki(null);
    expect(await addCard(anki, card)).toEqual({ kind: 'added', noteId: 42 });
    expect(anki.storeMedia).toHaveBeenCalledWith('a.mp3', 'AA==');
  });
  it('leaves Anki untouched for a duplicate', async () => {
    const anki = fakeAnki('duplicate');
    expect(await addCard(anki, card)).toEqual({ kind: 'rejected', reason: 'duplicate' });
    expect(anki.storeMedia).not.toHaveBeenCalled();
    expect(anki.addNote).not.toHaveBeenCalled();
  });
});

it('pickFormat skips kanji formats and names the options when missing', () => {
  expect(pickFormat([{ ...format, type: 'kanji' }, format])).toBe(format);
  expect(() => pickFormat([format], 'Nope')).toThrow('Available: Expression');
});
