// Integration test for the HTTP transport on a serverless-style host: the server process is
// killed and restarted between calls, and the client keeps going. No session may be required.
// Uses a local libsql file as the "Turso" db and a mock Fold API — no real services.
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import assert from "assert/strict";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { createClient } from "@libsql/client";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER = "11111111-1111-1111-1111-111111111111";
const TXN = "22222222-2222-2222-2222-222222222222";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fold-http-"));
const dbFile = path.join(tmp, "t.db");

// seed db
const db = createClient({ url: `file:${dbFile}` });
await db.executeMultiple(fs.readFileSync(path.resolve(here, "..", "schema", "turso.sql"), "utf8"));
await db.execute(`INSERT INTO fold_accounts (id,label,phone,fold_user_uuid,status,is_active) VALUES ('acc-1','Me','9999999999','${USER}','active',1)`);
await db.execute(`INSERT INTO fold_account_secrets VALUES ('acc-1','valid-access','refresh-0','dev')`);
await db.execute(`INSERT INTO oauth_tokens VALUES ('mcp-token','mcp-refresh','client-1','',${Math.floor(Date.now() / 1000) + 3600})`);
const TRANSPORT = "f181114a-e486-4860-acc5-d95822a9d73f";
const ins = (uuid, amount, type, merchant, catId, daysAgo) => db.execute({
  sql: `INSERT INTO transactions (fold_account_id, uuid, amount, timestamp, type, merchant, narration, category, category_id) VALUES ('acc-1', ?, ?, ?, ?, ?, ?, ?, ?)`,
  args: [uuid, amount, new Date(Date.now() - daysAgo * 864e5).toISOString(), type, merchant, `CARD/${merchant}`, catId, catId] });
