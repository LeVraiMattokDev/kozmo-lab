import { expect, test } from "bun:test";

test("check:names passes (no internal codename in repo, dist or history)", async () => {
  const proc = Bun.spawn(["bun", "scripts/check-names.ts"], { stdout: "pipe", stderr: "pipe" });
  const code = await proc.exited;
  if (code !== 0) console.error(await new Response(proc.stderr).text());
  expect(code).toBe(0);
});
