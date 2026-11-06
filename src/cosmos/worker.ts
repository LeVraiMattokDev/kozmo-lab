/// <reference lib="webworker" />
import { createEngine, type Engine, type EngineOptions } from "./engine";

type InitMsg = { type: "init"; canvas: OffscreenCanvas } & Omit<EngineOptions, "onReady" | "onFail" | "onPose">;
type Msg =
  | InitMsg
  | { type: "resize"; width: number; height: number; dpr: number }
  | { type: "pointer"; x: number; y: number }
  | { type: "scroll"; progress: number; hero: number }
  | { type: "pulse" }
  | { type: "reduced"; value: boolean }
  | { type: "active"; value: boolean };

let engine: Engine | null = null;

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === "init") {
    const { canvas, type: _t, ...opts } = m;
    engine = createEngine(canvas, {
      ...opts,
      onReady: () => self.postMessage({ type: "ready" }),
      onFail: () => self.postMessage({ type: "fail" }),
      onPose: (handoff) => self.postMessage({ type: "pose", handoff }),
    });
    if (!engine) self.postMessage({ type: "fail" });
    return;
  }
  if (!engine) return;
  if (m.type === "resize") engine.resize(m.width, m.height, m.dpr);
  else if (m.type === "pointer") engine.pointer(m.x, m.y);
  else if (m.type === "scroll") engine.scroll(m.progress, m.hero);
  else if (m.type === "pulse") engine.pulse();
  else if (m.type === "reduced") engine.setReduced(m.value);
  else if (m.type === "active") engine.setActive(m.value);
};
