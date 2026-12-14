// End-to-end dry run of the bookmark write path, with NO real Fold calls:
//   MCP client -> fold-mcp (stdio) -> unfold_patched CLI -> local mock of api.fold.money
// Run: npm run build && node test/e2e-bookmark.mjs   (needs ../unfold_patched built)
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import assert from "assert/strict";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const USER = "11111111-1111-1111-1111-111111111111";
const TXN = "22222222-2222-2222-2222-222222222222";

// ── mock Fold API ────────────────────────────────────────────────────────────
const requests = [];
let bookmarked = false;
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    requests.push({ method: req.method, path: req.url, body });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/auth/tokens/refresh") {
      return res.end(JSON.stringify({ data: { access_token: "a", refresh_token: "r" } }));
    }
    if (req.url === `/v3/users/${USER}/transactions/${TXN}`) {
      if (req.method === "PATCH") bookmarked = JSON.parse(body).is_bookmarked;
      return res.end(JSON.stringify({ data: { uuid: TXN, amount: 1178.82, type: "OUTGOING",
        narration: "CARD/AIRTEL PAYMENTS BANK", is_bookmarked: bookmarked }, error: null }));
    }
    res.statusCode = 404; res.end("{}");
  });
});
await new Promise((r) => mock.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${mock.address().port}`;

// ── isolated CLI config (never touches a real ~/.config/unfold) ──────────────
const xdg = fs.mkdtempSync(path.join(os.tmpdir(), "fold-e2e-"));
fs.mkdirSync(path.join(xdg, "unfold"));
fs.writeFileSync(path.join(xdg, "unfold", "config.yaml"),
  `device_hash: test-device\ntoken:\n  access: x\n  refresh: y\nfold_user:\n  uuid: ${USER}\n`);

const client = new Client({ name: "e2e", version: "0" });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: [path.resolve(here, "..", "build", "index.js")],
  env: { ...process.env, XDG_CONFIG_HOME: xdg, UNFOLD_API_BASE: base, MCP_TRANSPORT: "stdio" },
}));

const text = (r) => r.content.map((c) => c.text).join("\n");
const writes = () => requests.filter((r) => r.method === "PATCH");
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

try {
  const tools = (await client.listTools()).tools.map((t) => t.name);
  check("tool is registered", () => assert.ok(tools.includes("bookmark_transaction")));

  // 1. preview (no confirm): must NOT write
  const preview = text(await client.callTool({ name: "bookmark_transaction", arguments: { transactionId: TXN } }));
  console.log("\n--- preview ---\n" + preview + "\n");
  check("preview says nothing changed", () => assert.match(preview, /PREVIEW ONLY/));
  check("preview sent zero PATCH requests", () => assert.equal(writes().length, 0));

  // 2. confirm: must PATCH exactly the captured body
  const done = text(await client.callTool({ name: "bookmark_transaction", arguments: { transactionId: TXN, confirm: true } }));
  console.log("--- confirmed ---\n" + done + "\n");
  check("exactly one PATCH sent", () => assert.equal(writes().length, 1));
  check("PATCH path matches captured app request", () => assert.equal(writes()[0].path, `/v3/users/${USER}/transactions/${TXN}`));
  check("PATCH body matches captured app request", () => assert.equal(writes()[0].body, '{"is_bookmarked":true}'));
  check("result reports false -> true", () => assert.match(done, /Done.*\n.*false → true/s));

  // 3. idempotent: already bookmarked -> no second write
  await client.callTool({ name: "bookmark_transaction", arguments: { transactionId: TXN, confirm: true } });
  check("re-bookmarking is a no-op (no extra PATCH)", () => assert.equal(writes().length, 1));

  // 4. un-bookmark
  await client.callTool({ name: "bookmark_transaction", arguments: { transactionId: TXN, bookmarked: false, confirm: true } });
  check("un-bookmark sends is_bookmarked:false", () => assert.equal(writes()[1].body, '{"is_bookmarked":false}'));

  // 5. input validation: junk id never reaches the CLI/API
  const before = requests.length;
  const bad = await client.callTool({ name: "bookmark_transaction", arguments: { transactionId: "../../etc/passwd", confirm: true } });
  check("non-UUID id is rejected", () => assert.ok(bad.isError || /UUID/.test(text(bad))));
  check("rejected id made no API calls", () => assert.equal(requests.length, before));

  console.log(`\nALL ${passed} CHECKS PASSED`);
} finally {
  await client.close();
  mock.close();
  fs.rmSync(xdg, { recursive: true, force: true });
}
