import type { AgentResult, CardFormat, InboxItem } from '@anki-inbox/core';
import type { Anki } from './anki.ts';
import { addCard, buildCard, lookUp } from './pipeline.ts';
import type { Site } from './site.ts';
import type { Media, Yomitan } from './yomitan.ts';

export interface AgentDeps {
  site: Site;
  yomitan: Yomitan;
  anki: Anki;
  loadFormat: () => Promise<CardFormat>;
  log: (message: string) => void;
}

/** One pass: look up new words, then turn approved ones into cards. Throws if a needed app is closed. */
export async function runOnce({ site, yomitan, anki, loadFormat, log }: AgentDeps): Promise<void> {
  const { lookup, approved } = await site.work();

  for (const { id, text } of lookup) {
    const found = await lookUp(yomitan, text);
    await site.saveLookup(id, text, found);
    log(`Looked up ${text}: ${found.kind}`);
  }
  if (approved.length === 0) return;

  // Checked first so a closed app leaves words in Outgoing, while an error below is about the word itself.
  const format = await loadFormat();
  await anki.version();
  let added = 0;
  for (const item of approved) {
    // Outside the catch: a site hiccup should leave the word in Outgoing, not send it back.
    const image = item.image ? await site.image(item.id) : undefined;
    const result = await makeCard(yomitan, anki, format, item, image).catch(
      (error: Error): AgentResult => ({ kind: 'returned', problem: error.message.slice(0, 500) }),
    );
    await site.saveResult(item.id, result);
    if (result.kind === 'added') added++;
    log(`${item.text}: ${result.kind === 'returned' ? `sent back (${result.problem})` : result.kind}`);
  }
  if (added > 0) await anki.sync();
}

async function makeCard(yomitan: Yomitan, anki: Anki, format: CardFormat, item: InboxItem, image?: Media): Promise<AgentResult> {
  const built = await buildCard(yomitan, format, item, item.choice ?? {}, image, item.imageAuto);
  if (built.kind === 'not-found') return { kind: 'returned', problem: 'Not in your Yomitan dictionaries.', lookup: built };
  if (built.kind === 'ambiguous') return { kind: 'returned', problem: 'Pick a reading.', lookup: await lookUp(yomitan, item.text) };
  const result = await addCard(anki, built.card);
  if (result.kind === 'added') return result;
  return /duplicate/i.test(result.reason) ? { kind: 'duplicate' } : { kind: 'returned', problem: result.reason };
}

/** Repeats until stopped, reporting each distinct problem once rather than every time. */
export async function runForever(deps: AgentDeps, intervalMs: number): Promise<never> {
  let lastProblem = '';
  for (;;) {
    try {
      await runOnce(deps);
      if (lastProblem) deps.log('Working again.');
      lastProblem = '';
    } catch (error) {
      const { message } = error as Error;
      if (message !== lastProblem) deps.log(message);
      lastProblem = message;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
