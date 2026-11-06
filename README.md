# Kozmo Lab

Website for **Kozmo**, an independent AI lab that designs and trains its own models. The first model is presented publicly as **Projet @**.

Four pages (Home, Research, About, Contact) with an animated cosmos scene rendered in WebGL, a waitlist for Projet @, and a contact form. Both forms post to a small Bun backend.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Pages | Static HTML, built by **Vite 6** as a multi-page app | Content is mostly static. Plain HTML means a fast first paint, no hydration, and good SEO. Shared header and footer are injected at build time by a small Vite plugin (`vite.config.ts`). |
| Scripts | **TypeScript**, no framework | About 8 KB of JS (gzip) for the whole UI. A framework would add weight without adding anything a four-page site needs. |
| 3D scene | A custom **WebGL1** renderer (`src/cosmos/`), no Three.js | The scene is a single particle system plus a nebula shader. Writing it directly costs about 10 KB, compared with about 150 KB for Three.js. |
| Server | **Bun** (`Bun.serve`, `bun:sqlite`, `bun test`) | One runtime for dev, the server, storage and tests. **Zero runtime npm dependencies.** |
| Fonts | **Archivo** (variable width and weight, subset to 30 KB) and **IBM Plex Mono**, both self-hosted under the SIL OFL | No third-party requests, so the CSP can stay strict. Archivo is preloaded; metric-matched fallbacks keep layout shift at zero. |
| Motion | CSS, `IntersectionObserver` and the native View Transitions API, **no animation library** | Every effect here is cheap natively; a library would only add weight. |

## Getting started

