import { resolve, join, extname, normalize } from "node:path";
import type { Store } from "./store";
import { RateLimiter } from "./rate-limit";
import { isBot, validateContact, validateWaitlist } from "./validate";

export type AppOptions = {
  store: Store;
  distDir?: string;
  /** Trust X-Forwarded-For (only when running behind your own reverse proxy). */
  trustProxy?: boolean;
  limits?: { waitlist?: [number, number]; contact?: [number, number] };
};

const MAX_BODY = 16 * 1024;

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".svg", ".txt", ".xml", ".json"]);
const PAGES: Record<string, string> = {
  "/": "index.html",
  "/research": "research.html",
  "/about": "about.html",
  "/contact": "contact.html",
  "/thanks": "thanks.html",
};

function json(data: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}

async function readBody(req: Request): Promise<{ body: Record<string, unknown>; isJson: boolean } | null> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) return null;
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? { body: parsed, isJson: true } : null;
    } catch {
      return null;
    }
  }
  if (type.includes("application/x-www-form-urlencoded")) {
    return { body: Object.fromEntries(new URLSearchParams(text)), isJson: false };
  }
  return null;
}

export function createApp(opts: AppOptions) {
  const dist = resolve(opts.distDir ?? "dist");
  const wl = new RateLimiter(...(opts.limits?.waitlist ?? [5, 60_000]));
  const ct = new RateLimiter(...(opts.limits?.contact ?? [3, 60_000]));
  const gzCache = new Map<string, Uint8Array>();

  function clientIp(req: Request, server?: { requestIP(r: Request): { address: string } | null }) {
    if (opts.trustProxy) {
      const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      if (fwd) return fwd;
    }
    return server?.requestIP(req)?.address ?? "unknown";
  }

  async function serveFile(req: Request, rel: string, status = 200): Promise<Response | null> {
    const full = normalize(join(dist, rel));
    if (!full.startsWith(dist + "/") && full !== dist) return null;
    const file = Bun.file(full);
    if (!(await file.exists())) return null;
    const ext = extname(full);
    const headers: Record<string, string> = {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Cache-Control": rel.startsWith("assets/")
        ? "public, max-age=31536000, immutable"
        : ext === ".html"
          ? "no-cache"
          : "public, max-age=86400",
      Vary: "Accept-Encoding",
    };
    if (COMPRESSIBLE.has(ext) && /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) {
      const key = `${full}:${file.lastModified}`;
      let gz = gzCache.get(key);
      if (!gz) {
        gz = Bun.gzipSync(new Uint8Array(await file.arrayBuffer()), { level: 9 });
        gzCache.set(key, gz);
      }
      return new Response(req.method === "HEAD" ? null : (gz as unknown as BodyInit), { status, headers: { ...headers, "Content-Encoding": "gzip" } });
    }
    return new Response(req.method === "HEAD" ? null : file, { status, headers });
  }

  async function handleApi(req: Request, url: URL, server?: Parameters<typeof clientIp>[1]): Promise<Response> {
    if (url.pathname === "/api/health" && req.method === "GET") return json({ ok: true });

    const kind = url.pathname === "/api/waitlist" ? "waitlist" : url.pathname === "/api/contact" ? "contact" : null;
    if (!kind) return json({ ok: false, error: "not_found" }, 404);
    if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, { Allow: "POST" });

    // Basic CSRF guard: browsers send Origin on cross-site POSTs.
    const origin = req.headers.get("origin");
    if (origin && new URL(origin).host !== url.host) return json({ ok: false, error: "forbidden" }, 403);

    const ip = clientIp(req, server);
    const wait = (kind === "waitlist" ? wl : ct).check(ip);
    if (wait) return json({ ok: false, error: "rate_limited", message: "Too many attempts." }, 429, { "Retry-After": String(wait) });

    const parsed = await readBody(req);
    if (!parsed) return json({ ok: false, error: "bad_request", message: "Invalid request." }, 400);
    const { body, isJson } = parsed;
    const done = (status: string) =>
      isJson ? json({ ok: true, status }) : Response.redirect(new URL("/thanks", url).toString(), 303);

    // Honeypot: pretend everything went fine, store nothing.
    if (isBot(body)) return done(kind === "waitlist" ? "joined" : "received");

    if (kind === "waitlist") {
      const v = validateWaitlist(body);
      if (!v.ok) return json({ ok: false, error: "invalid", field: v.field, message: v.message }, 400);
      const status = await opts.store.addToWaitlist({
        ...v.value,
        ip,
        userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? undefined,
      });
      return done(status);
    }
    const v = validateContact(body);
    if (!v.ok) return json({ ok: false, error: "invalid", field: v.field, message: v.message }, 400);
    await opts.store.addContactMessage({ ...v.value, ip });
    return done("received");
  }

  return async function fetch(req: Request, server?: Parameters<typeof clientIp>[1]): Promise<Response> {
    const url = new URL(req.url);
    let res: Response;
    try {
      if (url.pathname.startsWith("/api/")) {
        res = await handleApi(req, url, server);
      } else if (req.method !== "GET" && req.method !== "HEAD") {
        res = new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      } else {
        let path = decodeURIComponent(url.pathname);
        if (path.length > 1 && path.endsWith("/")) {
          res = Response.redirect(new URL(path.slice(0, -1) + url.search, url).toString(), 301);
        } else if (path.endsWith(".html")) {
          // canonical clean URLs
          const clean = path === "/index.html" ? "/" : path.slice(0, -5);
          res = PAGES[clean] ? Response.redirect(new URL(clean + url.search, url).toString(), 301) : (await serveFile(req, "404.html", 404))!;
        } else {
          path = PAGES[path] ?? path.slice(1);
          const hidden = path.split("/").some((seg) => seg.startsWith("."));
          res = (!hidden && (await serveFile(req, path))) || (await serveFile(req, "404.html", 404)) || new Response("Not found", { status: 404 });
        }
      }
    } catch (err) {
      console.error(err);
      res = json({ ok: false, error: "server_error", message: "Something went wrong." }, 500);
    }
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
    return res;
  };
}
