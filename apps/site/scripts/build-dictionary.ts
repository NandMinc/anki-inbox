// Downloads JMdict and turns it into the SQLite file the site looks words up in. The Docker build runs it; for a local
// site, run `npm run dictionary`. Needs about 1 GB of memory for a few seconds; the site itself needs next to none.
//
//   node apps/site/scripts/build-dictionary.ts [output file] [already downloaded .tgz]
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import type { JmdictWord } from '@anki-inbox/core';

// To update: take a newer "jmdict-examples-eng" .tgz from github.com/scriptin/jmdict-simplified/releases, with its sha256.
const VERSION = '3.6.2+20261221203755';
const SHA256 = '2e52fc3b32fb3c50b42742f8791fc790e1c9229ec9905eb1969fe25d22d94763';
const URL_ = `https://github.com/scriptin/jmdict-simplified/releases/download/${encodeURIComponent(VERSION)}/jmdict-examples-eng-${encodeURIComponent(VERSION)}.json.tgz`;

const [output = 'dictionary.db', local] = process.argv.slice(2);

async function download(): Promise<Buffer> {
  const response = await fetch(URL_);
  if (!response.ok) throw new Error(`Couldn't download JMdict (${response.status}) from ${URL_}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The first .json file in a tar archive. */
function untar(tar: Buffer): Buffer {
  for (let at = 0; at + 512 <= tar.length;) {
    const field = (start: number, length: number) => tar.toString('latin1', at + start, at + start + length).replace(/\0.*$/s, '');
    const size = Number.parseInt(field(124, 12).trim() || '0', 8);
    if (field(0, 100).endsWith('.json')) return tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error('No JSON file in the download.');
}

const archive = local ? readFileSync(local) : await download();
const actual = createHash('sha256').update(archive).digest('hex');
if (actual !== SHA256) throw new Error(`The JMdict download isn't the file we expect (sha256 ${actual}).`);
const { words, tags } = JSON.parse(untar(gunzipSync(archive)).toString('utf8')) as { words: (JmdictWord & { id: string })[]; tags: Record<string, string> };

const part = `${output}.part`;
rmSync(part, { force: true });
const db = new DatabaseSync(part);
db.exec(`
  PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
  CREATE TABLE words (id INTEGER PRIMARY KEY, json TEXT NOT NULL);
  CREATE TABLE forms (text TEXT NOT NULL, word INTEGER NOT NULL, PRIMARY KEY (text, word)) WITHOUT ROWID;
  CREATE TABLE tags (tag TEXT PRIMARY KEY, label TEXT NOT NULL);
  BEGIN;
`);
const addWord = db.prepare('INSERT INTO words VALUES (?, ?)');
const addForm = db.prepare('INSERT OR IGNORE INTO forms VALUES (?, ?)');
const addTag = db.prepare('INSERT INTO tags VALUES (?, ?)');
for (const { id, kanji, kana, sense } of words) {
  const kept: JmdictWord = {
    kanji, kana,
    sense: sense.map(({ partOfSpeech, misc, appliesToKanji, appliesToKana, gloss, examples }) => ({
      partOfSpeech, misc, appliesToKanji, appliesToKana,
      gloss: gloss.map(({ text }) => ({ text })),
      examples: examples?.slice(0, 1).map(({ sentences }) => ({ sentences: sentences.filter((s) => s.lang === 'jpn') })),
    })),
  };
  addWord.run(Number(id), JSON.stringify(kept));
  for (const form of [...kanji, ...kana]) addForm.run(form.text, Number(id));
}
// "noun (common) (futsuumeishi)" -> "noun"
for (const [tag, label] of Object.entries(tags)) addTag.run(tag, label.replace(/ \(.*$/, ''));
db.exec('COMMIT');
db.close();
renameSync(part, output);
console.log(`${words.length} words in ${output}`);
