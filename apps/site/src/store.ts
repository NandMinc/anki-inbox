import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ImageType } from './image.ts';
import type { Picture } from './pictures.ts';
import type { AgentResult, Candidate, Capture, InboxItem, InboxStatus, Resolution } from '@anki-inbox/core';

export interface User { id: string; email: string }
/** `capture` keys can only add words; `agent` keys can also read and complete them. */
export type KeyScope = 'capture' | 'agent';
export interface DeviceKey { id: string; name: string; scope: KeyScope; createdAt: number; lastUsedAt: number | null }
export type ApproveResult = 'ok' | 'missing' | 'needs-choice' | 'not-in-dictionary' | 'not-looked-up';

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const token = () => randomBytes(32).toString('base64url');
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

type Row = Record<string, string | number | null>;

/** Every captures column, plus its pictures without their data. */
const CAPTURES = `SELECT *,
  (SELECT hash FROM images WHERE capture_id = captures.id) AS image,
  (SELECT auto FROM images WHERE capture_id = captures.id) AS image_auto,
  (SELECT auto_pictures FROM users WHERE id = captures.user_id) AS auto_pictures,
  (SELECT json_group_array(json_object('hash', hash, 'title', title)) FROM (SELECT hash, title FROM suggestions WHERE capture_id = captures.id ORDER BY place)) AS suggestions
  FROM captures`;
const pictureHash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex').slice(0, 16);

