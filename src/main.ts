import "./styles.css";
import { initForms } from "./forms";

const root = document.documentElement;
root.classList.add("js");

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/* ---------- Header: scrolled state + mobile menu ---------- */
const header = document.querySelector<HTMLElement>(".site-header");
const toggle = document.querySelector<HTMLButtonElement>(".nav-toggle");
const nav = document.getElementById("site-nav");

const onScroll = () => header?.classList.toggle("is-scrolled", window.scrollY > 12);
onScroll();
window.addEventListener("scroll", onScroll, { passive: true });

function setMenu(open: boolean) {
  if (!toggle || !nav) return;
  toggle.setAttribute("aria-expanded", String(open));
  nav.classList.toggle("is-open", open);
  header?.classList.toggle("menu-open", open);
}
toggle?.addEventListener("click", () => setMenu(toggle.getAttribute("aria-expanded") !== "true"));
nav?.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("a")) setMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && toggle?.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    toggle.focus();
  }
});
window.matchMedia("(min-width: 821px)").addEventListener("change", (e) => e.matches && setMenu(false));

/* ---------- In-page anchor focus (keyboard users land inside the target) ---------- */
document.addEventListener("click", (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href*="#"]');
  if (!a || a.pathname !== location.pathname) return;
  const target = document.getElementById(decodeURIComponent(a.hash.slice(1)));
  if (!target) return;
  window.setTimeout(() => {
    const field = target.querySelector<HTMLElement>("input:not([type=hidden]):not([tabindex='-1'])");
    (field ?? target).focus({ preventScroll: true });
  }, reduceMotion.matches ? 0 : 450);
});

/* ---------- Reveal on scroll ---------- */
const reveals = Array.from(document.querySelectorAll<HTMLElement>(".reveal"));
if ("IntersectionObserver" in window && !reduceMotion.matches) {
  const io = new IntersectionObserver(
    (entries) => {
      let i = 0;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        el.style.setProperty("--d", `${Math.min(i++ * 0.08, 0.4)}s`);
        el.classList.add("is-in");
        io.unobserve(el);
      }
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
  );
  reveals.forEach((el) => io.observe(el));
} else {
  reveals.forEach((el) => el.classList.add("is-in"));
}

/* ---------- Footer year ---------- */
document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = String(new Date().getFullYear())));

/* ---------- Forms ---------- */
initForms();

/* ---------- Cosmos scene (loaded after first paint, kept out of the critical path) ---------- */
const canvas = document.querySelector<HTMLCanvasElement>("canvas.cosmos");
if (canvas) {
  const start = () =>
    import("./cosmos")
      .then(({ startCosmos }) => startCosmos(canvas, document.body.dataset.scene ?? "home", () => root.classList.add("no-webgl")))
      .catch(() => root.classList.add("no-webgl"));
  // WebGL context creation is synchronous and can take a while on slow devices:
  // wait for the page to load, then for an idle moment, so it never delays first paint or input.
  const idle = () =>
    typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(start, { timeout: 1200 }) : setTimeout(start, 200);
  if (document.readyState === "complete") idle();
  else window.addEventListener("load", idle, { once: true });
}
