/** What a card will say, as plain text. Shown for review only; the card itself is still built by Yomitan. */
export interface CardPreview {
  /** Dictionary example the card will use if no sentence was captured. */
  example?: string;
  frequency?: string;
  senses: Sense[];
}

export interface Sense {
  /** Part of speech and usage notes. Applies to the senses after it too, until the next one with tags. */
  tags?: string[];
  text: string;
}

/** Enforced here and checked by the site, so one huge entry can't be refused forever. */
export const PREVIEW_LIMITS = { senses: 30, text: 300, tags: 8, tag: 60, example: 1000, frequency: 20 } as const;

/** Yomitan's {frequency-harmonic-rank} for a word that no frequency list contains. */
const NO_FREQUENCY = '9999999';

export function cardPreview(definitions: { entries?: unknown[] }[], frequency?: string, example?: string): CardPreview {
  return {
    example: example?.slice(0, PREVIEW_LIMITS.example),
    frequency: frequency && frequency !== NO_FREQUENCY ? frequency.slice(0, PREVIEW_LIMITS.frequency) : undefined,
    senses: definitions.flatMap(({ entries = [] }) => entries.flatMap(sensesOf)).slice(0, PREVIEW_LIMITS.senses),
  };
}

type Node = { content?: unknown; text?: unknown; data?: { content?: string; code?: string } };

function sensesOf(entry: unknown): Sense[] {
  const senses: Sense[] = [];
  let tags: string[] = [];
  const add = (text: string) => {
    if (!text) return;
    senses.push({ ...(tags.length ? { tags: tags.slice(0, PREVIEW_LIMITS.tags) } : {}), text: text.slice(0, PREVIEW_LIMITS.text) });
    tags = [];
  };
  // Jitendex marks meanings with data.content = "glossary" and labels such as "noun" with data.code.
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== 'object' || node === null) return;
    const { content, data } = node as Node;
    if (data?.content === 'glossary') add((Array.isArray(content) ? content : [content]).map(plainText).filter(Boolean).join('; '));
    else if (data?.code) tags.push(...[plainText(content).slice(0, PREVIEW_LIMITS.tag)].filter(Boolean));
    else walk(content);
  };
  walk(entry);
  // Other dictionaries: plain strings, or markup we don't know.
  if (senses.length === 0) { tags = []; add(plainText(entry)); }
  return senses;
}

function plainText(node: unknown): string {
  if (typeof node === 'string') return node.trim();
  if (Array.isArray(node)) return node.map((child) => (typeof child === 'string' ? child : plainText(child))).join('').trim();
  if (typeof node !== 'object' || node === null) return '';
  const { content, text } = node as Node;
  return plainText(content ?? text);
}
