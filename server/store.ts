/**
 * Storage for waitlist signups and contact messages.
 *
 * The app only talks to the `Store` interface, so swapping SQLite for a real provider
 * (Loops, Resend Audiences, Mailchimp, a hosted Postgres...) means writing one class
 * that implements it and returning it from `createStore()`. See README, "Waitlist backend".
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type WaitlistEntry = { email: string; source?: string; ip?: string; userAgent?: string };
export type ContactEntry = { name?: string; email: string; topic: string; message: string; ip?: string };
export type JoinResult = "joined" | "already";

export interface Store {
  addToWaitlist(entry: WaitlistEntry): Promise<JoinResult>;
  addContactMessage(entry: ContactEntry): Promise<void>;
  waitlistCount(): Promise<number>;
  listWaitlist(): Promise<{ email: string; source: string | null; created_at: string }[]>;
  close(): void;
}

export class SqliteStore implements Store {
  private db: Database;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS waitlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        source TEXT,
        ip TEXT,
        user_agent TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE TABLE IF NOT EXISTS contact_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        email TEXT NOT NULL,
        topic TEXT NOT NULL,
        message TEXT NOT NULL,
        ip TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `);
  }

  async addToWaitlist(e: WaitlistEntry): Promise<JoinResult> {
    const res = this.db
      .query("INSERT OR IGNORE INTO waitlist (email, source, ip, user_agent) VALUES ($email, $source, $ip, $ua)")
      .run({ email: e.email, source: e.source ?? null, ip: e.ip ?? null, ua: e.userAgent ?? null });
    return res.changes === 1 ? "joined" : "already";
  }

  async addContactMessage(e: ContactEntry): Promise<void> {
    this.db
      .query("INSERT INTO contact_messages (name, email, topic, message, ip) VALUES ($name, $email, $topic, $message, $ip)")
      .run({ name: e.name ?? null, email: e.email, topic: e.topic, message: e.message, ip: e.ip ?? null });
  }

  async waitlistCount(): Promise<number> {
    return (this.db.query("SELECT COUNT(*) AS n FROM waitlist").get() as { n: number }).n;
  }

  async listWaitlist() {
    return this.db.query("SELECT email, source, created_at FROM waitlist ORDER BY id").all() as {
      email: string; source: string | null; created_at: string;
    }[];
  }

  close() {
    this.db.close();
  }
}

export function createStore(): Store {
  const path = process.env.DB_PATH ?? `${process.env.DATA_DIR ?? "./data"}/kozmo.sqlite`;
  return new SqliteStore(path);
}