const { FOLD_CATEGORIES } = await import("../build/foldCategories.js");
const insSub = (uuid, amount, type, merchant, catId, sub, daysAgo) => db.execute({
  sql: `INSERT INTO transactions (fold_account_id, uuid, amount, timestamp, type, merchant, narration, category, category_id, subcategory) VALUES ('acc-1', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  args: [uuid, amount, new Date(Date.now() - daysAgo * 864e5).toISOString(), type, merchant, `CARD/${merchant}`, catId, catId, sub] });
const MISC_ID = FOLD_CATEGORIES.find((c) => c.name === "Misc.").id;
await ins("t-big", 4000, "OUTGOING", "BIG TREE ENTERTAIN", "", 3);          // uncategorised, biggest
await ins("t-rap1", 90, "OUTGOING", "Rapido", TRANSPORT, 10);                // categorised history for Rapido
await ins("t-rap2", 80, "OUTGOING", "Rapido", TRANSPORT, 11);
await ins("t-rap3", 120, "OUTGOING", "Rapido", "", 2);                       // uncategorised -> suggestion Transport
await ins("t-misc", 500, "OUTGOING", "Some Shop", MISC_ID, 4);               // catch-all counts as needing a category
await ins("t-ok", 9999, "OUTGOING", "Done Already", TRANSPORT, 1);           // categorised: must NOT be listed
await ins("t-in", 700, "INCOMING", "Friend", "", 5);                         // uncategorised income
await ins("t-rap4", 60, "OUTGOING", "rapido", TRANSPORT, 12);                // 3rd categorised Rapido (different case) -> high
const SHOPPING = FOLD_CATEGORIES.find((c) => c.name === "Shopping").id, GROCERIES = FOLD_CATEGORIES.find((c) => c.name === "Groceries").id;
await ins("t-amz1", 300, "OUTGOING", "Amazon", SHOPPING, 20); await ins("t-amz2", 200, "OUTGOING", "Amazon", SHOPPING, 21);
await ins("t-amz3", 250, "OUTGOING", "Amazon", GROCERIES, 22); await ins("t-amz4", 150, "OUTGOING", "Amazon", GROCERIES, 23);
const BILL = FOLD_CATEGORIES.find((c) => c.name === "Bill").id, EARN = FOLD_CATEGORIES.find((c) => c.name === "Earnings").id;
for (let i = 0; i < 3; i++) await insSub("t-jio" + i, 300, "OUTGOING", "Jio", BILL, "phone", 30 + i);       // icon text "phone" -> Bill / Phone
await ins("t-jio-todo", 299, "OUTGOING", "Jio", "", 6);
for (let i = 0; i < 4; i++) await insSub("t-fr" + i, 100, "INCOMING", "Pal", EARN, "salary", 40 + i);   // incoming history
await ins("t-pal-out", 500, "OUTGOING", "Pal", "", 7);                                                  // outgoing: must NOT learn Earnings
await ins("t-amz5", 999, "OUTGOING", "Amazon", "", 1);                       // uncategorised but merchant is CONFLICTED
db.close();

// mock Fold
const txn = { uuid: TXN, amount: 10, type: "OUTGOING", narration: "TEST", is_bookmarked: false, notes: null, excluded_from_cash_flow: false };
const foldReqs = [];
const fold = http.createServer((req, res) => {
  let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
    foldReqs.push(`${req.method} ${req.url}`);
    res.setHeader("Content-Type", "application/json");
    if (req.method === "PATCH") Object.assign(txn, JSON.parse(b));
    res.end(JSON.stringify({ data: txn }));
  });
});
await new Promise((r) => fold.listen(0, "127.0.0.1", r));
const PORT = 3900 + Math.floor(Math.random() * 90);

let proc;
const start = async () => {
  proc = spawn(process.execPath, [path.resolve(here, "..", "build", "index.js")], {
    env: { ...process.env, MCP_TRANSPORT: "http", PORT: String(PORT), TURSO_DATABASE_URL: `file:${dbFile}`, TURSO_AUTH_TOKEN: "x",
      MCP_SHARED_PASSWORD: "pw ", /* stray space on purpose: must be trimmed */ PUBLIC_BASE_URL: `http://127.0.0.1:${PORT}`, UNFOLD_API_BASE: `http://127.0.0.1:${fold.address().port}`,
      DENO_DEPLOY: "" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let err = ""; proc.stderr.on("data", (d) => (err += d));
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("server did not start: " + err);
};
const stop = () => new Promise((r) => { proc.once("exit", r); proc.kill(); });

const rpc = async (method, params, id = 1, extra = {}) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer mcp-token", ...extra },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const t = await res.text();
  const data = t.startsWith("event:") ? JSON.parse(t.split("\n").find((l) => l.startsWith("data:")).slice(5)) : JSON.parse(t);
  return { status: res.status, data, headers: res.headers };
};
const callTool = (name, args, extra) => rpc("tools/call", { name, arguments: args }, 2, extra);

