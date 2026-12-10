// Usage: npm run create-admin -- --email you@example.com [--name "Your Name"] [--remote]
// The password is read from a hidden prompt (or ADMIN_PASSWORD env var), hashed here with the
// same PBKDF2 scheme the Worker uses, and inserted into D1 via wrangler.
import { pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const email = flag("email")?.trim().toLowerCase();
const name = flag("name")?.trim() || null;
const remote = args.includes("--remote");
if (!email || !/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(email)) {
  console.error("Usage: npm run create-admin -- --email you@example.com [--name \"Name\"] [--remote]");
  process.exit(1);
}

function promptHidden(q) {
  return new Promise((resolve) => {
    process.stdout.write(q);
    const stdin = process.stdin;
    let buf = "";
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") { stdin.setRawMode?.(false); stdin.pause(); stdin.off("data", onData); process.stdout.write("\n"); return resolve(buf); }
        if (c === "\u0003") process.exit(130);
        if (c === "\u007f" || c === "\b") buf = buf.slice(0, -1); else buf += c;
      }
    };
    stdin.on("data", onData);
  });
}

const password = process.env.ADMIN_PASSWORD ?? (await promptHidden("Password (min 10 chars): "));
if (password.length < 10) { console.error("Password must be at least 10 characters."); process.exit(1); }

const ITER = 100_000;
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, ITER, 32, "sha256");
const stored = `pbkdf2$${ITER}$${salt.toString("base64")}$${hash.toString("base64")}`;
const t = Math.floor(Date.now() / 1000);
const q = (s) => (s === null ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);
const sql = `INSERT INTO users (id, email, name, password_hash, role, must_change_password, created_at, updated_at) VALUES (${q(randomUUID())}, ${q(email)}, ${q(name)}, ${q(stored)}, 'admin', 0, ${t}, ${t});`;

const dir = mkdtempSync(join(tmpdir(), "lib-admin-"));
const file = join(dir, "create-admin.sql");
writeFileSync(file, sql);
try {
  const res = spawnSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "library", remote ? "--remote" : "--local", "--file", file],
    { stdio: "inherit" },
  );
  process.exit(res.status ?? 1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
