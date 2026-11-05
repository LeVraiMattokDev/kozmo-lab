/**
 * Cosmos scene bootstrap (main thread).
 *
 * Performance guards:
 *  - rendering runs in a Web Worker on an OffscreenCanvas when supported, so the WebGL
 *    work never blocks scrolling or input; falls back to the main thread otherwise
 *  - particle count chosen from device hints, then lowered at runtime if frames are slow
 *  - device pixel ratio capped (1.5 desktop, 1.25 mobile, 1 for software renderers)
 *  - rendering pauses when the tab is hidden or the canvas is off screen
 *  - prefers-reduced-motion renders a single static frame, with no animation, parallax or
 *    scroll-driven camera
 *
 * Polish: the camera follows a per-page path as you scroll, reacts to the pointer with
 * layered parallax, and continues from the previous page's position after navigation.
 */
import type { Engine, Handoff, Tier } from "./engine";

const HANDOFF_KEY = "kozmo:camera";

/** Camera state saved by the previous page (same tab, same origin), if recent. */
function readHandoff(): Handoff | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    if (!raw) return null;
    const { at, ...h } = JSON.parse(raw) as Handoff & { at: number };
    return Date.now() - at < 15000 ? h : null;
  } catch {
    return null;
  }
}
function saveHandoff(h: Handoff | null) {
  if (!h) return;
  try {
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ ...h, at: Date.now() }));
  } catch {
    /* storage unavailable: transitions simply start fresh */
  }
}

function pickTier(): Tier {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const mobile = window.matchMedia("(pointer: coarse)").matches || Math.min(screen.width, screen.height) < 600;
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  const saveData = nav.connection?.saveData === true;
  let particles = mobile ? 22000 : 60000;
  if (cores <= 4 || mem <= 2) particles = Math.min(particles, 14000);
  if (saveData) particles = Math.min(particles, 9000);
  return {
    particles,
    stars: mobile ? 900 : 1800,
    maxDpr: mobile ? 1.25 : 1.5,
    nebula: !(saveData || (mobile && mem <= 2)),
  };
}

type Control = Pick<Engine, "resize" | "pointer" | "scroll" | "pulse" | "setReduced" | "setActive">;

export function startCosmos(canvas: HTMLCanvasElement, scene: string, onFail: () => void) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const base = {
    scene,
    tier: pickTier(),
    quality: new URLSearchParams(location.search).get("quality"),
    reduced: reduce.matches,
    width: canvas.clientWidth,
    height: canvas.clientHeight,
    dpr: window.devicePixelRatio || 1,
    from: readHandoff(),
  };
  if (base.from) canvas.classList.add("is-fast");
  const onReady = () => requestAnimationFrame(() => canvas.classList.add("is-ready"));
  let latest: Handoff | null = null;
  const onPose = (h: Handoff) => (latest = h);
  // Saved when leaving the page, so the next page's camera picks up where this one stopped.
  window.addEventListener("pagehide", () => saveHandoff(latest));
  window.addEventListener("pageswap", () => saveHandoff(latest));

  let ctl: Control | null = null;

  if ("transferControlToOffscreen" in canvas && typeof Worker === "function") {
    try {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      const offscreen = canvas.transferControlToOffscreen();
      worker.postMessage({ type: "init", canvas: offscreen, ...base }, [offscreen]);
      worker.onmessage = (e: MessageEvent<{ type: string; handoff?: Handoff }>) => {
        if (e.data.type === "ready") onReady();
        else if (e.data.type === "pose" && e.data.handoff) onPose(e.data.handoff);
        else if (e.data.type === "fail") onFail();
      };
      worker.onerror = () => onFail();
      ctl = {
        resize: (width, height, dpr) => worker.postMessage({ type: "resize", width, height, dpr }),
        pointer: (x, y) => worker.postMessage({ type: "pointer", x, y }),
        scroll: (progress, hero) => worker.postMessage({ type: "scroll", progress, hero }),
        pulse: () => worker.postMessage({ type: "pulse" }),
        setReduced: (value) => worker.postMessage({ type: "reduced", value }),
        setActive: (value) => worker.postMessage({ type: "active", value }),
      };
    } catch {
      ctl = null;
    }
  }

  if (!ctl) {
    // Main-thread fallback (older browsers without OffscreenCanvas WebGL).
    import("./engine").then(({ createEngine }) => {
      const engine = createEngine(canvas, { ...base, onReady, onFail, onPose });
      if (!engine) return onFail();
      wire(engine);
    }, onFail);
  } else {
    wire(ctl);
  }

  function wire(c: Control) {
    let visible = document.visibilityState === "visible";
    let onScreen = true;
    const sync = () => c.setActive(visible && onScreen);
    document.addEventListener("visibilitychange", () => {
      visible = document.visibilityState === "visible";
      sync();
    });
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([e]) => {
        onScreen = e.isIntersecting;
        sync();
      }).observe(canvas);
    }
    reduce.addEventListener("change", () => c.setReduced(reduce.matches));
    let pending = 0;
    window.addEventListener("resize", () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => c.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1));
    });
    window.addEventListener(
      "pointermove",
      (e) => c.pointer((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1),
      { passive: true },
    );
    let queued = false;
    const onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const max = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
        c.scroll(Math.min(window.scrollY / max, 1), Math.min(window.scrollY / Math.max(window.innerHeight, 1), 2));
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    // A brief flare of the galaxy core, e.g. when someone joins the waitlist.
    window.addEventListener("kozmo:pulse", () => c.pulse());
  }
}
