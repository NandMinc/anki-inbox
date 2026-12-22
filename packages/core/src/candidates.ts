/** A dictionary entry the captured text could mean, identified by spelling + reading. */
export interface Candidate {
  term: string;
  reading: string;
}

/** The parts of Yomitan's `termEntries` response we rely on. */
export interface TermEntry {
  headwords: {
    term: string;
    reading: string;
    sources: { originalText: string; isPrimary: boolean }[];
  }[];
}

export type Resolution =
  | { kind: 'clear'; candidate: Candidate }
  | { kind: 'ambiguous'; candidates: Candidate[] }
  | { kind: 'not-found' };

/**
 * Yomitan also matches prefixes (辛い finds 辛), so only headwords that account for the whole
 * text count. Anything other than exactly one of those is the user's decision, never a guess.
 */
export function resolveCandidates(text: string, entries: TermEntry[]): Resolution {
  const found = new Map<string, Candidate>();
  for (const { headwords } of entries) {
    for (const { term, reading, sources } of headwords) {
      if (!sources.some((s) => s.isPrimary && s.originalText === text)) continue;
      // Yomitan leaves the reading empty for some kana-only words.
      const candidate = { term, reading: reading || term };
      found.set(JSON.stringify(candidate), candidate);
    }
  }
  const candidates = [...found.values()];
  const [first] = candidates;
  if (!first) return { kind: 'not-found' };
  return candidates.length === 1 ? { kind: 'clear', candidate: first } : { kind: 'ambiguous', candidates };
}
