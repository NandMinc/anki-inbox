export interface Note {
  deckName: string;
  modelName: string;
  fields: Record<string, string>;
  tags: string[];
}

export interface Anki {
  version(): Promise<number>;
  /** Why the note can't be added (e.g. a duplicate), or null if it can. */
  whyNotAddable(note: Note): Promise<string | null>;
  storeMedia(filename: string, base64: string): Promise<void>;
  addNote(note: Note): Promise<number>;
  sync(): Promise<void>;
}

/** Client for the AnkiConnect add-on. Works only while Anki is running. */
export function ankiClient(url: string): Anki {
  async function call<T>(action: string, params: unknown = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, { method: 'POST', body: JSON.stringify({ action, version: 6, params }) });
    } catch (cause) {
      throw new Error(`Can't reach AnkiConnect at ${url}. Is Anki open?`, { cause });
    }
    const { result, error } = (await response.json()) as { result: T; error: string | null };
    if (error) throw new Error(`Anki: ${error}`);
    return result;
  }

  return {
    version: () => call<number>('version'),
    whyNotAddable: async (note) => {
      const [check] = await call<{ canAdd: boolean; error?: string }[]>('canAddNotesWithErrorDetail', { notes: [note] });
      return check?.canAdd ? null : (check?.error ?? 'unknown reason');
    },
    storeMedia: async (filename, data) => void (await call('storeMediaFile', { filename, data })),
    addNote: (note) => call<number>('addNote', { note }),
    sync: async () => void (await call('sync')),
  };
}
