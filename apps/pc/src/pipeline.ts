import {
  contextMarkers, markersIn, renderFields, resolveCandidates,
  type Candidate, type Capture, type CardFormat,
} from '@anki-inbox/core';
import type { Anki, Note } from './anki.ts';
import type { Media, Yomitan } from './yomitan.ts';

export interface BuiltCard {
  note: Note;
  media: Media[];
}

export type BuildResult =
  | { kind: 'built'; card: BuiltCard }
  | { kind: 'ambiguous'; candidates: Candidate[] }
  | { kind: 'not-found' };

export function pickFormat(formats: CardFormat[], name?: string): CardFormat {
  const terms = formats.filter((f) => f.type === 'term');
  const format = name ? terms.find((f) => f.name === name) : terms[0];
  if (!format) {
    throw new Error(`No Yomitan term card format${name ? ` named "${name}"` : ''}. Available: ${terms.map((f) => f.name).join(', ') || 'none'}`);
  }
  return format;
}

/** Builds the card Yomitan would have made. `choice` narrows an ambiguous word to one reading. */
export async function buildCard(
  yomitan: Yomitan, format: CardFormat, capture: Capture, choice: Partial<Candidate> = {},
): Promise<BuildResult> {
  const resolution = resolveCandidates(capture.text, await yomitan.termEntries(capture.text));
  if (resolution.kind === 'not-found') return resolution;

  const all = resolution.kind === 'clear' ? [resolution.candidate] : resolution.candidates;
  const matches = all.filter(
    (c) => (!choice.term || c.term === choice.term) && (!choice.reading || c.reading === choice.reading),
  );
  const [candidate] = matches;
  if (!candidate || matches.length > 1) return { kind: 'ambiguous', candidates: matches.length ? matches : all };

  // First pass finds the entry's position cheaply; the second fetches audio up to that entry only.
  const identity = await yomitan.ankiFields(capture.text, ['expression', 'reading'], { includeMedia: false });
  const index = identity.fields.findIndex(
    (f) => f.expression === candidate.term && (f.reading || f.expression) === candidate.reading,
  );
  if (index < 0) {
    throw new Error(`Yomitan found ${candidate.term} (${candidate.reading}) but returned no card for it. Is result grouping set to "Group term-reading pairs"?`);
  }
  const rendered = await yomitan.ankiFields(capture.text, markersIn(format), { maxEntries: index + 1, includeMedia: true });
  const values = rendered.fields[index];
  if (!values) throw new Error(`Yomitan returned no fields for ${candidate.term} (${candidate.reading}).`);

  const fields = renderFields(format, { ...values, ...contextMarkers(capture) });
  const html = Object.values(fields).join('\n');
  return {
    kind: 'built',
    card: {
      note: { deckName: format.deck, modelName: format.model, fields, tags: ['anki-inbox'] },
      media: [...rendered.dictionaryMedia, ...rendered.audioMedia].filter((m) => html.includes(m.ankiFilename)),
    },
  };
}

export type AddResult = { kind: 'added'; noteId: number } | { kind: 'rejected'; reason: string };

export async function addCard(anki: Anki, { note, media }: BuiltCard): Promise<AddResult> {
  // Checked before uploading so duplicates don't leave orphaned audio in the collection.
  const reason = await anki.whyNotAddable(note);
  if (reason) return { kind: 'rejected', reason };
  for (const { ankiFilename, content } of media) await anki.storeMedia(ankiFilename, content);
  return { kind: 'added', noteId: await anki.addNote(note) };
}
