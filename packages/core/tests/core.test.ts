import { describe, expect, it } from 'vitest';
import { contextMarkers, markersIn, renderFields, resolveCandidates, type TermEntry } from '../src/index.ts';

const entry = (term: string, reading: string, originalText: string): TermEntry => ({
  headwords: [{ term, reading, sources: [{ originalText, isPrimary: true }] }],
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
