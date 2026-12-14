// End-to-end dry run of the native-TypeScript write tools, with NO real Fold calls:
//   MCP client -> fold-mcp (stdio) -> mock of api.fold.money
// Needs no Go binary. Run: npm run test:e2e
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import assert from "assert/strict";
import yaml from "js-yaml";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER = "11111111-1111-1111-1111-111111111111";
const TXN = "22222222-2222-2222-2222-222222222222";

// ── mock Fold API with token expiry + rotation ───────────────────────────────
const requests = [];
const txn = { uuid: TXN, amount: 1178.82, type: "OUTGOING", narration: "CARD/AIRTEL PAYMENTS BANK",
  is_bookmarked: false, notes: null, excluded_from_cash_flow: false };
let validAccess = "access-0";     // what the mock currently accepts
let validRefresh = "refresh-0";   // refresh token the mock currently accepts
let seq = 0;
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const auth = req.headers.authorization;
    requests.push({ method: req.method, path: req.url, body, auth });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/auth/tokens/refresh") {
      if (JSON.parse(body).refresh_token !== validRefresh) { res.statusCode = 401; return res.end('{"error":{"message":"bad refresh"}}'); }
      seq++; validAccess = `access-${seq}`; validRefresh = `refresh-${seq}`;
      return res.end(JSON.stringify({ data: { access_token: validAccess, refresh_token: validRefresh } }));
    }
    if (auth !== `Bearer ${validAccess}`) { res.statusCode = 401; return res.end('{"error":{"message":"expired"}}'); }
    if (req.url === `/v3/users/${USER}/transactions/${TXN}`) {
      if (req.method === "PATCH") Object.assign(txn, JSON.parse(body));
      return res.end(JSON.stringify({ data: txn, error: null }));
    }
    res.statusCode = 404; res.end("{}");
  });
});
await new Promise((r) => mock.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${mock.address().port}`;

// ── isolated config: starts with a STALE access token and a valid refresh token ──
const xdg = fs.mkdtempSync(path.join(os.tmpdir(), "fold-e2e-"));
const cfg = path.join(xdg, "unfold", "config.yaml");
fs.mkdirSync(path.dirname(cfg));
fs.writeFileSync(cfg, yaml.dump({ device_hash: "dev", token: { access: "stale", refresh: "refresh-0" }, fold_user: { uuid: USER } }));

const client = new Client({ name: "e2e", version: "0" });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: [path.resolve(here, "..", "build", "index.js")],
  env: { ...process.env, XDG_CONFIG_HOME: xdg, UNFOLD_API_BASE: base, MCP_TRANSPORT: "stdio", HOME: xdg },
}));

const text = (r) => r.content.map((c) => c.text).join("\n");
const call = async (name, args) => text(await client.callTool({ name, arguments: { transactionId: TXN, ...args } }));
const patches = () => requests.filter((r) => r.method === "PATCH");
const refreshes = () => requests.filter((r) => r.path === "/v1/auth/tokens/refresh");
const saved = () => yaml.load(fs.readFileSync(cfg, "utf8"));
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

try {
  const tools = (await client.listTools()).tools.map((t) => t.name);
  check("3 write tools registered", () => ["bookmark_transaction", "set_transaction_note", "set_cash_flow_exclusion"].forEach((t) => assert.ok(tools.includes(t))));

  // ── bookmark: preview then confirm ───────────────────────────────────────
  const preview = await call("bookmark_transaction", {});
  console.log("\n--- preview ---\n" + preview + "\n");
  check("preview wrote nothing", () => { assert.match(preview, /PREVIEW ONLY/); assert.equal(patches().length, 0); });
  check("stale token triggered exactly one refresh", () => assert.equal(refreshes().length, 1));
  check("rotated tokens were persisted to disk", () => assert.deepEqual(saved().token, { access: "access-1", refresh: "refresh-1" }));
  check("persisted config keeps other keys + is 0600", () => {
    assert.equal(saved().fold_user.uuid, USER);
    assert.equal(fs.statSync(cfg).mode & 0o777, 0o600);
  });

  const done = await call("bookmark_transaction", { confirm: true });
  console.log("--- confirmed ---\n" + done + "\n");
  check("bookmark: one PATCH with captured body", () => { assert.equal(patches().length, 1); assert.equal(patches()[0].body, '{"is_bookmarked":true}'); });
  check("bookmark: reported Done", () => assert.match(done, /^Done/));
  check("no extra refresh while token still valid", () => assert.equal(refreshes().length, 1));

  await call("bookmark_transaction", { confirm: true });
  check("re-bookmark is a no-op", () => assert.equal(patches().length, 1));
  await call("bookmark_transaction", { bookmarked: false, confirm: true });
  check("un-bookmark sends false", () => assert.equal(patches()[1].body, '{"is_bookmarked":false}'));

  // ── notes ────────────────────────────────────────────────────────────────
  await call("set_transaction_note", { note: "Test note" });
  check("note preview wrote nothing", () => assert.equal(patches().length, 2));
  await call("set_transaction_note", { note: "Test note", confirm: true });
  check("note PATCH body matches captured app request", () => assert.equal(patches()[2].body, '{"notes":"Test note"}'));
  await call("set_transaction_note", { note: "", confirm: true });
  check("empty note clears it", () => assert.equal(patches()[3].body, '{"notes":""}'));

  // ── cash flow ────────────────────────────────────────────────────────────
  await call("set_cash_flow_exclusion", { excluded: true, confirm: true });
  check("cash-flow PATCH body matches captured app request", () => assert.equal(patches()[4].body, '{"excluded_from_cash_flow":true}'));

  // ── token rotation again: expire the access token; the ROTATED refresh token must be used ──
  validAccess = "expired-now";
  await call("set_cash_flow_exclusion", { excluded: false, confirm: true });
  check("second expiry refreshed with the persisted rotated token (no logout)", () => {
    assert.equal(refreshes().length, 2);
    assert.equal(JSON.parse(refreshes()[1].body).refresh_token, "refresh-1");
    assert.deepEqual(saved().token, { access: "access-2", refresh: "refresh-2" });
  });

  // ── safety ───────────────────────────────────────────────────────────────
  const n = requests.length;
  const bad = await client.callTool({ name: "bookmark_transaction", arguments: { transactionId: "../../etc/passwd", confirm: true } });
  check("non-UUID id rejected before any API call", () => { assert.ok(bad.isError || /UUID/.test(text(bad))); assert.equal(requests.length, n); });
  const noNote = await client.callTool({ name: "set_transaction_note", arguments: { transactionId: TXN, confirm: true } });
  check("missing note argument rejected", () => assert.ok(noNote.isError || /note/.test(text(noNote))));
  check("no token ever appears in tool output", () => assert.ok(!/access-\d|refresh-\d/.test(preview + done)));

  console.log(`\nALL ${passed} CHECKS PASSED`);
} finally {
  await client.close();
  mock.close();
  fs.rmSync(xdg, { recursive: true, force: true });
}
