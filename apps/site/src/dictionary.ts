import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { cardPreview, deinflect, isType, jmdictEntries, resolveCandidates, type Candidate, type JmdictEntry, type JmdictWord, type Resolution } from '@anki-inbox/core';

export interface Dictionary {
  lookUp(text: string): Resolution;
  close(): void;
}

/** JMdict in a read-only SQLite file, made by scripts/build-dictionary.ts. Read from disk, so it needs little memory. */
export function openDictionary(path: string): Dictionary | null {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  const find = db.prepare('SELECT w.id, w.json FROM forms f JOIN words w ON w.id = f.word WHERE f.text = ? ORDER BY w.id');
  const labels = new Map(db.prepare('SELECT tag, label FROM tags').all().map((r) => [String(r.tag), String(r.label)]));
  const words = (form: string) => find.all(form).map((r) => JSON.parse(String(r.json)) as JmdictWord);

  return {
    lookUp(text) {
      const label = (tag: string) => labels.get(tag) ?? tag;
      const entries = [
        ...words(text).flatMap((word) => jmdictEntries(word, text, text, label)),
        ...deinflect(text).flatMap(({ term, type }) => words(term).filter((w) => isType(w, type)).flatMap((word) => jmdictEntries(word, term, text, label))),
      ].sort((a, b) => Number(b.common) - Number(a.common)); // stable, so otherwise in dictionary order
      const found = resolveCandidates(text, entries);
      const withPreview = (candidate: Candidate): Candidate => {
        const same = entries.filter((e) => e.headwords[0]!.term === candidate.term && e.headwords[0]!.reading === candidate.reading);
        return { ...candidate, preview: cardPreview(same.flatMap((e) => e.definitions), undefined, same.find((e: JmdictEntry) => e.example)?.example) };
      };
      if (found.kind === 'clear') return { kind: 'clear', candidate: withPreview(found.candidate) };
      if (found.kind === 'ambiguous') return { kind: 'ambiguous', candidates: found.candidates.map(withPreview) };
      return found;
    },
    close: () => db.close(),
  };
}
