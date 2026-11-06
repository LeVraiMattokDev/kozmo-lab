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

/**
 * What we keep is deliberately minimal: no IP address, no user agent, no other request metadata.
 * The rate limiter in `rate-limit.ts` sees the client IP in memory only; it is never written here.
 */
export type WaitlistEntry = { email: string; source?: string };
export type ContactEntry = { name?: string; email: string; topic: string; message: string };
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
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE TABLE IF NOT EXISTS contact_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        email TEXT NOT NULL,
        topic TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `);
    this.migrate();
  }

  /**
   * Schema v1: drop the `ip` and `user_agent` columns that earlier versions stored.
   * Values are nulled first and the file is vacuumed afterwards (with secure_delete on),
   * so the old data does not linger in free pages or the WAL.
   * Safe to run on every start: it only acts when one of the columns still exists.
   */
  private migrate() {
    const legacy: [table: string, column: string][] = [
      ["waitlist", "ip"],
      ["waitlist", "user_agent"],
      ["contact_messages", "ip"],
    ];
    const present = legacy.filter(([table, column]) =>
      (this.db.query(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).some((c) => c.name === column),
    );
    if (present.length > 0) {
      this.db.exec("PRAGMA secure_delete = ON;");
      this.db.transaction(() => {
        for (const [table, column] of present) {
          this.db.exec(`UPDATE ${table} SET ${column} = NULL;`);
          this.db.exec(`ALTER TABLE ${table} DROP COLUMN ${column};`);
        }
      })();
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      this.db.exec("VACUUM;");
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    }
    this.db.exec("PRAGMA user_version = 1;");
  }

  /** Column names of a table, for tests and audits. */
  columns(table: "waitlist" | "contact_messages"): string[] {
    return (this.db.query(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name);
  }

  async addToWaitlist(e: WaitlistEntry): Promise<JoinResult> {
    const res = this.db
      .query("INSERT OR IGNORE INTO waitlist (email, source) VALUES ($email, $source)")
      .run({ email: e.email, source: e.source ?? null });
    return res.changes === 1 ? "joined" : "already";
  }

  async addContactMessage(e: ContactEntry): Promise<void> {
    this.db
      .query("INSERT INTO contact_messages (name, email, topic, message) VALUES ($name, $email, $topic, $message)")
      .run({ name: e.name ?? null, email: e.email, topic: e.topic, message: e.message });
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
