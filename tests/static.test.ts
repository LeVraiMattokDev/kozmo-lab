import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { createApp } from "../server/app";
import { SqliteStore } from "../server/store";

const hasDist = existsSync("dist/index.html");
const app = createApp({ store: new SqliteStore(":memory:") });
const get = (path: string, headers: Record<string, string> = {}) => app(new Request(`http://localhost${path}`, { headers }));

describe.skipIf(!hasDist)("static site (requires `bun run build`)", () => {
  test("clean URLs serve every page", async () => {
    for (const p of ["/", "/research", "/about", "/contact", "/thanks"]) {
      const res = await get(p);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
    }
  });
  test(".html URLs redirect to clean URLs", async () => {
    const res = await get("/research.html");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("http://localhost/research");
  });
  test("unknown paths, dotfiles and traversal attempts get the 404 page", async () => {
    for (const p of ["/nope", "/.git/config", "/../package.json", "/%2e%2e/server/app.ts", "/server/app.ts"]) {
      const res = await get(p);
      expect(res.status).toBe(404);
    }
  });
  test("gzip is applied to text assets", async () => {
    const res = await get("/", { "Accept-Encoding": "gzip, br" });
    expect(res.headers.get("content-encoding")).toBe("gzip");
  });
});
