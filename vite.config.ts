import { defineConfig, type Plugin } from "vite";
import { resolve } from "node:path";
import { NAV, SITE, type PageId } from "./site.config";

const API_PORT = Number(process.env.API_PORT ?? 8787);

const logo = `<svg class="logo-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
  <circle cx="16" cy="16" r="5.5" fill="currentColor"/>
  <ellipse cx="16" cy="16" rx="14.5" ry="5" fill="none" stroke="currentColor" stroke-width="1.3" transform="rotate(-24 16 16)"/>
</svg>`;

function header(page: PageId): string {
  const links = NAV.map(
    (n) =>
      n.id === page
        ? `<li><a href="${n.href}" aria-current="page"><span class="nav-ind" aria-hidden="true"></span>${n.label}</a></li>`
        : `<li><a href="${n.href}">${n.label}</a></li>`,
  ).join("");
  return `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="/" aria-label="${SITE.name}, home">${logo}<span>${SITE.name}</span></a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">
      <span class="nav-toggle-bars" aria-hidden="true"></span><span class="sr-only">Menu</span>
    </button>
    <nav id="site-nav" class="site-nav" aria-label="Main">
      <ul>${links}</ul>
      <a class="btn btn-small btn-ghost nav-cta" href="/#waitlist">Join the waitlist <span class="btn-arrow" aria-hidden="true"></span></a>
    </nav>
  </div>
  <span class="scroll-progress" aria-hidden="true"></span>
</header>`;
}

function footer(): string {
  const links = NAV.map((n) => `<li><a href="${n.href}">${n.label}</a></li>`).join("");
  return `<footer class="site-footer">
  <div class="container footer-inner">
    <div class="footer-brand">
      <a class="brand" href="/" aria-label="${SITE.name}, home">${logo}<span>${SITE.name}</span></a>
      <p>An independent AI lab. ${SITE.modelName} is in development.</p>
    </div>
    <nav aria-label="Footer"><ul class="footer-links">${links}</ul></nav>
    <p class="footer-legal">&copy; <span data-year>2026</span> ${SITE.name}. All rights reserved.</p>
  </div>
  <p class="footer-mark" aria-hidden="true">${SITE.name}</p>
</footer>`;
}

/** Injects the shared header/footer into each page so they are written once. */
function partials(): Plugin {
  return {
    name: "kozmo-partials",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html
          .replace(/<!--\s*@header:(\w+)\s*-->/, (_m, page: PageId) => header(page))
          .replace(/<!--\s*@footer\s*-->/, footer())
          .replaceAll("%SITE_URL%", SITE.url)
          .replaceAll("%MODEL%", SITE.modelName);
      },
    },
  };
}

/** Preloads the display font in the built pages so headings render in it from the first paint. */
function preloadFont(): Plugin {
  return {
    name: "kozmo-preload-font",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const font = Object.keys(ctx.bundle ?? {}).find((f) => /archivo-var-.*\.woff2$/.test(f));
        if (!font) return html;
        return html.replace(
          "</title>",
          `</title>\n  <link rel="preload" href="/${font}" as="font" type="font/woff2" crossorigin />`,
        );
      },
    },
  };
}

/** Clean URLs in dev (/research -> /research.html), mirroring the production server. */
function cleanUrls(): Plugin {
  const pages = new Set(NAV.filter((n) => n.id !== "home").map((n) => n.href));
  return {
    name: "kozmo-clean-urls",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [path, query] = (req.url ?? "/").split("?");
        if (pages.has(path.replace(/\/$/, ""))) {
          req.url = `${path.replace(/\/$/, "")}.html${query ? `?${query}` : ""}`;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [partials(), cleanUrls(), preloadFont()],
  build: {
    target: "es2020",
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    rollupOptions: {
      input: {
        index: resolve(__dirname, "index.html"),
        research: resolve(__dirname, "research.html"),
        about: resolve(__dirname, "about.html"),
        contact: resolve(__dirname, "contact.html"),
        404: resolve(__dirname, "404.html"),
        thanks: resolve(__dirname, "thanks.html"),
      },
    },
  },
  server: {
    port: 5173,
    proxy: { "/api": `http://localhost:${API_PORT}` },
  },
});
