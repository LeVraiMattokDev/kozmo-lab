export {};
/** Runs the Vite dev server and the API server together. Ctrl+C stops both. */
const procs = [
  Bun.spawn(["bun", "--watch", "server/index.ts"], { stdio: ["inherit", "inherit", "inherit"], env: { ...process.env } }),
  Bun.spawn(["bunx", "vite"], { stdio: ["inherit", "inherit", "inherit"], env: { ...process.env } }),
];
const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await Promise.race(procs.map((p) => p.exited));
stop();
