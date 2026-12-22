import { describe, expect, it } from 'vitest';
import { contextMarkers, exampleSentence, furiganaHtml, furiganaPlain, markersIn, renderFields, resolveCandidates, type TermEntry } from '../src/index.ts';

const entry = (term: string, reading: string, originalText: string, extra: Partial<TermEntry> = {}): TermEntry => ({
  score: 0, definitions: [{ dictionary: 'Jitendex' }], frequencies: [{ headwordIndex: 0 }],
  headwords: [{ term, reading, sources: [{ originalText, isPrimary: true }] }],
  ...extra,
});

describe('resolveCandidates', () => {
  it('is clear for a single whole-word match, ignoring prefixes and repeats', () => {
    const entries = [entry('図書館', 'としょかん', '図書館'), entry('図書館', 'としょかん', '図書館'), entry('図書', 'としょ', '図書')];
    expect(resolveCandidates('図書館', entries)).toEqual({ kind: 'clear', candidate: { term: '図書館', reading: 'としょかん' } });
  });
  it('is ambiguous when a word has several readings', () => {
    const result = resolveCandidates('辛い', [entry('辛い', 'からい', '辛い'), entry('辛い', 'つらい', '辛い')]);
    expect(result).toMatchObject({ kind: 'ambiguous', candidates: [{ reading: 'からい' }, { reading: 'つらい' }] });
  });
  it('resolves inflected text to its dictionary form', () => {
    expect(resolveCandidates('食べた', [entry('食べる', 'たべる', '食べた')])).toMatchObject({ kind: 'clear', candidate: { term: '食べる' } });
  });
  it('ignores names, obsolete forms and readings without frequency data', () => {
    const entries = [
      entry('猫', 'ねこ', '猫'),
      entry('猫', 'ねこま', '猫', { frequencies: [] }),
      entry('猫', 'びょう', '猫', { score: -101 }),
      entry('猫', '', '猫', { definitions: [{ dictionary: 'JMnedict [2026]' }] }),
    ];
    expect(resolveCandidates('猫', entries)).toEqual({ kind: 'clear', candidate: { term: '猫', reading: 'ねこ' } });
    expect(resolveCandidates('猫', entries, { reading: 'ねこま' })).toMatchObject({ kind: 'clear', candidate: { reading: 'ねこま' } });
    expect(resolveCandidates('猫', entries, { reading: 'いぬ' })).toMatchObject({ kind: 'ambiguous' });
  });
  it('still finds a word that only exists as a name', () => {
    expect(resolveCandidates('翼', [entry('翼', 'つばさ', '翼', { definitions: [{ dictionary: 'JMnedict' }], frequencies: [] })])).toMatchObject({ kind: 'clear' });
  });
  it('reports not-found when only a prefix matched', () => {
    expect(resolveCandidates('図書ぬ', [entry('図書', 'としょ', '図書')])).toEqual({ kind: 'not-found' });
  });
});

describe('card fields', () => {
  const format = { name: 'F', type: 'term', deck: 'D', model: 'M', fields: { Front: { value: '{expression} [{reading}]' }, Back: { value: '{glossary}{unknown}' }, Extra: { value: 'fixed' } } };
  it('lists and fills markers, leaving literal text alone', () => {
    expect(markersIn(format)).toEqual(['expression', 'reading', 'glossary', 'unknown']);
    expect(renderFields(format, { expression: '猫', reading: 'ねこ', glossary: '$& cat' })).toEqual({ Front: '猫 [ねこ]', Back: '$& cat', Extra: 'fixed' });
  });
  it('splits and escapes the captured sentence', () => {
    const context = contextMarkers({ text: '猫', sentence: '<b>猫だ', source: { kind: 'test' } });
    expect(context).toMatchObject({ sentence: '&lt;b&gt;猫だ', 'cloze-prefix': '&lt;b&gt;', 'cloze-body': '猫', 'cloze-suffix': 'だ' });
  });
});

describe('sentences', () => {
  const tokens = [[{ text: '人生', reading: 'じんせい' }], [{ text: 'は', reading: '' }], [{ text: '辛', reading: 'つら' }, { text: 'い', reading: '' }]];
  it("matches Yomitan's furigana markup", () => {
    expect(furiganaHtml(tokens)).toBe('<span class="term"><ruby>人生<rt>じんせい</rt></ruby></span><span class="term">は</span><span class="term"><ruby>辛<rt>つら</rt></ruby>い</span>');
    expect(furiganaPlain(tokens)).toBe('人生[じんせい]は 辛[つら]い');
  });
  it('extracts the first glossary example without furigana', () => {
    const glossary = '<div data-sc-content="example-sentence"><div style="x" data-sc-content="example-sentence-a"><ruby>約<rt lang="ja">やく</rt></ruby><span>束</span>だ &amp; ね。</div><div data-sc-content="example-sentence-b">A promise.</div></div>';
    expect(exampleSentence(glossary)).toBe('約束だ & ね。');
    expect(exampleSentence('<div>none</div>')).toBeUndefined();
  });
  it('puts the sentence in the clipboard marker', () => {
    expect(contextMarkers({ text: '辛い', sentence: '人生は辛い', source: { kind: 'test' } })['clipboard-text']).toBe('人生は辛い');
  });
});
