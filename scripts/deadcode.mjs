// `npm run deadcode`: knip over the whole repo — files nothing imports,
// exports nothing uses, dependencies nothing needs. It must stay clean, so a
// dead copy is deleted rather than left beside the live one.
//
// Its config is dev-only (docs/dev/knip.json, like the other house rules), so
// a release tree has none and this says so instead of failing.
//
// Only runnable scripts are entry points; `scripts/lib/` is not, so an unused
// helper there is reported like one anywhere else, and so is an unused export
// of an entry (includeEntryExports). One dependency is ignored:
// `sharp`, an optional tool the social-card script asks the maintainer to
// install only when they run it. knip itself needs Node 20.19 or 22.12+.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = path.join(root, "docs", "dev", "knip.json");
if (!existsSync(config)) {
  console.log("deadcode: skipped (docs/dev/knip.json is dev-only and not in this tree)");
  process.exit(0);
}
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19) || (major === 22 && minor < 12) || major === 21) {
  console.error(`deadcode: knip needs Node 20.19+ or 22.12+; this is ${process.versions.node}.`);
  process.exit(1);
}
const bin = path.join(root, "node_modules", "knip", "bin", "knip.js");
if (!existsSync(bin)) {
  console.error("deadcode: knip is not installed. Run `npm install` (it is a dev dependency).");
  process.exit(1);
}
const r = spawnSync(process.execPath, [bin, "--config", config, "--no-progress"], { cwd: root, stdio: "inherit" });
process.exit(r.status ?? 1);