let passed = 0;
const check = (n, f) => { f(); passed++; console.log("  ok -", n); };
try {
  await start();
  const init = await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } });
  check("initialize works and issues NO session id", () => { assert.equal(init.status, 200); assert.equal(init.headers.get("mcp-session-id"), null); });

  const list = await rpc("tools/list", {});
  check("tools/list works with no initialize/session", () => assert.ok(list.data.result.tools.some((t) => t.name === "bookmark_transaction")));

  const pv = await callTool("bookmark_transaction", { transactionId: TXN });
  check("preview works over HTTP", () => assert.match(pv.data.result.content[0].text, /PREVIEW ONLY/));
  check("preview made no Fold write", () => assert.ok(!foldReqs.some((r) => r.startsWith("PATCH"))));

  // The failure seen on Deno: client keeps a stale session id across a server restart.
  await stop(); await start();
  const stale = await callTool("bookmark_transaction", { transactionId: TXN, confirm: true }, { "mcp-session-id": "id-from-before-restart" });
  check("after a server restart, a call with a stale session id still works", () => {
    assert.equal(stale.status, 200);
    assert.match(stale.data.result.content[0].text, /^Done/);
  });
  check("write reached Fold exactly once", () => assert.equal(foldReqs.filter((r) => r.startsWith("PATCH")).length, 1));

  const un = (await callTool("find_uncategorized_transactions", {})).data.result.content[0].text;
  console.log("--- find_uncategorized ---\n" + un + "\n");
  check("finder lists uncategorised + Misc., biggest first", () => {
    assert.match(un, /\d+ transactions need a category/);
    assert.ok(un.indexOf("t-big") < un.indexOf("t-misc") && un.indexOf("t-misc") < un.indexOf("t-rap3"));
  });
  check("finder never lists already-categorised transactions", () => assert.ok(!un.includes("t-ok") && !un.includes("t-rap1")));
  check("finder suggests the merchant's usual category from history", () => assert.match(un, /Rapido.*suggestion: Transport \(subcategory unknown — ask\) \(used 2× for this merchant, same direction\)/));
  const only = (await callTool("find_uncategorized_transactions", { type: "OUTGOING", minAmount: 400 })).data.result.content[0].text;
  check("type/minAmount filters work", () => { assert.ok(!only.includes("t-in") && !only.includes("t-rap3")); assert.ok(only.includes("t-big") && only.includes("t-misc")); });

  const mm = (await callTool("get_merchant_category_map", {})).data.result.content[0].text;
  console.log("--- merchant map (rules) ---\n" + mm + "\n");
  check("map: Rapido is high-confidence Transport, case-insensitively merged, with its uncategorised txn", () =>
    assert.match(mm, /Rapido — high: Transport ×3 \(100% Transport\) \| uncategorised: 1/));
  check("map: conflicted Amazon is NOT offered as a rule", () => assert.ok(!/Amazon — /.test(mm)));
  check("map: header counts the conflict", () => assert.match(mm, /1 CONFLICTS/));
  const cf = (await callTool("get_merchant_category_map", { view: "conflicts" })).data.result.content[0].text;
  check("map: conflicts view shows Amazon with both categories", () => assert.match(cf, /Amazon — CONFLICT: .*Shopping ×2.*Groceries ×2|Amazon — CONFLICT: .*Groceries ×2.*Shopping ×2/));
  const none = (await callTool("get_merchant_category_map", { query: "zzz" })).data.result.content[0].text;
  check("map: no match reports cleanly", () => assert.match(none, /No merchants found/));

  const mm2 = (await callTool("get_merchant_category_map", { query: "jio" })).data.result.content[0].text;
  check("map: subcategory text resolves -> READY → Bill / Phone", () => assert.match(mm2, /Jio — high.*READY → Bill \/ Phone/));
  const pal = (await callTool("get_merchant_category_map", { query: "pal", view: "all" })).data.result.content[0].text;
  check("map: incoming history does not become a rule for outgoing payments", () => {
    assert.ok(!/OUTGOING \| READY/.test(pal) || !/Pal.*OUTGOING.*READY/.test(pal));
    assert.match(pal, /Pal — no-history.*OUTGOING/);
  });
  const un2 = (await callTool("find_uncategorized_transactions", { type: "OUTGOING" })).data.result.content[0].text;
  check("finder: Jio suggestion carries the subcategory", () => assert.match(un2, /Jio.*suggestion: Bill \/ Phone/));
  check("finder: outgoing Pal gets no Earnings suggestion", () => assert.ok(!/Pal.*suggestion/.test(un2)));

  const dbg = await fetch(`http://127.0.0.1:${PORT}/debug/requests?key=pw`);
  const dbgText = await dbg.text();
  check("debug log shows recent requests with the right key", () => { assert.equal(dbg.status, 200); assert.match(dbgText, /POST \/mcp -> 200/); });
  check("debug log hides itself with a wrong key", async () => {});
  const wrong = await fetch(`http://127.0.0.1:${PORT}/debug/requests?key=nope`);
  assert.equal(wrong.status, 404);
  assert.match(await wrong.text(), /key length 4, stored password length 2/);
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/debug/requests`)).status, 404);

  const noAuth = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  check("requests without a valid token are still rejected", () => assert.equal(noAuth.status, 401));
  console.log(`\nALL ${passed} CHECKS PASSED`);
} finally {
  try { await stop(); } catch {}
  fold.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
