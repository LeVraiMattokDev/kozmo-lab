/**
 * Public-name guard.
 *
 * The first model has an internal codename that must never ship: the only public name is "Projet @".
 * This script fails if the codename appears (case-insensitive) in:
 *   - any file tracked or staged in git (plus untracked, non-ignored files)
 *   - the built output in dist/ (if present)
 *   - commit messages on the current branch
 *
 * The codename is stored hex-encoded so this file does not trip its own check.
 * Usage: bun run check:names
 */
import { $ } from "bun";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const NEEDLE = Buffer.from("616c636f72", "hex").toString("utf8");
const re = new RegExp(NEEDLE, "i");
const hits: string[] = [];

function scanText(label: string, text: string) {
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (re.test(line)) hits.push(`${label}:${i + 1}`);
  });
}

function scanFile(path: string) {
  if (!existsSync(path) || statSync(path).isDirectory()) return;
  if (re.test(path)) hits.push(`${path} (file name)`);
  const buf = readFileSync(path);
  // binary files (images, fonts): check raw bytes too
  if (re.test(buf.toString("latin1"))) scanText(path, buf.toString("utf8"));
}

function walk(dir: string) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    statSync(p).isDirectory() ? walk(p) : scanFile(p);
  }
}

const files = (await $`git ls-files --cached --others --exclude-standard`.quiet().text()).split("\n").filter(Boolean);
files.forEach(scanFile);
if (existsSync("dist")) walk("dist");

const log = await $`git log --format=%H%x09%s%n%b`.quiet().nothrow().text();
scanText("git log", log);
const branch = (await $`git rev-parse --abbrev-ref HEAD`.quiet().nothrow().text()).trim();
if (re.test(branch)) hits.push(`branch name: ${branch}`);

if (hits.length) {
  console.error(`✗ check:names — forbidden internal codename found in ${hits.length} place(s):`);
  for (const h of hits) console.error(`  ${h}`);
  console.error('Use the public name "Projet @" instead.');
  process.exit(1);
}
console.log(`✓ check:names — ${files.length} repo files${existsSync("dist") ? ", dist/" : ""} and git history are clean.`);
