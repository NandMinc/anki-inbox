import type { Capture } from './capture.ts';
import { escapeHtml } from './html.ts';
import { furiganaHtml, furiganaPlain, type Tokens } from './sentence.ts';

/** A card format as configured in Yomitan (`ankiCardFormats`). */
export interface CardFormat {
  name: string;
  type: string;
  deck: string;
  model: string;
  fields: Record<string, { value: string }>;
}

const MARKER = /\{([\p{Letter}\p{Number}_-]+)\}/gu;

/** The Yomitan markers a format uses, without braces. */
export function markersIn(format: CardFormat): string[] {
  const markers = new Set<string>();
  for (const { value } of Object.values(format.fields)) {
    for (const match of value.matchAll(MARKER)) markers.add(match[1]!);
  }
  return [...markers];
}

/** Fills the format's field templates. Unknown markers become empty. */
export function renderFields(format: CardFormat, values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(format.fields).map(([name, { value }]) => [
      name,
      value.replace(MARKER, (_, marker: string) => values[marker] ?? ''),
    ]),
  );
}

/**
 * Markers describing where the word was read. Yomitan's API only sees the bare word, so it would
 * fill these with the word itself; we supply them from the capture instead. {clipboard-text} gets the
 * sentence because that is what Matt's template (and Textractor habit) uses it for.
 */
export function contextMarkers({ text, sentence = '', source }: Capture, tokens: Tokens = [], imageFile = ''): Record<string, string> {
  const at = sentence.indexOf(text);
  const found = at >= 0;
  const plain = escapeHtml(sentence);
  const image = imageFile && `<img src="${escapeHtml(imageFile)}">`;
  return {
    sentence: plain,
    'sentence-furigana': furiganaHtml(tokens),
    'sentence-furigana-plain': furiganaPlain(tokens),
    'cloze-prefix': found ? escapeHtml(sentence.slice(0, at)) : '',
    'cloze-body': found ? escapeHtml(text) : '',
    'cloze-suffix': found ? escapeHtml(sentence.slice(at + text.length)) : '',
    'document-title': escapeHtml(source.title ?? ''),
    url: escapeHtml(source.url ?? ''),
    'popup-selection-text': '',
    'clipboard-text': plain,
    'clipboard-image': image,
    screenshot: image,
  };
}
