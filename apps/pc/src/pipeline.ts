import {
  cardPreview, contextMarkers, exampleSentence, markersIn, renderFields, resolveCandidates,
  type Candidate, type Capture, type CardFormat, type Resolution,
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

const sameWord = (a: { term: string; reading: string }, b: Candidate) => a.term === b.term && (a.reading || a.term) === b.reading;

/** Leaves room for the rest of the request under the site's 64 KB limit. */
const PREVIEW_BYTES = 48 * 1024;

/** Finds the readings a word could have, each with a preview of its card. Fetches no audio and never touches Anki. */
export async function lookUp(yomitan: Yomitan, text: string): Promise<Resolution> {
  const entries = await yomitan.termEntries(text);
  const found = resolveCandidates(text, entries);
  if (found.kind === 'not-found') return found;

  const { fields } = await yomitan.ankiFields(text, ['expression', 'reading', 'glossary', 'frequency-harmonic-rank'], { includeMedia: false });
  let room = PREVIEW_BYTES;
  const withPreview = (candidate: Candidate): Candidate => {
    const entry = entries.find((e) => e.headwords.some((h) => sameWord(h, candidate)));
    const values = fields.find((f) => sameWord({ term: f.expression ?? '', reading: f.reading ?? '' }, candidate));
    if (!entry || !values) return candidate;
    const preview = cardPreview(entry.definitions, values['frequency-harmonic-rank'], exampleSentence(values.glossary ?? ''));
    room -= Buffer.byteLength(JSON.stringify(preview));
    return room < 0 ? candidate : { ...candidate, preview };
  };
  return found.kind === 'clear'
    ? { kind: 'clear', candidate: withPreview(found.candidate) }
    : { kind: 'ambiguous', candidates: found.candidates.map(withPreview) };
}

/** Builds the card Yomitan would have made. `choice` narrows an ambiguous word to one reading. */
export async function buildCard(
  yomitan: Yomitan, format: CardFormat, capture: Capture, choice: Partial<Candidate> = {}, image?: Media, imageOptional = false,
): Promise<BuildResult> {
  const resolution = resolveCandidates(capture.text, await yomitan.termEntries(capture.text), choice);
  if (resolution.kind !== 'clear') return resolution;
  const { candidate } = resolution;

  // First pass finds the entry's position cheaply; the second fetches audio up to that entry only.
  const identity = await yomitan.ankiFields(capture.text, ['expression', 'reading'], { includeMedia: false });
  const index = identity.fields.findIndex(
    (f) => sameWord({ term: f.expression ?? '', reading: f.reading ?? '' }, candidate),
  );
  if (index < 0) {
    throw new Error(`Yomitan found ${candidate.term} (${candidate.reading}) but returned no card for it. Is result grouping set to "Group term-reading pairs"?`);
  }
  const rendered = await yomitan.ankiFields(capture.text, [...new Set([...markersIn(format), 'glossary'])], { maxEntries: index + 1, includeMedia: true });
  const values = rendered.fields[index];
  if (!values) throw new Error(`Yomitan returned no fields for ${candidate.term} (${candidate.reading}).`);

  const sentence = capture.sentence?.trim() || exampleSentence(values.glossary ?? '');
  const tokens = sentence ? await yomitan.tokenize(sentence) : [];
  const fields = renderFields(format, { ...values, ...contextMarkers({ ...capture, sentence }, tokens, image?.ankiFilename) });
  const html = Object.values(fields).join('\n');
  // A picture the site picked is a bonus: without room for it, the card is made as before.
  if (image && !imageOptional && !html.includes(image.ankiFilename)) {
    throw new Error('Your Yomitan card format has no place for a picture. Add {clipboard-image} to a field, or remove the picture.');
  }
  return {
    kind: 'built',
    card: {
      note: { deckName: format.deck, modelName: format.model, fields, tags: ['anki-inbox'] },
      media: [...rendered.dictionaryMedia, ...rendered.audioMedia, ...(image ? [image] : [])].filter((m) => html.includes(m.ankiFilename)),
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
