import { shortGloss } from './gloss.ts';
import type { CardPreview } from './preview.ts';

/** A dictionary entry the captured text could mean, identified by spelling + reading. */
export interface Candidate {
  term: string;
  reading: string;
  /** Short meaning, for display only. */
  gloss?: string;
  /** What its card will say, for display only. */
  preview?: CardPreview;
}

/** The parts of Yomitan's `termEntries` response we rely on. */
export interface TermEntry {
  /** Negative for obsolete, rare and irregular forms (Jitendex). */
  score: number;
  headwords: {
    term: string;
    reading: string;
    sources: { originalText: string; isPrimary: boolean }[];
  }[];
  definitions: { dictionary: string; entries?: unknown[] }[];
  frequencies: { headwordIndex: number }[];
}

export type Resolution =
  | { kind: 'clear'; candidate: Candidate }
  | { kind: 'ambiguous'; candidates: Candidate[] }
  | { kind: 'not-found' };

const NAME_DICTIONARY = /^JMnedict/i;

/**
 * Decides what a word means only when there is one plausible answer; otherwise it's the user's call.
 * Candidates keep Yomitan's order, most likely first. An explicit `choice` may pick any match,
 * including the implausible ones that are hidden by default.
 */
export function resolveCandidates(text: string, entries: TermEntry[], choice: Partial<Candidate> = {}): Resolution {
  const found = new Map<string, { candidate: Candidate; standard: boolean; attested: boolean }>();
  for (const { score, headwords, definitions, frequencies } of entries) {
    const isName = definitions.length > 0 && definitions.every((d) => NAME_DICTIONARY.test(d.dictionary));
    headwords.forEach(({ term, reading, sources }, index) => {
      // Yomitan also matches prefixes (辛い finds 辛); only whole-text matches count.
      if (!sources.some((s) => s.isPrimary && s.originalText === text)) return;
      // Yomitan leaves the reading empty for some kana-only words.
      const identity = { term, reading: reading || term };
      const key = JSON.stringify(identity);
      const previous = found.get(key);
      const candidate: Candidate = previous?.candidate ?? identity;
      candidate.gloss ??= shortGloss(definitions);
      found.set(key, {
        candidate,
        standard: (previous?.standard ?? false) || (!isName && score >= 0),
        attested: (previous?.attested ?? false) || frequencies.some((f) => f.headwordIndex === index),
      });
    });
  }

  const all = [...found.values()];
  if (all.length === 0) return { kind: 'not-found' };

  if (choice.term || choice.reading) {
    const chosen = all.filter(
      ({ candidate: c }) => (!choice.term || c.term === choice.term) && (!choice.reading || c.reading === choice.reading),
    );
    return decide((chosen.length ? chosen : all).map((f) => f.candidate), chosen.length > 0);
  }

  const standard = all.filter((f) => f.standard);
  const attested = standard.filter((f) => f.attested);
  const plausible = attested.length ? attested : standard.length ? standard : all;
  return decide(plausible.map((f) => f.candidate));
}

function decide(candidates: Candidate[], mayBeClear = true): Resolution {
  const [first] = candidates;
  return first && candidates.length === 1 && mayBeClear
    ? { kind: 'clear', candidate: first }
    : { kind: 'ambiguous', candidates };
}
