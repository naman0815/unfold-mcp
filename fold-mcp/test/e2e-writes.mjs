// End-to-end dry run of the native-TypeScript write tools, with NO real Fold calls:
//   MCP client -> fold-mcp (stdio) -> mock of api.fold.money
// Needs no Go binary. Run: npm run test:e2e
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import assert from "assert/strict";
import yaml from "js-yaml";
import { FOLD_CATEGORIES } from "../build/foldCategories.js";
import { resolveCategory } from "../build/categoryResolve.js";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER = "11111111-1111-1111-1111-111111111111";
const TXN = "22222222-2222-2222-2222-222222222222";

// ── mock Fold API with token expiry + rotation ───────────────────────────────
const requests = [];
const txn = { uuid: TXN, amount: 1178.82, type: "OUTGOING", narration: "CARD/AIRTEL PAYMENTS BANK",
  is_bookmarked: false, notes: null, excluded_from_cash_flow: false,
  category: { id: "e5f0f35e-716e-4557-a10f-fc6c18c253c4", subcategory_id: "69ece3ec-bce8-41d7-a87a-90768cfc8720" },
  merchant: { id: "5edc7109-965d-4b82-80fd-d5b5e5ee4a79", name: "AIRTEL PAYMENTS BANK", type: "f1" } };
const RAPIDO = { id: "c7de873c-83fb-409f-bddd-a276ae62c0d7", name: "Rapido", type: "fold" };
const AIRTEL = { id: "8009cab4-075c-492f-b6b8-4f77d0513bbc", name: "Airtel", type: "fold" };
const AIRTEL_PB = { id: "5edc7109-965d-4b82-80fd-d5b5e5ee4a79", name: "AIRTEL PAYMENTS BANK", type: "f1" };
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
    if (req.url.startsWith("/v1/merchants/?search=")) {
      const q = decodeURIComponent(req.url.split("search=")[1].split("&")[0]).toLowerCase();
      const all = [RAPIDO, AIRTEL, AIRTEL_PB].filter((m) => m.name.toLowerCase().includes(q));
      return res.end(JSON.stringify({ data: all }));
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
  check("all new tools registered", () => ["bookmark_transaction", "set_transaction_note", "set_cash_flow_exclusion", "list_fold_categories", "find_uncategorized_transactions", "get_merchant_category_map", "set_transaction_category", "set_transaction_merchant"].forEach((t) => assert.ok(tools.includes(t))));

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

  // ── categories (names -> real Fold ids) ──────────────────────────────────
  const transport = FOLD_CATEGORIES.find((c) => c.name === "Transport");
  const fuel = transport.subcategories.find((x) => x.name === "Fuel");
  check("taxonomy matches ids captured from the real app (Transport/Fuel)", () => {
    assert.equal(transport.id, "f181114a-e486-4860-acc5-d95822a9d73f");
    assert.equal(fuel.id, "35002b64-fd2f-44ca-bf0d-f9568f4051f5");
  });
  const cats = await client.callTool({ name: "list_fold_categories", arguments: { query: "fuel" } });
  check("list_fold_categories finds Transport via 'fuel'", () => assert.match(text(cats), /Transport \[OUTGOING\].*Fuel/));
  check("resolver uses txn type to pick the right 'Return'", () => {
    const out = FOLD_CATEGORIES.find((c) => c.name === "Return" && c.types.includes("OUTGOING"));
    const inc = FOLD_CATEGORIES.find((c) => c.name === "Return" && c.types.includes("INCOMING"));
    assert.notEqual(out.id, inc.id);
    assert.equal(resolveCategory("OUTGOING", "Return").category.id, out.id);
    assert.equal(resolveCategory("INCOMING", "Return").category.id, inc.id);
  });
  check("resolver rejects an unknown subcategory and lists options", () =>
    assert.throws(() => resolveCategory("OUTGOING", "Transport", "Spaceship"), /Options: .*Fuel/));
  check("resolver requires a subcategory when there are several", () =>
    assert.throws(() => resolveCategory("OUTGOING", "Transport"), /needs a subcategory/));

  const patchesBefore = patches().length;
  const catPreview = text(await client.callTool({ name: "set_transaction_category", arguments: { changes: [{ transactionId: TXN, category: "Transport", subcategory: "Fuel" }] } }));
  console.log("--- category preview ---\n" + catPreview + "\n");
  check("category preview shows old -> new names and writes nothing", () => {
    assert.match(catPreview, /PREVIEW ONLY/);
    assert.match(catPreview, /Bill \/ Internet → Transport \/ Fuel/);
    assert.equal(patches().length, patchesBefore);
  });
  const badBatch = text(await client.callTool({ name: "set_transaction_category", arguments: { confirm: true, changes: [
    { transactionId: TXN, category: "Transport", subcategory: "Fuel" }, { transactionId: TXN.replace(/2/g, "3"), category: "Transport", subcategory: "Fuel" }] } }));
  check("a batch with any invalid item applies NOTHING", () => { assert.match(badBatch, /No changes were made/); assert.equal(patches().length, patchesBefore); });
  const catDone = text(await client.callTool({ name: "set_transaction_category", arguments: { confirm: true, changes: [{ transactionId: TXN, category: "transport", subcategory: "fuel" }] } }));
  check("category confirm sends the exact captured body shape", () => {
    assert.equal(patches().length, patchesBefore + 1);
    assert.equal(patches().at(-1).body, JSON.stringify({ category: { id: transport.id, subcategory_id: fuel.id } }));
    assert.match(catDone, /^Done: 1 updated/);
  });
  const again = text(await client.callTool({ name: "set_transaction_category", arguments: { confirm: true, changes: [{ transactionId: TXN, category: "Transport", subcategory: "Fuel" }] } }));
  check("re-applying the same category is a no-op", () => { assert.match(again, /already set/); assert.equal(patches().length, patchesBefore + 1); });

  // ── merchant ─────────────────────────────────────────────────────────────
  const pBefore = patches().length;
  const amb = text(await client.callTool({ name: "set_transaction_merchant", arguments: { transactionId: TXN, merchant: "Airte", confirm: true } }));
  check("ambiguous merchant is NOT written; candidates + ids are listed", () => {
    assert.match(amb, /Several merchants match/); assert.match(amb, new RegExp(AIRTEL.id)); assert.equal(patches().length, pBefore);
  });
  const pick = text(await client.callTool({ name: "set_transaction_merchant", arguments: { transactionId: TXN, merchant: "Airte", merchantId: AIRTEL.id, confirm: true } }));
  check("picking a merchantId writes the captured body shape", () => {
    assert.equal(patches().at(-1).body, JSON.stringify({ merchant: { id: AIRTEL.id, name: "Airtel", type: "fold" } }));
    assert.match(pick, /^Done/);
  });
  await client.callTool({ name: "set_transaction_merchant", arguments: { transactionId: TXN, merchant: "Rapido", confirm: true } });
  check("unique match (Rapido) is auto-selected", () => assert.equal(patches().at(-1).body, JSON.stringify({ merchant: RAPIDO })));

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
