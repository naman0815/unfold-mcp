// End-to-end sync test with the REAL Go CLI built exactly like the deploy builds it (static, CGO on),
// a mock Fold API, a local libsql file as "Turso", and the HTTP server. Fails if the CLI can't write sqlite
// (the CGO_ENABLED=0 regression), if the sync doesn't finish inside the tool call, or if rows don't land.
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import assert from "assert/strict";
import { spawn, execFileSync } from "child_process";
import { fileURLToPath } from "url";
import { createClient } from "@libsql/client";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER = "11111111-1111-1111-1111-111111111111";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fold-sync-"));
const bin = path.join(tmp, "unfold_patched");
execFileSync("go", ["build", "-trimpath", "-tags", "netgo osusergo", "-ldflags", "-s -w -linkmode external -extldflags -static", "-o", bin, "."],
  { cwd: path.resolve(here, "..", "..", "unfold_cli"), env: { ...process.env, CGO_ENABLED: "1" }, stdio: "inherit" });

const dbFile = path.join(tmp, "t.db");
const db = createClient({ url: `file:${dbFile}` });
await db.executeMultiple(fs.readFileSync(path.resolve(here, "..", "schema", "turso.sql"), "utf8"));
await db.execute(`INSERT INTO fold_accounts (id,label,phone,fold_user_uuid,status,is_active) VALUES ('acc-1','Me','9999999999','${USER}','active',1)`);
await db.execute(`INSERT INTO fold_account_secrets VALUES ('acc-1','old-access','refresh-0','dev')`);
await db.execute(`INSERT INTO oauth_tokens VALUES ('mcp-token','mcp-refresh','client-1','',${Math.floor(Date.now() / 1000) + 3600})`);

const mkTxn = (i) => { const t = new Date(Date.now() - i * 36e5).toISOString().replace(/\.\d+Z$/, "Z");
  return { uuid: `tx-${i}`, amount: 10 + i, txn_timestamp: t, txn_date: t, type: "OUTGOING", narration: `N${i}`, merchant: { name: "Shop" },
    category_id: "c1", category_icon_name: "fuel", mode: "CARD" }; };
const fold = http.createServer((req, res) => {
  const p = req.url.split("?")[0]; res.setHeader("Content-Type", "application/json");
  let out;
  if (p === "/v1/auth/tokens/refresh") out = { data: { access_token: "new-access", refresh_token: "refresh-1", token_type: "Bearer", expires_at: "2030-01-01T00:00:00Z" } };
  else if (p.endsWith("/available_since")) out = { data: { accounts: [{ transaction_available_since: "2024-01-01T00:00:00Z", transaction_available_till: "2030-01-01T00:00:00Z", version: 1 }], version: 1 } };
  else if (p === `/v3/users/${USER}/transactions`) out = { data: { transactions: req.url.includes("after=") ? [] : [1, 2, 3, 4, 5].map(mkTxn), after: "x" } };
  else { res.statusCode = 404; return res.end("{}"); }
  res.end(JSON.stringify(out));
});
await new Promise((r) => fold.listen(0, "127.0.0.1", r));
const PORT = 3900 + Math.floor(Math.random() * 90);
let proc;
const start = async () => {
  proc = spawn(process.execPath, [path.resolve(here, "..", "build", "index.js")], {
    env: { ...process.env, MCP_TRANSPORT: "http", PORT: String(PORT), TURSO_DATABASE_URL: `file:${dbFile}`, TURSO_AUTH_TOKEN: "x",
      MCP_SHARED_PASSWORD: "pw", PUBLIC_BASE_URL: `http://127.0.0.1:${PORT}`, UNFOLD_API_BASE: `http://127.0.0.1:${fold.address().port}`,
      UNFOLD_CLI_PATH: bin, DENO_DEPLOY: "" },
    stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; proc.stderr.on("data", (d) => (err += d));
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 200)); }
  throw new Error("server did not start: " + err);
};
const stop = () => new Promise((r) => { proc.once("exit", r); proc.kill(); });
const call = async (name, args) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer mcp-token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }) });
  const t = await res.text();
  return (t.startsWith("event:") ? JSON.parse(t.split("\n").find((l) => l.startsWith("data:")).slice(5)) : JSON.parse(t)).result.content[0].text;
};
let passed = 0;
const check = (n, f) => { f(); passed++; console.log("  ok -", n); };
try {
  await start();
  const day = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
  const t0 = Date.now();
  const out = await call("sync_fold_data", { startDate: day(-3), endDate: day(1) });
  console.log(out);
  check("sync finishes inside the tool call (not fire-and-forget)", () => assert.match(out, /✅ Sync finished/));
  check("it did not take anywhere near the timeout", () => assert.ok(Date.now() - t0 < 20000));
  const rows = (await db.execute("SELECT COUNT(*) AS n FROM transactions")).rows[0].n;
  check("5 transactions landed in the database", () => assert.equal(Number(rows), 5));
  const sec = (await db.execute("SELECT access_token, refresh_token FROM fold_account_secrets")).rows[0];
  check("rotated tokens were persisted", () => { assert.equal(sec.access_token, "new-access"); assert.equal(sec.refresh_token, "refresh-1"); });
  await stop(); await start();
  const again = await call("sync_fold_data", { startDate: day(-3), endDate: day(1) });
  check("second sync after a restart works and doesn't duplicate rows", async () => {});
  assert.match(again, /✅ Sync finished/);
  const rows2 = (await db.execute("SELECT COUNT(*) AS n FROM transactions")).rows[0].n;
  check("still 5 rows after re-sync", () => assert.equal(Number(rows2), 5));
  console.log(`\nALL ${passed} CHECKS PASSED`);
} finally { try { await stop(); } catch {} fold.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
