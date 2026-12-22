import type { CardFormat, TermEntry, Tokens } from '@anki-inbox/core';

export interface Media {
  ankiFilename: string;
  /** base64 */
  content: string;
}

export interface AnkiFields {
  /** One record per dictionary entry: marker -> rendered HTML. */
  fields: Record<string, string>[];
  dictionaryMedia: Media[];
  audioMedia: Media[];
}

export interface Yomitan {
  version(): Promise<string>;
  cardFormats(): Promise<CardFormat[]>;
  termEntries(term: string): Promise<TermEntry[]>;
  tokenize(text: string): Promise<Tokens>;
  ankiFields(text: string, markers: string[], options: { maxEntries?: number; includeMedia: boolean }): Promise<AnkiFields>;
}

/** Client for https://github.com/yomidevs/yomitan-api. Works only while the browser is running. */
export function yomitanClient(url: string): Yomitan {
  async function call<T>(path: string, body: unknown = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${url}/${path}`, { method: 'POST', body: JSON.stringify(body) });
    } catch (cause) {
      throw new Error(`Can't reach the Yomitan API at ${url}. Is Chrome open and "Enable Yomitan API" on?`, { cause });
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`Yomitan API /${path} failed (${response.status}): ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }

  return {
    version: async () => (await call<{ version: string }>('yomitanVersion')).version,
    cardFormats: () => call<CardFormat[]>('ankiCardFormats'),
    termEntries: async (term) => (await call<{ dictionaryEntries: TermEntry[] }>('termEntries', { term })).dictionaryEntries,
    tokenize: async (text) => {
      const [result] = await call<{ content: Tokens }[]>('tokenize', { text, scanLength: 16 });
      return result?.content ?? [];
    },
    ankiFields: (text, markers, options) => call<AnkiFields>('ankiFields', { text, type: 'term', markers, ...options }),
  };
}