Requirements: [Bun](https://bun.sh) 1.1 or newer.

```bash
bun install
bun run dev        # Vite on http://localhost:5173 plus the API on :8787 (proxied under /api)
```

| Script | What it does |
| --- | --- |
| `bun run dev` | Starts the Vite dev server and the API server (in watch mode) together |
| `bun run build` | Builds the site into `dist/`, then runs the name check (see below) |
| `bun run start` | Serves `dist/` and the API from one Bun process (production mode) |
| `bun run preview` | Runs `build` and then `start` |
| `bun run typecheck` | Runs `tsc --noEmit` |
| `bun test` | Runs the API, static-server and name-check tests (static tests need a build first) |
| `bun run check` | Runs typecheck, build and tests |
| `bun run waitlist:export` | Prints the waitlist as CSV on stdout |

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` (or `API_PORT`) | `8787` | Port the server listens on |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` in a container. |
| `DATA_DIR` | `./data` | Folder holding the SQLite database |
| `DB_PATH` | `$DATA_DIR/kozmo.sqlite` | Full path to the database file. Overrides `DATA_DIR`. |
| `TRUST_PROXY` | unset | Set it to `1` behind a reverse proxy, so the client IP is read from `X-Forwarded-For` for rate limiting |

## Production server

`server/index.ts` serves the built site and the API from one process:

- Clean URLs (`/research` serves `research.html`), and `*.html` URLs get a 301 redirect to the clean URL.
- A custom 404 page, protection against path traversal, and dotfiles are never served.
- Hashed assets are cached as `immutable`, while HTML is served as `no-cache`.
- Responses are gzipped, with an in-memory cache.
- Security headers: a strict CSP (`'self'` only, no inline scripts or styles), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` and `Cross-Origin-Opener-Policy`.

## Waitlist backend

`POST /api/waitlist` accepts JSON (`{ "email": "...", "source": "home" }`) or a classic form post.

| Concern | Behaviour |
| --- | --- |
| Validation | The email is trimmed, lowercased, checked against a pragmatic pattern, and capped at 254 characters. An invalid email returns `400 { ok: false, field: "email", message }`. |
| Duplicates | The `email` column is `UNIQUE`. A repeat signup returns `200 { ok: true, status: "already" }`, so the form can say "You're already on the list" without leaking anything beyond that. |
| Rate limiting | Fixed window, in memory, per IP: waitlist 5 requests/min, contact 3 requests/min. Going over returns `429` with `Retry-After`. The IP is only a key in process memory (see [Data we store](#data-we-store)). |
| Honeypot | A hidden `company` field. If it is filled, the server answers with a fake success and stores nothing. |
| Abuse guards | The body is capped at 16 KB, malformed JSON returns `400`, a cross-origin `Origin` returns `403`, and only `POST` is accepted (`405` otherwise). |
| No-JS fallback | Without JavaScript the form posts normally, and a success redirects (`303`) to `/thanks`. |
| Storage | SQLite (`bun:sqlite`, WAL mode) in `data/kozmo.sqlite`. Table `waitlist(email, source, created_at)`. |
| Export | `bun run waitlist:export > waitlist.csv` (columns: `email,source,created_at`) |

`GET /api/health` returns `{ ok: true }`.

### Data we store

We keep the minimum, and nothing about the visitor's device or network:

| Form | Stored | Not stored |
| --- | --- | --- |
| Waitlist | the email and the signup date, plus `source`, a fixed tag naming the form the signup came from (for example `home`) | IP address, user agent, any other request header |
| Contact | the message with its topic, the reply-to email, the optional name, and the date | IP address, user agent, any other request header |

- **Rate limiting** needs the client IP, so it uses it as a key in process memory only (`server/rate-limit.ts`). It is never written to the database or any file, never logged, is dropped on the first request after its one-minute window ends, and disappears on restart.
- **Migration.** Earlier versions stored the IP and user agent. On start, `SqliteStore` checks for those columns, nulls them, drops them (`ALTER TABLE … DROP COLUMN`), then checkpoints the WAL and runs `VACUUM` with `secure_delete` on, so the old values do not survive in free pages. The schema is then marked `user_version = 1`. Re-running is a no-op. To migrate a database without starting the server, run `bun -e 'import { SqliteStore } from "./server/store"; new SqliteStore("data/kozmo.sqlite").close()'`.
- `tests/privacy.test.ts` checks the schema, the migration of a legacy database, the CSV export, and that the raw database files never contain the submitted IP or user agent.

### Contact form

`POST /api/contact` takes `name` (optional), `email`, `topic` (`general`, `research`, `careers`, `press` or `early-access`) and `message` (at least 10 characters, truncated at 5,000). It has the same honeypot, origin check and rate limiting as the waitlist. Messages are stored in the `contact_messages` table. **No email is sent.** Wire up a provider (see below) or read the table.

### Swapping in a real provider

The HTTP layer (`server/app.ts`) only talks to the `Store` interface in `server/store.ts`:

```ts
export interface Store {
  addToWaitlist(entry: WaitlistEntry): Promise<"joined" | "already">;
  addContactMessage(entry: ContactEntry): Promise<void>;
  waitlistCount(): Promise<number>;
  listWaitlist(): Promise<{ email: string; source: string | null; created_at: string }[]>;
  close(): void;
}
```

To use Loops, Resend Audiences, Mailchimp, Postgres or something similar:

1. Write a class that implements `Store`. For example, `addToWaitlist` calls the provider's "create contact" API and maps its "already exists" response to `"already"`. `addContactMessage` can send a notification email through the provider's transactional API.
2. Return that class from `createStore()` when its API key is set (for example `if (process.env.LOOPS_API_KEY) return new LoopsStore(...)`).
3. Keep the SQLite store as a local and test fallback. `tests/api.test.ts` runs against an in-memory SQLite store.

Things to consider before going live:

- **Double opt-in.** There is none yet. Most providers can handle it for you.
- **Privacy notice.** Add a short privacy page describing what is stored (see [Data we store](#data-we-store)).
- **Multiple instances.** The rate limiter is in memory and per process. With more than one instance, move it to Redis or to the proxy or CDN.

## Name check

The first model has an internal codename that must never appear publicly. It is always written as **Projet @**. In HTML and the build it comes from `SITE.modelName` in `site.config.ts`, through the `%MODEL%` placeholder.

`bun run check:names` (`scripts/check-names.ts`) fails, with exit code 1, if the codename appears anywhere, case-insensitive, in:

- the contents and names of every tracked or untracked (but not ignored) file in the repo,
- the built output in `dist/`,
- git commit messages and the current branch name.

The script never contains the codename itself: the search term is stored hex-encoded and decoded at runtime. The check runs automatically at the end of `bun run build` and in `bun test`.

## Design and motion

- **Type.** Archivo is used across its width axis: headings are set expanded (112–125 %) at weight 600 against a light 300 second line, body copy at normal width. IBM Plex Mono carries labels, indices and metadata. Hierarchy comes from size, weight, width and spacing, not colour. `scripts/subset-fonts.py` rebuilds `src/fonts/archivo-var.woff2` from the Fontsource package (Latin, wdth 100–125, wght 300–700).
- **Palette.** Near-monochrome: ink `#07080a`, bone text `#ecece8`, two greys, and one cold accent (`#a3bdff`) reserved for markers, focus, the current page, live status and success. No text gradients.
- **Scroll reveals.** Sections fade and lift in; section titles wipe in with `clip-path`; the process line on About draws itself. A hairline in the header tracks reading progress (CSS scroll-driven animation where supported).
- **Page transitions.** Cross-document View Transitions (`@view-transition`): the page content cross-fades and slides, while the header, the scene and the current-page marker morph between pages. Browsers without support (Firefox today) get a normal navigation plus the entrance animations.
- **Micro-interactions.** Buttons fill on hover with a sliding arrow, nav links grow an underline, cards follow the pointer with a faint spotlight, the waitlist field grows an accent rule on focus, turns its button solid once the email is valid, shakes on error, and draws a check on success (which also flares the galaxy core).
- **Camera.** Each page defines a camera path keyed on scroll progress (tilt, roll, distance, offset, glow). The first visit opens with a slow dolly-in; when you navigate, the current camera pose is handed to the next page (`sessionStorage`, 15 s) so the camera glides from one framing to the next instead of cutting.
- **Reduced motion.** With `prefers-reduced-motion: reduce`, there are no reveals, no view transitions, no header hiding, no camera movement and no animated scene: content is shown immediately and a single still frame is drawn. Focus rings are never animated away.

## Cosmos scene and performance

The scene is a spiral galaxy of point particles, a distant starfield and a soft nebula shader, with depth parallax on the pointer (galaxy and far stars move in opposite directions) and a brief spin boost on fast scrolls. Each page frames the galaxy differently.

- **Off the main thread.** When `OffscreenCanvas` is available, rendering runs in a Web Worker (`src/cosmos/worker.ts`). Otherwise it falls back to the main thread.
- **Loaded late.** On a first visit, the scene module is loaded only after `load` and an idle callback, so it never delays first paint or LCP. When arriving from another page of the site, it starts right away to continue the camera move.
- **Adaptive quality.** The particle count depends on the device: 60k on desktop, 22k on mobile, 14k on low-memory or low-core devices, and 9k with Save-Data. The device pixel ratio is capped at 1.5 on desktop and 1.25 on mobile. If frames are slow, quality steps down. Software GL (SwiftShader or llvmpipe) gets a lighter 30 fps mode.
- **Pausing.** Rendering pauses when the tab is hidden or the canvas is offscreen.
- **Reduced motion.** With `prefers-reduced-motion`, a single still frame is drawn and nothing animates.
- **Fallbacks.** Without WebGL, or if the context is lost, the page falls back to a CSS starfield.
- **Debugging.** Add `?quality=high` or `?quality=low` to any URL to force a quality tier.

## Accessibility

- Semantic landmarks and one `h1` per page, plus a skip link.
- The canvas is `aria-hidden`.
- Visible `:focus-visible` rings in the accent colour, and a mobile menu with `aria-expanded` that closes on Escape.
- The header only hides on scroll when no focus is inside it and the menu is closed.
- Form errors are linked with `aria-describedby` and announced through a live region. Focus moves to the success message.
- Text contrast meets WCAG AA on the dark background, and `forced-colors` is supported.

## Project layout

```
index.html, research.html, about.html, contact.html, 404.html, thanks.html
site.config.ts        site name, URL, model name, navigation
vite.config.ts        multi-page build, partials plugin, dev proxy
src/main.ts           navigation, reveals, form wiring, lazy scene start
src/forms.ts          progressive-enhancement forms
src/cosmos/           WebGL engine, worker, tiering
src/styles.css        design system
src/fonts/            subset Archivo + OFL licence
server/               Bun server: app, store, validation, rate limiter
scripts/              dev runner, name check, waitlist export
tests/                bun tests
docs/screenshots/     reference captures (desktop 1440 px, mobile 390 px)
```

## Before launch

- Set the real domain in `site.config.ts` (`SITE.url` is currently the placeholder `https://kozmo.example`). It drives the canonical and Open Graph URLs.
- `public/og.jpg` is a capture of the home hero. Replace it if you have brand artwork.
- Review the copy. It deliberately makes no claims about results, benchmarks, funding, team or partners.
