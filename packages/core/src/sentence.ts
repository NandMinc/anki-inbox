import { escapeHtml, unescapeHtml } from './html.ts';

/** Yomitan's `tokenize` output: words, each split into segments with an optional reading. */
export type Tokens = { text: string; reading: string }[][];

/** Same markup as Yomitan's {sentence-furigana}. */
export function furiganaHtml(tokens: Tokens): string {
  return tokens
    .map((word) => `<span class="term">${word.map(({ text, reading }) =>
      reading ? `<ruby>${escapeHtml(text)}<rt>${escapeHtml(reading)}</rt></ruby>` : escapeHtml(text)).join('')}</span>`)
    .join('');
}

/** Same bracket notation as Yomitan's {sentence-furigana-plain}: 人生[じんせい]は 辛[つら]い */
export function furiganaPlain(tokens: Tokens): string {
  return tokens
    .flat()
    .map(({ text, reading }) => (reading ? ` ${escapeHtml(text)}[${escapeHtml(reading)}]` : escapeHtml(text)))
    .join('')
    .trimStart();
}

/** The first example sentence inside a rendered Jitendex glossary, as plain text. */
export function exampleSentence(glossary: string): string | undefined {
  const html = /data-sc-content="example-sentence-a"[^>]*>([\s\S]*?)<\/div>/.exec(glossary)?.[1];
  if (!html) return undefined;
  return unescapeHtml(html.replace(/<(rt|rp)\b[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '')).trim() || undefined;
}
