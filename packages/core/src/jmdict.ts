import type { TermEntry } from './candidates.ts';
import type { WordType } from './deinflect.ts';

/** The parts of a jmdict-simplified word we keep. */
export interface JmdictWord {
  kanji: { common: boolean; text: string; tags: string[] }[];
  kana: { common: boolean; text: string; tags: string[]; appliesToKanji: string[] }[];
  sense: {
    partOfSpeech: string[];
    misc: string[];
    appliesToKanji: string[];
    appliesToKana: string[];
    gloss: { text: string }[];
    examples?: { sentences: { lang: string; text: string }[] }[];
  }[];
}

/** Forms that exist only so a search finds the word. Jitendex shows no entry for them, so neither do we. */
const SEARCH_ONLY = new Set(['sK', 'sk']);
/** Rare, outdated and irregular forms: Jitendex gives these a negative score. */
const UNUSUAL = new Set(['rK', 'rk', 'oK', 'ok', 'iK', 'ik', 'io']);

const IS: Record<WordType, RegExp> = { v1: /^v1/, v5: /^v5/, vs: /^vs-[is]/, vk: /^vk/, 'adj-i': /^adj-ix?$/ };
export const isType = (word: JmdictWord, type: WordType) => word.sense.some((s) => s.partOfSpeech.some((p) => IS[type].test(p)));

const applies = (list: string[], text: string) => list.includes('*') || list.includes(text);

export interface JmdictEntry extends TermEntry {
  common: boolean;
  example?: string;
}

/**
 * The same shape Yomitan gives, so one set of rules decides what's ambiguous whoever did the lookup.
 * `form` is the dictionary form found in `word`; `text` is what the user saved.
 */
export function jmdictEntries(word: JmdictWord, form: string, text: string, label: (tag: string) => string): JmdictEntry[] {
  const usable = <T extends { tags: string[] }>(forms: T[]) => forms.filter((f) => !f.tags.some((t) => SEARCH_ONLY.has(t)));
  const kanji = usable(word.kanji);
  const entries: JmdictEntry[] = [];
  for (const kana of usable(word.kana)) {
    const written = kanji.filter((k) => applies(kana.appliesToKanji, k.text));
    // やはり, ちょっと: every kanji spelling is rare, so saved in kana, it's a kana word.
    const spellings = form === kana.text && written.every((k) => k.tags.some((t) => UNUSUAL.has(t))) ? [] : written;
    for (const spelling of spellings.length ? spellings : [null]) {
      const term = spelling?.text ?? kana.text;
      if (form !== term && form !== kana.text) continue;
      const senses = word.sense.filter((s) => (!spelling || applies(s.appliesToKanji, term)) && applies(s.appliesToKana, kana.text));
      if (senses.length === 0) continue;
      const tags = [...(spelling?.tags ?? []), ...kana.tags];
      entries.push({
        score: tags.some((t) => UNUSUAL.has(t)) ? -1 : 0,
        common: (spelling?.common ?? true) && kana.common,
        headwords: [{ term, reading: kana.text, sources: [{ originalText: text, isPrimary: true }] }],
        definitions: [{ dictionary: 'JMdict', entries: [definition(senses, label)] }],
        frequencies: [],
        example: senses.flatMap((s) => s.examples ?? []).flatMap((e) => e.sentences).find((s) => s.lang === 'jpn')?.text,
      });
    }
  }
  return entries;
}

/** Marked up like Jitendex, which `shortGloss` and `cardPreview` already read. */
function definition(senses: JmdictWord['sense'], label: (tag: string) => string): unknown {
  let last = '';
  return {
    content: senses.flatMap((sense) => {
      const pos = sense.partOfSpeech.join();
      const tags = [...(pos === last ? [] : sense.partOfSpeech), ...sense.misc];
      last = pos;
      return [
        ...tags.map((tag) => ({ data: { code: tag }, content: label(tag) })),
        { data: { content: 'glossary' }, content: sense.gloss.map((g) => g.text) },
      ];
    }),
  };
}
