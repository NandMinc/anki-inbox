import type { Dictionary } from './dictionary.ts';
import type { Found } from './pictures.ts';
import type { Store } from './store.ts';

export interface BacklogDeps {
  store: Store;
  dictionary: Dictionary | null;
  findPictures: (word: string) => Promise<Found>;
  log: (message: string) => void;
}

/** A word whose picture search keeps failing goes without. */
const TRIES = 5;

/**
 * Does one piece of waiting work: every new word's lookup first (instant), then one word's pictures (slow, over the
 * network). What's left is in the database, so a restart carries on where it stopped.
 */
export async function runNext({ store, dictionary, findPictures, log }: BacklogDeps): Promise<'looked-up' | 'pictures' | 'failed' | 'idle'> {
  const word = dictionary && store.nextUnlooked();
  if (word) {
    let found = null;
    try {
      found = dictionary.lookUp(word.text);
    } catch (error) {
      log(`Couldn't look up a word: ${(error as Error).message}`); // the PC gets to try
    }
    store.saveDictionaryLookup(word.userId, word.id, word.text, found?.kind === 'not-found' ? null : found);
    return 'looked-up';
  }

  const next = store.nextWithoutPictures();
  if (!next) return 'idle';
  const { userId, id, text, lookup } = next;
  const candidates = lookup.kind === 'clear' ? [lookup.candidate] : lookup.kind === 'ambiguous' ? lookup.candidates : [];
  // はし could be a bridge or chopsticks: no picture until it's known which. 辛い is one spelling, but which meaning a
  // picture shows is still a guess, so there it's only offered.
  const terms = new Set(candidates.map((c) => c.term));
  try {
    const found: Found = terms.size === 1 ? await findPictures([...terms][0]!) : { pictures: [], sure: false };
    store.savePictures(userId, id, text, found.pictures, found.sure && lookup.kind === 'clear');
    return terms.size === 1 ? 'pictures' : 'looked-up';
  } catch (error) {
    log(`Picture search failed: ${(error as Error).message}`);
    store.pictureSearchFailed(userId, id, TRIES);
    return 'failed';
  }
}

const SECOND = 1000;
const PAUSE = { 'looked-up': 0, idle: 3 * SECOND, pictures: 10 * SECOND };

/** Works through the backlog at an easy pace until stopped. After a failure it waits a minute, then longer each time. */
export function startBacklog(deps: BacklogDeps): () => void {
  let timer: NodeJS.Timeout;
  let stopped = false;
  let failures = 0;
  const loop = async () => {
    let done: Awaited<ReturnType<typeof runNext>> = 'failed';
    try {
      done = await runNext(deps);
    } catch (error) {
      if (!stopped) deps.log(`Backlog: ${(error as Error).message}`);
    }
    if (stopped) return;
    failures = done === 'failed' ? failures + 1 : done === 'pictures' ? 0 : failures;
    timer = setTimeout(loop, done === 'failed' ? Math.min(60, 2 ** (failures - 1)) * 60 * SECOND : PAUSE[done]);
  };
  timer = setTimeout(loop, SECOND);
  return () => { stopped = true; clearTimeout(timer); };
}
