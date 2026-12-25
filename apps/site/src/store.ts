import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ImageType } from './image.ts';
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

/** Every captures column, plus the attached picture's hash and whether the site's dictionary lacks the word. */
const CAPTURES = `SELECT *, (SELECT hash FROM images WHERE capture_id = captures.id) AS image,
  EXISTS (SELECT 1 FROM left_to_pc WHERE capture_id = captures.id) AS left_to_pc FROM captures`;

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
      CREATE TABLE IF NOT EXISTS left_to_pc (capture_id TEXT PRIMARY KEY REFERENCES captures ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS captures_by_user ON captures (user_id, status, updated_at);
    `);
  }

  // Users, sessions, keys

  /** `subject` is the provider's stable id; emails can change. */
  signIn(subject: string, email: string): { user: User; session: string } {
    this.run('INSERT INTO users VALUES (?, ?, ?) ON CONFLICT (subject) DO UPDATE SET email = excluded.email', randomUUID(), subject, email);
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
    this.run("INSERT INTO captures VALUES (?, ?, ?, ?, ?, 'incoming', NULL, NULL, NULL, ?, ?)", id, userId, text, sentence || null, JSON.stringify(source), Date.now(), Date.now());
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

  /** For the PC. If the site looks first, that's only the words it doesn't have. */
  needingLookup(userId: string, siteLooksFirst = false): InboxItem[] {
    return this.all(`${CAPTURES} WHERE user_id = ? AND status = 'incoming' AND lookup IS NULL ${siteLooksFirst ? 'AND left_to_pc' : ''} ORDER BY created_at LIMIT 50`, userId).map(toItem);
  }

  /** The oldest word the site hasn't tried yet. The one method that looks across users, so it says whose it is. */
  nextUnlooked(): { userId: string; id: string; text: string } | null {
    const row = this.get("SELECT user_id, id, text FROM captures WHERE status = 'incoming' AND lookup IS NULL AND id NOT IN (SELECT capture_id FROM left_to_pc) ORDER BY created_at LIMIT 1");
    return row ? { userId: String(row.user_id), id: String(row.id), text: String(row.text) } : null;
  }

  leaveToPc(userId: string, id: string): void {
    this.run('INSERT OR IGNORE INTO left_to_pc SELECT id FROM captures WHERE user_id = ? AND id = ?', userId, id);
  }

  edit(userId: string, id: string, { text, sentence }: { text?: string; sentence?: string }): boolean {
    const item = this.item(userId, id);
    if (item?.status !== 'incoming') return false;
    if (sentence !== undefined) this.run('UPDATE captures SET sentence = ? WHERE id = ?', sentence || null, id);
    if (text !== undefined && text !== item.text) {
      this.run('UPDATE captures SET text = ?, lookup = NULL, choice = NULL, problem = NULL WHERE id = ?', text, id);
      this.run('DELETE FROM left_to_pc WHERE capture_id = ?', id);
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
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 16);
    this.run('INSERT OR REPLACE INTO images VALUES (?, ?, ?, ?)', id, hash, type, data);
    return true;
  }

  image(userId: string, id: string): { hash: string; type: ImageType; data: Buffer<ArrayBuffer> } | null {
    const row = this.db.prepare('SELECT i.hash, i.type, i.data FROM images i JOIN captures c ON c.id = i.capture_id WHERE c.user_id = ? AND c.id = ?').get(userId, id);
    return row ? { hash: String(row.hash), type: row.type as ImageType, data: Buffer.from(row.data as Uint8Array) } : null;
  }

  deleteImage(userId: string, id: string): boolean {
    return this.item(userId, id)?.status === 'incoming' && this.run('DELETE FROM images WHERE capture_id = ?', id) > 0;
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
  const json = (value: string | number | null | undefined) => (value ? JSON.parse(String(value)) : null);
  return {
    id: String(row.id), text: String(row.text), sentence: row.sentence ? String(row.sentence) : undefined,
    source: json(row.source), status: row.status as InboxStatus, lookup: json(row.lookup), choice: json(row.choice), leftToPc: row.left_to_pc === 1,
    problem: row.problem ? String(row.problem) : null, image: row.image ? String(row.image) : null, createdAt: Number(row.created_at),
  };
}
