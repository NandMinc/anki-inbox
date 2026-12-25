import type { Dictionary } from './dictionary.ts';
import type { Store } from './store.ts';

/** Looks up one waiting word in the site's own dictionary. False when there's nothing to do. */
export function lookUpNext(store: Store, dictionary: Dictionary, log: (message: string) => void): boolean {
  const word = store.nextUnlooked();
  if (!word) return false;
  let found = null;
  try {
    found = dictionary.lookUp(word.text);
  } catch (error) {
    log(`Couldn't look up a word: ${(error as Error).message}`); // the PC gets to try
  }
  if (!found || found.kind === 'not-found') store.leaveToPc(word.userId, word.id);
  else store.saveLookup(word.userId, word.id, word.text, found);
  return true;
}

/** Works through new words in the background until stopped. What's waiting is in the database, so a restart loses nothing. */
export function startBacklog(store: Store, dictionary: Dictionary, log: (message: string) => void): () => void {
  let timer: NodeJS.Timeout;
  const next = () => {
    let busy = false;
    try {
      busy = lookUpNext(store, dictionary, log);
    } catch (error) {
      log(`Backlog: ${(error as Error).message}`);
    }
    timer = setTimeout(next, busy ? 50 : 2000);
  };
  timer = setTimeout(next, 0);
  return () => clearTimeout(timer);
}
