import { describe, expect, test, beforeEach } from "bun:test";
import { createApp } from "../server/app";
import { SqliteStore } from "../server/store";
import { normalizeEmail } from "../server/validate";

const BASE = "http://localhost:8787";
let store: SqliteStore;
let app: ReturnType<typeof createApp>;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return app(
    new Request(BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  store = new SqliteStore(":memory:");
  app = createApp({ store, limits: { waitlist: [5, 60_000], contact: [3, 60_000] } });
});

describe("email validation", () => {
  test("accepts and normalizes valid addresses", () => {
    expect(normalizeEmail("  Ada@Example.COM ")).toBe("ada@example.com");
    expect(normalizeEmail("first.last+tag@sub.domain.ch")).toBe("first.last+tag@sub.domain.ch");
  });
  test("rejects invalid addresses", () => {
    for (const bad of ["", "nope", "a@b", "a@b.c", "a b@c.com", "@c.com", "a@-c.com", 42, null, `${"x".repeat(250)}@a.com`])
      expect(normalizeEmail(bad)).toBeNull();
  });
});

describe("POST /api/waitlist", () => {
  test("valid email joins", async () => {
    const res = await post("/api/waitlist", { email: "ada@example.com", source: "home" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "joined" });
    expect(await store.waitlistCount()).toBe(1);
  });

  test("invalid email is rejected with a field error", async () => {
    const res = await post("/api/waitlist", { email: "not-an-email" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.field).toBe("email");
    expect(await store.waitlistCount()).toBe(0);
  });

  test("duplicate (case-insensitive) is reported, not stored twice", async () => {
    await post("/api/waitlist", { email: "ada@example.com" });
    const res = await post("/api/waitlist", { email: "ADA@example.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "already" });
    expect(await store.waitlistCount()).toBe(1);
  });

  test("honeypot looks successful but stores nothing", async () => {
    const res = await post("/api/waitlist", { email: "bot@example.com", company: "Spam Inc" });
    expect(res.status).toBe(200);
    expect(await store.waitlistCount()).toBe(0);
  });

  test("malformed JSON and wrong content type are rejected", async () => {
    expect((await post("/api/waitlist", "{oops")).status).toBe(400);
    expect((await post("/api/waitlist", "email=a@b.com", { "Content-Type": "text/plain" })).status).toBe(400);
  });

  test("oversized body is rejected", async () => {
    expect((await post("/api/waitlist", { email: "a@example.com", pad: "x".repeat(20_000) })).status).toBe(400);
  });

  test("cross-origin POST is refused", async () => {
    const res = await post("/api/waitlist", { email: "a@example.com" }, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  test("form-encoded (no-JS) submission redirects to /thanks", async () => {
    const res = await post("/api/waitlist", "email=nojs%40example.com", { "Content-Type": "application/x-www-form-urlencoded" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${BASE}/thanks`);
    expect(await store.waitlistCount()).toBe(1);
  });

  test("rate limit kicks in after 5 attempts per minute", async () => {
    for (let i = 0; i < 5; i++) expect((await post("/api/waitlist", { email: `u${i}@example.com` })).status).toBe(200);
    const res = await post("/api/waitlist", { email: "u6@example.com" });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });

  test("GET is not allowed", async () => {
    expect((await app(new Request(`${BASE}/api/waitlist`))).status).toBe(405);
  });
});

describe("POST /api/contact", () => {
  test("valid message is stored", async () => {
    const res = await post("/api/contact", { email: "ada@example.com", topic: "research", message: "Hello, interested in collaborating." });
    expect(await res.json()).toEqual({ ok: true, status: "received" });
  });
  test("short message is rejected", async () => {
    const res = await post("/api/contact", { email: "ada@example.com", message: "hi" });
    expect(res.status).toBe(400);
    expect((await res.json()).field).toBe("message");
  });
});

describe("security headers", () => {
  test("API responses carry CSP and nosniff", async () => {
    const res = await app(new Request(`${BASE}/api/health`));
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
