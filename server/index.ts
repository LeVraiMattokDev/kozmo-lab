import { createApp } from "./app";
import { createStore } from "./store";

const store = createStore();
const port = Number(process.env.PORT ?? process.env.API_PORT ?? 8787);
const hostname = process.env.HOST ?? "127.0.0.1";
const handler = createApp({ store, trustProxy: process.env.TRUST_PROXY === "1" });

const server = Bun.serve({
  port,
  hostname,
  fetch: (req, srv) => handler(req, srv),
});

console.log(`Kozmo Lab server on http://${server.hostname}:${server.port}`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.stop();
    store.close();
    process.exit(0);
  });
}
