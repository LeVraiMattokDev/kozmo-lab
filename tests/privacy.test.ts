import { describe, expect, test, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app";
import { SqliteStore } from "../server/store";
import { RateLimiter } from "../server/rate-limit";

const dirs: string[] = [];
function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "kozmo-privacy-"));
  dirs.push(dir);
  return join(dir, "kozmo.sqlite");
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const IP = "203.0.113.77";
const UA = "PrivacyTestAgent/9.9";

async function submitBoth(store: SqliteStore) {
  const app = createApp({ store, trustProxy: true });
  const headers = { "Content-Type": "application/json", "X-Forwarded-For": IP, "User-Agent": UA };
  const wl = await app(new Request("http://localhost/api/waitlist", { method: "POST", headers, body: JSON.stringify({ email: "ada@example.com", source: "home" }) }));
  const ct = await app(new Request("http://localhost/api/contact", { method: "POST", headers, body: JSON.stringify({ email: "ada@example.com", topic: "general", message: "Hello there, a real message." }) }));
  expect(wl.status).toBe(200);
  expect(ct.status).toBe(200);
}

describe("no IP or user agent is stored", () => {
  test("fresh schema has no ip or user_agent columns", () => {
    const store = new SqliteStore(":memory:");
    expect(store.columns("waitlist")).toEqual(["id", "email", "source", "created_at"]);
    expect(store.columns("contact_messages")).toEqual(["id", "name", "email", "topic", "message", "created_at"]);
    store.close();
  });

  test("submissions never write the IP or user agent to disk", async () => {
    const path = tempDb();
    const store = new SqliteStore(path);
    await submitBoth(store);
    store.close();
    const db = new Database(path, { readonly: true });
    const rows = [...db.query("SELECT * FROM waitlist").all(), ...db.query("SELECT * FROM contact_messages").all()];
    db.close();
    expect(rows.length).toBe(2);
    for (const row of rows) expect(Object.keys(row as object)).not.toContain("ip");
    for (const f of [path, `${path}-wal`]) {
      if (!existsSync(f)) continue;
      const bytes = readFileSync(f).toString("latin1");
      expect(bytes).not.toContain(IP);
      expect(bytes).not.toContain(UA);
    }
  });

  test("migration drops legacy columns and their data from an existing database", () => {
    const path = tempDb();
    const legacy = new Database(path, { create: true });
    legacy.exec("PRAGMA journal_mode = WAL;");
    legacy.exec(`
      CREATE TABLE waitlist (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, source TEXT, ip TEXT, user_agent TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
      CREATE TABLE contact_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT NOT NULL, topic TEXT NOT NULL, message TEXT NOT NULL, ip TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
    `);
    legacy.query("INSERT INTO waitlist (email, source, ip, user_agent, created_at) VALUES (?, 'home', ?, ?, '2026-01-01T00:00:00.000Z')").run("old@example.com", IP, UA);
    legacy.query("INSERT INTO contact_messages (email, topic, message, ip) VALUES (?, 'general', 'Kept message', ?)").run("old@example.com", IP);
    legacy.close();

    const store = new SqliteStore(path);
    expect(store.columns("waitlist")).toEqual(["id", "email", "source", "created_at"]);
    expect(store.columns("contact_messages")).toEqual(["id", "name", "email", "topic", "message", "created_at"]);
    store.close();
    // Re-opening is a no-op.
    new SqliteStore(path).close();

    const db = new Database(path, { readonly: true });
    expect(db.query("SELECT email, source, created_at FROM waitlist").all()).toEqual([
      { email: "old@example.com", source: "home", created_at: "2026-01-01T00:00:00.000Z" },
    ]);
    expect((db.query("SELECT message FROM contact_messages").get() as { message: string }).message).toBe("Kept message");
    expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(1);
    db.close();
    for (const f of [path, `${path}-wal`]) {
      if (!existsSync(f)) continue;
      const bytes = readFileSync(f).toString("latin1");
      expect(bytes).not.toContain(IP);
      expect(bytes).not.toContain(UA);
    }
  });

  test("CSV export has only email, source and date", async () => {
    const path = tempDb();
    const store = new SqliteStore(path);
    await submitBoth(store);
    store.close();
    const out = Bun.spawnSync(["bun", "scripts/waitlist-export.ts"], { env: { ...process.env, DB_PATH: path } });
    const csv = out.stdout.toString();
    expect(csv.split("\n")[0]).toBe("email,source,created_at");
    expect(csv).toContain('"ada@example.com","home"');
    expect(csv).not.toContain(IP);
    expect(csv).not.toContain(UA);
  });
});

describe("rate limiter keeps IPs in memory only, briefly", () => {
  test("expired keys are forgotten on the next request after the window", () => {
    const rl = new RateLimiter(2, 1000);
    rl.check("198.51.100.1", 0);
    rl.check("198.51.100.2", 10);
    expect(rl.size).toBe(2);
    rl.check("198.51.100.3", 2000);
    expect(rl.size).toBe(1);
  });
});
