import type { AgentResult, AgentWork, Resolution } from '@anki-inbox/core';
import type { Media } from './yomitan.ts';

export interface Site {
  work(): Promise<AgentWork>;
  image(id: string): Promise<Media>;
  saveLookup(id: string, text: string, lookup: Resolution): Promise<void>;
  saveResult(id: string, result: AgentResult): Promise<void>;
}

export function siteClient(url: string, key: string, request: typeof fetch = fetch): Site {
  async function call<T>(path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await request(`${url}/api/agent/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (cause) {
      throw new Error(`Can't reach the site at ${url}.`, { cause });
    }
    if (!response.ok) throw new Error(`Site: ${((await response.json().catch(() => ({}))) as { error?: string }).error ?? response.status}`);
    return (await response.json()) as T;
  }
  return {
    work: () => call('work'),
    image: (id) => call(`captures/${id}/image`),
    saveLookup: async (id, text, lookup) => void (await call(`captures/${id}/lookup`, { text, lookup })),
    saveResult: async (id, result) => void (await call(`captures/${id}/result`, result)),
  };
}
