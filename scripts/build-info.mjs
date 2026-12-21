import { execSync } from "node:child_process";

const run = (cmd) => execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const DAY = "--date=format:%Y.%m.%d";

/**
 * A readable version for this build, worked out from git alone (nothing to remember or bump):
 *   version = date of the latest commit + which merge (first-parent commit) of that day it is, so a PR counts once however many commits it had, e.g. "2026.12.16.3"
 *   commit  = its short hash, with a "+" when the build has uncommitted changes
 * Without git (a plain download) it says "dev".
 */
export function buildInfo() {
  let day, commit;
  try {
    day = run(`git log --first-parent -1 --format=%ad ${DAY}`);
    commit = run("git rev-parse --short=7 HEAD");
  } catch { return { version: "dev", commit: "" }; }
  const nth = run(`git log --first-parent --format=%ad ${DAY}`).split("\n").filter((d) => d === day).length;
  let dirty = false;
  try { execSync("git diff --quiet HEAD", { stdio: "ignore" }); } catch { dirty = true; } // exit 1 = there are changes
  return { version: `${day}.${nth}`, commit: commit + (dirty ? "+" : "") };
}
