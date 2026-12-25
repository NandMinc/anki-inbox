import { expect, it } from 'vitest';
import { cardPreview, deinflect, jmdictEntries, resolveCandidates, shortGloss, type JmdictWord } from '../src/index.ts';

const form = (text: string, ...tags: string[]) => ({ text, tags, common: tags.length === 0 });
const word = (kanji: ReturnType<typeof form>[], kana: ReturnType<typeof form>[], pos = 'n', gloss = 'meaning'): JmdictWord => ({
  kanji, kana: kana.map((k) => ({ ...k, appliesToKanji: ['*'] })),
  sense: [{ partOfSpeech: [pos], misc: [], appliesToKanji: ['*'], appliesToKana: ['*'], gloss: [{ text: gloss }], examples: [{ sentences: [{ lang: 'jpn', text: '例文。' }] }] }],
});
const readings = (w: JmdictWord, text: string) => {
  const found = resolveCandidates(text, jmdictEntries(w, text, text, (t) => t));
  return found.kind === 'not-found' ? [] : (found.kind === 'clear' ? [found.candidate] : found.candidates).map((c) => `${c.term}/${c.reading}`);
};

it.each([
  ['食べた', '食べる', 'v1'], ['食べられなかった', '食べる', 'v1'], ['飲んでいる', '飲む', 'v5'], ['書かせられる', '書く', 'v5'], ['行った', '行く', 'v5'],
  ['買いたくなかった', '買う', 'v5'], ['泳いだ', '泳ぐ', 'v5'], ['死んじゃった', '死ぬ', 'v5'], ['逃げちゃった', '逃げる', 'v1'], ['勉強した', '勉強する', 'vs'],
  ['した', 'する', 'vs'], ['来なかった', '来る', 'vk'], ['こない', 'くる', 'vk'], ['美しくない', '美しい', 'adj-i'], ['嬉しすぎる', '嬉しい', 'adj-i'],
])('undoes %s', (text, term, type) => expect(deinflect(text)).toContainEqual({ term, type }));

it('never offers the word itself, or a bare ending as a verb', () => {
  expect(deinflect('食べる').map((d) => d.term)).not.toContain('食べる');
  expect(deinflect('た').map((d) => d.term)).not.toContain('る');
});

it('hides rare forms, ignores search-only ones, and finds a kanji word by its kana', () => {
  expect(readings(word([form('図書館')], [form('としょかん'), form('ずしょかん', 'ok')]), '図書館')).toEqual(['図書館/としょかん']);
  expect(readings(word([form('矢張', 'sK')], [form('やはり')]), '矢張')).toEqual([]);
  expect(readings(word([form('猫')], [form('ねこ')]), 'ねこ')).toEqual(['猫/ねこ']);
});

it('keeps a word in kana when all its kanji are rare', () => {
  expect(readings(word([form('矢張り', 'rK')], [form('やはり')]), 'やはり')).toEqual(['やはり/やはり']);
});

it('is marked up so the preview code can read it', () => {
  const [entry] = jmdictEntries(word([form('猫')], [form('ねこ')], 'n', 'cat'), '猫', '猫', (tag) => (tag === 'n' ? 'noun' : tag));
  expect(cardPreview(entry!.definitions).senses).toEqual([{ tags: ['noun'], text: 'cat' }]);
  expect(shortGloss(entry!.definitions)).toBe('cat');
  expect(entry!.example).toBe('例文。');
});