/** All data access. Every method that touches a user's data takes the user id. */
export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, subject TEXT NOT NULL UNIQUE, email TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS keys (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, hash TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL, scope TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER);
      CREATE TABLE IF NOT EXISTS captures (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
        text TEXT NOT NULL, sentence TEXT, source TEXT NOT NULL, status TEXT NOT NULL,
        lookup TEXT, choice TEXT, problem TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS images (
        capture_id TEXT PRIMARY KEY REFERENCES captures ON DELETE CASCADE, hash TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS suggestions (
        capture_id TEXT NOT NULL REFERENCES captures ON DELETE CASCADE, place INTEGER NOT NULL, hash TEXT NOT NULL,
        title TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (capture_id, hash));
      CREATE INDEX IF NOT EXISTS captures_by_user ON captures (user_id, status, updated_at);
    `);
    // Columns added since the first release
    this.addColumn('users', 'auto_pictures INTEGER NOT NULL DEFAULT 1');
    this.addColumn('images', 'auto INTEGER NOT NULL DEFAULT 0');
    this.addColumn('captures', 'looked INTEGER NOT NULL DEFAULT 0'); // the site's own dictionary has been asked
    this.addColumn('captures', 'pictures INTEGER NOT NULL DEFAULT 0'); // the picture search is over
    this.addColumn('captures', 'tries INTEGER NOT NULL DEFAULT 0');
  }

  private addColumn(table: string, column: string): void {
    const name = column.split(' ')[0];
    if (!this.all(`PRAGMA table_info(${table})`).some((c) => c.name === name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
  }

  // Users, sessions, keys

  /** `subject` is the provider's stable id; emails can change. */
  signIn(subject: string, email: string): { user: User; session: string } {
    this.run('INSERT INTO users (id, subject, email) VALUES (?, ?, ?) ON CONFLICT (subject) DO UPDATE SET email = excluded.email', randomUUID(), subject, email);
    const user = this.get('SELECT id, email FROM users WHERE subject = ?', subject) as unknown as User;
    const session = token();
    this.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    this.run('INSERT INTO sessions VALUES (?, ?, ?)', hash(session), user.id, Date.now() + SESSION_MS);
    return { user: { ...user }, session };
  }

  userBySession(session: string): User | null {
    const row = this.get('SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires_at > ?', hash(session), Date.now());
    return row ? { id: String(row.id), email: String(row.email) } : null;
  }

  autoPictures(userId: string): boolean {
    return this.get('SELECT auto_pictures FROM users WHERE id = ?', userId)?.auto_pictures === 1;
  }

  setAutoPictures(userId: string, on: boolean): void {
    this.run('UPDATE users SET auto_pictures = ? WHERE id = ?', Number(on), userId);
  }

  signOut(session: string): void {
    this.run('DELETE FROM sessions WHERE hash = ?', hash(session));
  }

  /** The secret is returned once and never stored. */
  createKey(userId: string, name: string, scope: KeyScope): string {
    const secret = `ai_${token()}`;
    this.run('INSERT INTO keys VALUES (?, ?, ?, ?, ?, ?, NULL)', randomUUID(), userId, hash(secret), name, scope, Date.now());
    return secret;
  }

  userByKey(secret: string): { user: User; scope: KeyScope } | null {
    const row = this.get('SELECT u.id, u.email, k.scope FROM keys k JOIN users u ON u.id = k.user_id WHERE k.hash = ?', hash(secret));
    if (!row) return null;
    this.run('UPDATE keys SET last_used_at = ? WHERE hash = ?', Date.now(), hash(secret));
    return { user: { id: String(row.id), email: String(row.email) }, scope: row.scope as KeyScope };
  }

  keys(userId: string): DeviceKey[] {
    return this.all('SELECT * FROM keys WHERE user_id = ? ORDER BY created_at', userId).map((r) => ({
      id: String(r.id), name: String(r.name), scope: r.scope as KeyScope, createdAt: Number(r.created_at), lastUsedAt: r.last_used_at as number | null,
    }));
  }

  deleteKey(userId: string, id: string): boolean {
    return this.run('DELETE FROM keys WHERE user_id = ? AND id = ?', userId, id) > 0;
  }

  // Captures

  /** Capturing a word that is already waiting returns the waiting one, so retries are harmless. */
  capture(userId: string, { text, sentence, source }: Capture): InboxItem {
    const waiting = this.get("SELECT id, sentence FROM captures WHERE user_id = ? AND text = ? AND status = 'incoming'", userId, text);
    if (waiting) {
      if (!waiting.sentence && sentence) this.edit(userId, String(waiting.id), { sentence });
      return this.item(userId, String(waiting.id))!;
    }
    const id = randomUUID();
    this.run("INSERT INTO captures (id, user_id, text, sentence, source, status, lookup, choice, problem, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'incoming', NULL, NULL, NULL, ?, ?)", id, userId, text, sentence || null, JSON.stringify(source), Date.now(), Date.now());
    return this.item(userId, id)!;
  }

  item(userId: string, id: string): InboxItem | null {
    const row = this.get(`${CAPTURES} WHERE user_id = ? AND id = ?`, userId, id);
    return row ? toItem(row) : null;
  }

  /** Lookups are only for reviewing, so the other lists leave them out: with previews they get big. */
  list(userId: string, status: InboxStatus): InboxItem[] {
    const items = this.all(`${CAPTURES} WHERE user_id = ? AND status = ? ORDER BY updated_at DESC, rowid DESC LIMIT 300`, userId, status).map(toItem);
    return status === 'incoming' ? items : items.map((item) => ({ ...item, lookup: null }));
  }

  /** For the PC. With a dictionary on the site, that's only the words it doesn't have. */
  needingLookup(userId: string, siteLooksFirst = false): InboxItem[] {
    return this.all(`${CAPTURES} WHERE user_id = ? AND status = 'incoming' AND lookup IS NULL ${siteLooksFirst ? 'AND looked = 1' : ''} ORDER BY created_at LIMIT 50`, userId).map(toItem);
  }

  edit(userId: string, id: string, { text, sentence }: { text?: string; sentence?: string }): boolean {
    const item = this.item(userId, id);
    if (item?.status !== 'incoming') return false;
    if (sentence !== undefined) this.run('UPDATE captures SET sentence = ? WHERE id = ?', sentence || null, id);
    if (text !== undefined && text !== item.text) {
      this.run('UPDATE captures SET text = ?, lookup = NULL, choice = NULL, problem = NULL, looked = 0, pictures = 0, tries = 0 WHERE id = ?', text, id);
      // Pictures found for the old word go; one the user added stays.
      this.run('DELETE FROM images WHERE capture_id = ? AND hash IN (SELECT hash FROM suggestions WHERE capture_id = ?)', id, id);
      this.run('DELETE FROM suggestions WHERE capture_id = ?', id);
    }
    return true;
  }

  approve(userId: string, id: string, choice?: Candidate): ApproveResult {
    const item = this.item(userId, id);
    if (item?.status !== 'incoming') return 'missing';
    if (!item.lookup) return 'not-looked-up';
    let picked: Candidate | undefined;
    if (item.lookup.kind === 'not-found') return 'not-in-dictionary';
    if (item.lookup.kind === 'clear') picked = item.lookup.candidate;
    if (item.lookup.kind === 'ambiguous') {
      picked = item.lookup.candidates.find((c) => c.term === choice?.term && c.reading === choice.reading);
      if (!picked) return 'needs-choice';
    }
    const saved = picked && { ...picked, preview: undefined };
    this.run("UPDATE captures SET status = 'approved', choice = ?, problem = NULL, updated_at = ? WHERE id = ?", saved ? JSON.stringify(saved) : null, Date.now(), id);
    return 'ok';
  }

  /** Approves everything with one plausible reading and no problem to look at. */
  approveClear(userId: string): number {
    const clear = this.list(userId, 'incoming').filter((i) => i.lookup?.kind === 'clear' && !i.problem);
    return clear.filter((i) => this.approve(userId, i.id) === 'ok').length;
  }

  unapprove(userId: string, id: string): boolean {
    return this.run("UPDATE captures SET status = 'incoming', choice = NULL, updated_at = ? WHERE user_id = ? AND id = ? AND status = 'approved'", Date.now(), userId, id) > 0;
  }

  delete(userId: string, id: string): boolean {
    return this.run('DELETE FROM captures WHERE user_id = ? AND id = ?', userId, id) > 0;
  }

  // Pictures

  setImage(userId: string, id: string, type: ImageType, data: Uint8Array): boolean {
    if (this.item(userId, id)?.status !== 'incoming') return false;
    this.run('INSERT OR REPLACE INTO images (capture_id, hash, type, data) VALUES (?, ?, ?, ?)', id, pictureHash(data), type, data);
    return true;
  }

  /** Puts one of the suggested pictures on the card. */
  chooseSuggestion(userId: string, id: string, hash: string): boolean {
    if (this.item(userId, id)?.status !== 'incoming') return false;
    return this.run('INSERT OR REPLACE INTO images (capture_id, hash, type, data) SELECT capture_id, hash, type, data FROM suggestions WHERE capture_id = ? AND hash = ?', id, hash) > 0;
  }

  suggestion(userId: string, id: string, hash: string): { type: ImageType; data: Buffer<ArrayBuffer> } | null {
    const row = this.db.prepare('SELECT s.type, s.data FROM suggestions s JOIN captures c ON c.id = s.capture_id WHERE c.user_id = ? AND c.id = ? AND s.hash = ?').get(userId, id, hash);
    return row ? { type: row.type as ImageType, data: Buffer.from(row.data as Uint8Array) } : null;
  }

  image(userId: string, id: string): { hash: string; type: ImageType; data: Buffer<ArrayBuffer> } | null {
    const row = this.db.prepare('SELECT i.hash, i.type, i.data FROM images i JOIN captures c ON c.id = i.capture_id WHERE c.user_id = ? AND c.id = ?').get(userId, id);
    return row ? { hash: String(row.hash), type: row.type as ImageType, data: Buffer.from(row.data as Uint8Array) } : null;
  }

  deleteImage(userId: string, id: string): boolean {
    if (this.item(userId, id)?.status !== 'incoming') return false;
    this.run('UPDATE captures SET pictures = 1 WHERE id = ?', id); // they don't want one, so don't go and find another
    return this.run('DELETE FROM images WHERE capture_id = ?', id) > 0;
  }

  // The site's own backlog: the only methods that look across users. Each result says whose it is.

  nextUnlooked(): { userId: string; id: string; text: string } | null {
    const row = this.get("SELECT user_id, id, text FROM captures WHERE status = 'incoming' AND lookup IS NULL AND looked = 0 ORDER BY created_at LIMIT 1");
    return row ? { userId: String(row.user_id), id: String(row.id), text: String(row.text) } : null;
  }

  /** Oldest first, but a word whose search failed goes behind the others. */
  nextWithoutPictures(): { userId: string; id: string; text: string; lookup: Resolution } | null {
    const row = this.get(`SELECT c.user_id, c.id, c.text, c.lookup FROM captures c JOIN users u ON u.id = c.user_id
      WHERE c.status = 'incoming' AND c.lookup IS NOT NULL AND c.pictures = 0 AND u.auto_pictures = 1
        AND NOT EXISTS (SELECT 1 FROM images WHERE capture_id = c.id)
      ORDER BY c.tries, c.created_at LIMIT 1`);
    return row ? { userId: String(row.user_id), id: String(row.id), text: String(row.text), lookup: JSON.parse(String(row.lookup)) as Resolution } : null;
  }

  /** `lookup` is null if the dictionary doesn't have the word: then it's the PC's turn. */
  saveDictionaryLookup(userId: string, id: string, text: string, lookup: Resolution | null): void {
    this.run("UPDATE captures SET lookup = ?, looked = 1 WHERE user_id = ? AND id = ? AND text = ? AND status = 'incoming' AND lookup IS NULL", lookup && JSON.stringify(lookup), userId, id, text);
  }

  /** Ignored if the word was edited or sent on meanwhile. Never replaces a picture that's already there. */
  savePictures(userId: string, id: string, text: string, pictures: Picture[], useFirst: boolean): void {
    if (this.run("UPDATE captures SET pictures = 1 WHERE user_id = ? AND id = ? AND text = ? AND status = 'incoming' AND pictures = 0", userId, id, text) === 0) return;
    pictures.forEach(({ title, type, data }, place) => {
      this.run('INSERT OR IGNORE INTO suggestions VALUES (?, ?, ?, ?, ?, ?)', id, place, pictureHash(data), title, type, data);
    });
    const [first] = pictures;
    if (first && useFirst) this.run('INSERT OR IGNORE INTO images (capture_id, hash, type, data, auto) VALUES (?, ?, ?, ?, 1)', id, pictureHash(first.data), first.type, first.data);
  }

  pictureSearchFailed(userId: string, id: string, most: number): void {
    this.run('UPDATE captures SET tries = tries + 1, pictures = (tries + 1 >= ?) WHERE user_id = ? AND id = ?', most, userId, id);
  }

  /** Ignored if the word was edited while the agent was looking it up. */
  saveLookup(userId: string, id: string, text: string, lookup: Resolution): boolean {
    return this.run("UPDATE captures SET lookup = ? WHERE user_id = ? AND id = ? AND text = ? AND status = 'incoming'", JSON.stringify(lookup), userId, id, text) > 0;
  }

  saveResult(userId: string, id: string, result: AgentResult): boolean {
    if (result.kind === 'returned') {
      return this.run(
        "UPDATE captures SET status = 'incoming', choice = NULL, problem = ?, lookup = COALESCE(?, lookup), updated_at = ? WHERE user_id = ? AND id = ? AND status = 'approved'",
        result.problem, result.lookup ? JSON.stringify(result.lookup) : null, Date.now(), userId, id) > 0;
    }
    // Not limited to approved items: once the card is in Anki, that's the truth.
    const problem = result.kind === 'duplicate' ? 'Already in Anki' : null;
    const saved = this.run("UPDATE captures SET status = 'added', problem = ?, updated_at = ? WHERE user_id = ? AND id = ?", problem, Date.now(), userId, id) > 0;
    if (saved) this.run('DELETE FROM suggestions WHERE capture_id = ?', id);
    // The picture is in Anki now, so the server needn't keep it. A duplicate's picture went nowhere.
    if (saved && result.kind === 'added') this.run('DELETE FROM images WHERE capture_id = ?', id);
    return saved;
  }

  close(): void {
    this.db.close();
  }

  private run(sql: string, ...values: (string | number | null | Uint8Array)[]): number {
    return Number(this.db.prepare(sql).run(...values).changes);
  }
  private get(sql: string, ...values: (string | number | null)[]): Row | undefined {
    return this.db.prepare(sql).get(...values) as Row | undefined;
  }
  private all(sql: string, ...values: (string | number | null)[]): Row[] {
    return this.db.prepare(sql).all(...values) as Row[];
  }
}

function toItem(row: Row): InboxItem {
  const incoming = row.status === 'incoming';
  const json = (value: string | number | null | undefined) => (value ? JSON.parse(String(value)) : null);
  return {
    id: String(row.id), text: String(row.text), sentence: row.sentence ? String(row.sentence) : undefined,
    source: json(row.source), status: row.status as InboxStatus, lookup: json(row.lookup), choice: json(row.choice),
    problem: row.problem ? String(row.problem) : null, image: row.image ? String(row.image) : null, imageAuto: row.image_auto === 1,
    suggestions: incoming ? json(row.suggestions) : [],
    waiting: !incoming ? null : !row.lookup ? (row.looked ? 'pc-lookup' : 'lookup') : !row.pictures && !row.image && row.auto_pictures ? 'pictures' : null,
    createdAt: Number(row.created_at),
  };
}
