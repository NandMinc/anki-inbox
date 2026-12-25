import { imageType, type ImageType } from './image.ts';

export interface Picture { title: string; type: ImageType; data: Buffer }
export interface Found {
  pictures: Picture[];
  /** Whether the first one clearly shows the word, so it may go on the card unasked. */
  sure: boolean;
}

/** How many pictures a word gets to choose from. */
const MOST = 4;
/** They go into the user's Anki collection and sync to their phone. */
const PICTURE_BYTES = 300 * 1024;
/** The only places the server fetches pictures from, whatever address a search result gives. */
const HOSTS = /^(?:[\w-]+\.)*(?:googleusercontent\.com|bp\.blogspot\.com|gstatic\.com|serpapi\.com)$/;

type Fetch = typeof fetch;
interface Result { title: string; url: string }

async function get(fetcher: Fetch, url: string, init: RequestInit = {}): Promise<Response> {
  return fetcher(url, { ...init, signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'anki-inbox (github.com/NandMinc/anki-inbox)' } });
}

/** 0 is a picture of just the word, up to 1 a clear match, 2 a word that merely contains it (約束手形 for 約束). */
export function rank(title: string, word: string): number | null {
  // Titles look like 図書館のイラスト「レンガ造りの図書館」 or 魚を食べる人のイラスト（女の子）
  const subject = title.replace(/の(?:イラスト|マーク|背景素材).*$|[（「(].*$/, '');
  const at = subject.indexOf(word);
  if (at < 0) return null;
  if (subject === word) return 0;
  const [before, after] = [subject.slice(0, at), subject.slice(at + word.length)];
  // A verb or adjective goes straight in front of what it describes: 泳ぐ人 is still about swimming. People do it best.
  const describes = /\p{Script=Hiragana}$/u.test(word);
  if (describes && after.startsWith('人')) return 0.5;
  const joined = /[\p{Script=Han}\p{Script=Katakana}ー]$/u.test(before) || (!describes && /^[\p{Script=Han}\p{Script=Katakana}ー]/u.test(after));
  return joined ? 2 : 1;
}

/** 諦める → 諦め, which titles use as often as the dictionary form. */
const stem = (word: string) => (/[\p{Script=Han}].*[うくぐすつぬぶむるい]$/u.test(word) && word.length > 2 ? word.slice(0, -1) : null);

/** Irasutoya: Japanese illustrations for everyday words. Its search goes by date, so the ranking is ours. */
async function irasutoya(fetcher: Fetch, word: string): Promise<(Result & { rank: number })[]> {
  for (const query of [word, stem(word)]) {
    if (!query) continue;
    const response = await get(fetcher, `https://www.irasutoya.com/feeds/posts/default?alt=json&max-results=100&q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error(`Irasutoya answered ${response.status}`);
    const { feed } = (await response.json()) as { feed: { entry?: { title: { $t: string }; content?: { $t: string } }[] } };
    const found = (feed.entry ?? []).flatMap((entry) => {
      const title = entry.title.$t;
      const url = /<img[^>]+src="([^"]+)"/.exec(entry.content?.$t ?? '')?.[1];
      const r = rank(title, query);
      return url && r !== null ? [{ title, url: url.replace(/\/s\d+(?:-c)?\//, '/s400/'), rank: r }] : [];
    });
    if (found.length) return found.sort((a, b) => a.rank - b.rank || a.title.length - b.title.length);
  }
  return [];
}

/** Google Images through SerpApi, with the small copies it keeps: never the pages the pictures come from. */
async function google(fetcher: Fetch, word: string, key: string): Promise<Result[]> {
  const query = new URLSearchParams({ engine: 'google_images_light', q: `${word} イラスト`, hl: 'ja', gl: 'jp', safe: 'active', api_key: key });
  const response = await get(fetcher, `https://serpapi.com/search.json?${query}`);
  const body = (await response.json()) as { images_results?: { title?: string; thumbnail?: string }[]; error?: string };
  if (body.images_results) return body.images_results.flatMap((r) => (r.thumbnail ? [{ title: r.title ?? '', url: r.thumbnail }] : []));
  if (body.error?.includes('any results')) return []; // finding nothing is reported as an error too
  throw new Error(`Google search: ${body.error ?? response.status}`);
}

async function download(fetcher: Fetch, { title, url }: Result): Promise<Picture | null> {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' || !HOSTS.test(hostname)) return null;
    const response = await get(fetcher, url, { redirect: 'error' });
    if (!response.ok || !response.body) return null;
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += part.byteLength;
      if (size > PICTURE_BYTES) return null;
      parts.push(part);
    }
    const data = Buffer.concat(parts);
    const type = imageType(data);
    return type && { title: title.slice(0, 200), type, data };
  } catch {
    return null; // one broken picture shouldn't cost the word its others
  }
}

/**
 * Pictures for a word, best first. Google is asked only when Irasutoya has nothing that clearly fits, since searches
 * are limited. Throws only if Irasutoya can't be reached, so the caller can try again later.
 */
export async function findPictures(word: string, { serpapiKey, fetcher = fetch, log }: { serpapiKey: string | null; fetcher?: Fetch; log: (message: string) => void }): Promise<Found> {
  const drawn = await irasutoya(fetcher, word);
  const clear = drawn.filter((r) => r.rank < 2);
  let searched: Result[] = [];
  if (clear.length === 0 && serpapiKey) {
    // Out of searches or a wrong key: carry on with what we have rather than hold up the backlog.
    searched = await google(fetcher, word, serpapiKey).catch((error: Error) => { log(error.message.replaceAll(serpapiKey, '***')); return []; });
  }
  const pictures: Picture[] = [];
  let sure = false;
  for (const result of [...clear, ...searched, ...drawn.filter((r) => r.rank === 2)].slice(0, MOST * 2)) {
    const picture = await download(fetcher, result);
    if (!picture || pictures.some((p) => p.data.equals(picture.data))) continue;
    if (pictures.length === 0) sure = !('rank' in result) || (result as { rank: number }).rank < 2;
    if (pictures.push(picture) === MOST) break;
  }
  return { pictures, sure };
}
