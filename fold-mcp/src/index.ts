import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  isInitializeRequest,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import express from "express";

import { fileURLToPath } from "url";
import { runQuery, runQueryManual, runFtsQuery, rebuildFtsIfStale, withAccount, init as initStorage, backend } from "./storage/index.js";
import * as accounts from "./accounts.js";
import { INVESTMENT_TOOL_NAMES, buildInvestmentsToolResult } from "./investments.js";
import { checkForUpdates } from "./updateCheck.js";
import { FOLD_CATEGORIES } from "./foldCategories.js";
import { resolveCategory, describeCategory } from "./categoryResolve.js";
import { config } from "./config.js";
import { TursoOAuthProvider, recentErrors } from "./oauth/store.js";

// ─── Paths ───────────────────────────────────────────────────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const cliDir  = path.resolve(__dirname, "..", "..");

function toFtsQuery(q: string): string {
  if (/["*]|\b(?:AND|OR|NOT)\b/.test(q)) return q;
  return q.trim().split(/\s+/).filter(Boolean).map((w) => `${w}*`).join(" ");
}

// ─── Merchant name normalisation ─────────────────────────────────────────────
const MERCHANT_OVERRIDES: Record<string, string> = {
  "SWIGGY": "Swiggy", "ZOMATO": "Zomato", "BLINKIT": "Blinkit",
  "ZEPTO": "Zepto", "BIGBASKET": "BigBasket", "DUNZO": "Dunzo",
  "AMAZON": "Amazon", "FLIPKART": "Flipkart", "MYNTRA": "Myntra",
  "AJIO": "AJIO", "NYKAA": "Nykaa", "MEESHO": "Meesho",
  "NETFLIX": "Netflix", "SPOTIFY": "Spotify", "YOUTUBE": "YouTube",
  "HOTSTAR": "Hotstar", "BOOKMYSHOW": "BookMyShow",
  "UBER": "Uber", "OLA": "Ola", "RAPIDO": "Rapido",
  "PHONEPE": "PhonePe", "PAYTM": "Paytm", "GPAY": "Google Pay",
  "GOOGLE PAY": "Google Pay", "CRED": "CRED",
  "ZERODHA": "Zerodha", "GROWW": "Groww", "UPSTOX": "Upstox",
  "HDFC BANK": "HDFC Bank", "ICICI BANK": "ICICI Bank",
  "AXIS BANK": "Axis Bank", "SBI YONO": "SBI (YONO)",
  "KOTAK MAHINDRA": "Kotak Bank", "INDUSIND BANK": "IndusInd Bank",
  "AIRTEL": "Airtel", "JIO": "Jio", "VODAFONE": "Vodafone",
  "IRCTC": "IRCTC", "MAKEMYTRIP": "MakeMyTrip", "REDBUS": "redBus",
};

function cleanMerchant(name: string): string {
  if (!name) return name;
  const trimmed = name.trim();
  const upper   = trimmed.toUpperCase();

  // Exact override
  if (MERCHANT_OVERRIDES[upper]) return MERCHANT_OVERRIDES[upper];

  // Prefix override (e.g. "SWIGGY INSTAMART" → "Swiggy Instamart")
  for (const [key, val] of Object.entries(MERCHANT_OVERRIDES)) {
    if (upper.startsWith(key + " ") || upper.startsWith(key + "_")) {
      const suffix = trimmed.slice(key.length);
      const cleanSuffix = /^[A-Z0-9 _]+$/.test(suffix.trim())
        ? suffix.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
        : suffix;
      return val + cleanSuffix;
    }
  }

  // Strip legal suffixes
  let out = trimmed
    .replace(/\s+PRIVATE\s+LIMITED$/i, "")
    .replace(/\s+PVT\.?\s*LTD\.?$/i, "")
    .replace(/\s+LIMITED$/i, "")
    .trim();

  // Title-case if still entirely uppercase and longer than 3 chars
  if (out.length > 3 && /^[A-Z0-9 ]+$/.test(out)) {
    out = out.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  }

  return out;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function truncate(s: string, max = 40): string {
  return s.length > max ? s.slice(0, max) + "…" : s;
}

/** Resolves a CSV export's outputPath, rejecting anything that would escape ~/Downloads. */
function resolveExportPath(requested: string | undefined, defaultPath: string): string {
  const base = path.resolve(os.homedir(), "Downloads");
  const candidate = requested ? path.resolve(base, requested) : defaultPath;
  const resolved = path.resolve(candidate);
  const rel = path.relative(base, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(
      `outputPath must resolve inside ${base}. Provide a filename or a relative path under Downloads, not an absolute path or one containing "..".`
    );
  }
  return resolved;
}

function fmtAmount(n: number): string {
  return "₹" + Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 0 });
}

function parseTags(raw: string | null): string[] {
  if (!raw || raw === "null") return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function formatTransaction(t: any): string {
  const tags = parseTags(t.tags);
  const tagsStr = tags.length > 0 ? ` | tags: [${tags.join(", ")}]` : "";
  const merchantRaw = t.merchant || t.narration || "Unknown";
  const merchant = truncate(cleanMerchant(merchantRaw));
  const category = categorize(t.category, merchantRaw);
  const sign = t.type === "INCOMING" ? "+" : "-";
  const modeStr = t.mode ? ` | ${t.mode}` : "";
  const accountStr = t.account ? ` | ${truncate(t.account, 15)}` : "";
  return `${(t.timestamp as string).slice(0, 10)} | ${sign}${fmtAmount(t.amount)} | ${merchant}${accountStr}${modeStr} | ${category}${tagsStr} [ID: ${t.uuid}]`;
}

// ─── Background-sync keep-alive (HTTP transport only) ────────────────────────
// sync_fold_data intentionally doesn't await its background sync (see below), so
// the MCP response returns immediately — but on Render's free tier, inactivity
// (no inbound HTTP traffic) can spin the instance down mid-sync, silently killing
// it. Self-pinging /healthz while a sync is in flight counts as inbound traffic
// and keeps the instance alive for the duration; it's a no-op on stdio (local-mcp
// doesn't have this deployment risk at all).
let activeSyncCount = 0;
let keepAliveTimer: NodeJS.Timeout | null = null;

function startKeepAliveIfNeeded(): void {
  activeSyncCount++;
  if (keepAliveTimer || process.env.MCP_TRANSPORT !== "http") return;
  keepAliveTimer = setInterval(() => {
    fetch(`http://127.0.0.1:${config.port}/healthz`).catch(() => {});
  }, 4 * 60 * 1000); // well under Render's ~15-min inactivity window
}

function stopKeepAliveIfDone(): void {
  activeSyncCount = Math.max(0, activeSyncCount - 1);
  if (activeSyncCount === 0 && keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

/** Run a single unfold_patched sync for [from, to] (accounts.runSync handles the backend-specific write). */
async function runBatch(accountId: string, from: string, to: string): Promise<string> {
  const { synced } = await accounts.runSync(accountId, from, to);
  return `synced ${synced} row${synced === 1 ? "" : "s"}`;
}

/**
 * Split [startDate, endDate] into yearly windows.
 */
function yearlyBatches(startDate: string, endDate: string): { from: string; to: string }[] {
  const batches: { from: string; to: string }[] = [];
  const startYear = new Date(startDate + "T00:00:00Z").getUTCFullYear();
  const endYear   = new Date(endDate   + "T00:00:00Z").getUTCFullYear();
  for (let year = startYear; year <= endYear; year++) {
    const from = year === startYear ? startDate : `${year}-01-01`;
    const to   = year === endYear   ? endDate   : `${year}-12-31`;
    batches.push({ from, to });
  }
  return batches;
}

/**
 * Run batches concurrently (against one Fold account) with a max concurrency limit.
 * Results are passed to onResult with their original index so callers
 * can reconstruct chronological order regardless of completion order.
 */
async function runBatchesConcurrent(
  accountId: string,
  batches: { from: string; to: string }[],
  concurrency: number,
  onResult: (index: number, from: string, to: string, result: string | Error) => void
): Promise<void> {
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < batches.length) {
      const idx = nextIdx++;
      const { from, to } = batches[idx];
      try {
        const result = await runBatch(accountId, from, to);
        onResult(idx, from, to, result);
      } catch (err: any) {
        onResult(idx, from, to, err instanceof Error ? err : new Error(String(err)));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
}

// ─── Merchant categorisation ──────────────────────────────────────────────────
const CATEGORY_ID_MAP: Record<string, string> = {
  "07ef4989-6002-4fe2-98d8-c2a6429904e8": "Health & Fitness",
  "08d63a76-6e11-4467-854e-5a081fd51097": "Groceries",
  "0b55293c-5b8d-48e4-91be-4312b87dd714": "Food & Drinks",
  "247e3e5d-59bf-4bf8-82ff-c152569893ea": "Self Transfer",
  "255b80bb-96c7-4254-be68-8b80dd1fc473": "Refunds",
  "2ca04e4b-45e8-4e06-8029-9b1eeb35fc44": "Medical",
  "2f20c891-b2d4-4a1b-b3aa-d02c0deffb02": "Loans / EMIs",
  "3cf94230-f5bf-4aa7-a3f0-bb0c4453413f": "Transfer / People",
  "3d3a06cc-92cb-4d88-b9c9-4ce53de25c17": "Transfer / People",
  "46a9a71e-388e-418e-a13b-cc7d140f29b8": "Investments",
  "46ab2657-0e00-40cf-af5d-5d65e4e58152": "Transfer / People",
  "478baaf7-fe5d-4f96-ba96-f5e570782886": "Donations",
  "54b06ae4-b19e-402e-9940-af8b2fec6a3d": "Investments",
  "6176feae-21c5-4874-9d9a-908a257e0ede": "Transfer / People",
  "6c41313d-82ed-4333-9329-ac75551e79c5": "Shopping",
  "6e7a92ec-2798-408e-b164-6283d63a1ca9": "Entertainment",
  "7505b993-d7fc-4461-9dc9-85c027a367ae": "Transfer / People",
  "80b59092-aa0b-4b55-b136-4e7c8c68a31f": "Credit Card Bill",
  "8281a1f2-df95-4299-97cc-c93b1e0a65ee": "Transfer / People",
  "a1ff63ba-1712-4753-a558-2a051c94e709": "Subscriptions",
  "a4303fd3-a231-44fe-aae3-47561855689e": "Shopping",
  "a4ec128f-b01f-4a86-98f2-156c8b2b6071": "Investments",
  "a9c18a13-2b0a-4006-847a-83e16045870c": "Self Transfer",
  "b3f7d021-7853-4ebd-836c-769f3f5539f0": "Transfer / People",
  "cbfad38c-afc8-49d3-b689-7171767df0d6": "Salary",
  "e5f0f35e-716e-4557-a10f-fc6c18c253c4": "Bills & Utilities",
  "e893b723-228f-4732-8c54-929f967e9364": "Interest / Returns",
  "ea8d1a84-e017-4d28-8f98-9e2b0f752936": "Transport & Services",
  "eeec0a99-9940-4361-92f6-12852fc8a051": "Bank Charges",
  "f181114a-e486-4860-acc5-d95822a9d73f": "Transport & Fuel",
  "f22d1ec8-5cc7-4b4e-b0d3-4193e757f52d": "Cashback / Rewards",
  "f26aa519-14ba-47dc-a07e-7a6ff7a8dc1f": "Entertainment",
  "f2d5dcf1-0c54-4f8d-957a-ae9b63e458f1": "Transfer / People",
  "f48dec4d-6f58-44ae-b6df-c34dfc1d6c83": "Transfer / People"
};

const SMART_OVERRIDES: Record<string, string> = {
  "swiggy": "Food Delivery",
  "zomato": "Food Delivery",
  "blinkit": "Groceries",
  "zepto": "Groceries",
  "bigbasket": "Groceries",
  "blinkit commerce private limited": "Groceries",
  "freshco": "Groceries",
  "meat mart": "Groceries",
  "bmtc bus": "Public Transport",
  "rapido": "Cabs & Autos",
  "uber": "Cabs & Autos",
  "autorickshaw": "Cabs & Autos",
  "ksrtc ban": "Travel",
  "amazon": "Online Shopping",
  "flipkart": "Online Shopping",
  "ikea": "Furniture & Home",
  "decathlon": "Sports & Fitness",
  "bookmyshow": "Entertainment",
  "youtube": "Subscriptions",
  "apple": "Subscriptions",
  "apple services": "Subscriptions",
  "rentomojo": "Rent",
  "reliance jio": "Telecom",
  "airtel payments bank": "Telecom",
  "lazypay": "Credit Card Bill",
  "gokiwi tech private": "Credit Card Bill",
  "groww": "Investments",
  "indian clearing corporation limited": "Investments",
  "canara bank": "Self Transfer",
  "hdfc bank": "Self Transfer",
};

const CATEGORY_KEYWORDS_FALLBACK: { category: string; keywords: string[] }[] = [
  { category: "Food Delivery",    keywords: ["swiggy", "zomato"] },
  { category: "Quick Commerce",   keywords: ["blinkit", "zepto", "dunzo", "instamart", "bigbasket", "grofers"] },
  { category: "Transport",        keywords: ["uber", "ola", "rapido", "metro"] },
  { category: "Travel",           keywords: ["irctc", "redbus", "makemytrip", "goibibo", "yatra", "cleartrip", "indigo", "spicejet", "air india", "easemytrip", "airasia", "vistara"] },
  { category: "Entertainment",    keywords: ["netflix", "hotstar", "amazon prime", "spotify", "youtube", "pvr", "inox", "bookmyshow", "disney", "jiocinema"] },
  { category: "Telecom",          keywords: ["airtel", "jio", "vodafone", " vi ", "bsnl", "act broadband"] },
  { category: "Shopping",         keywords: ["amazon", "flipkart", "myntra", "ajio", "nykaa", "meesho", "tatacliq", "snapdeal"] },
  { category: "Health & Fitness", keywords: ["apollo", "1mg", "practo", "netmeds", "medplus", "cult.fit", "gym"] },
  { category: "Investing",        keywords: ["zerodha", "groww", "upstox", "smallcase", "kuvera", "paytm money"] },
  { category: "Education",        keywords: ["udemy", "coursera", "unacademy", "byju", "vedantu", "duolingo"] },
  { category: "Fuel",             keywords: ["petrol", "bpcl", "hpcl", "iocl", "nayara"] },
  { category: "Utilities",        keywords: ["electricity", "water bill", "bescom", "tata power", "adani electricity", "mahanagar gas"] },
];

function categorize(categoryId: string | null | undefined, merchant: string): string {
  const clean = cleanMerchant(merchant).toLowerCase();
  
  // 1. Smart Overrides (Exact match first)
  if (SMART_OVERRIDES[clean]) {
    return SMART_OVERRIDES[clean];
  }

  // 2. Smart Overrides (Partial match)
  for (const [key, value] of Object.entries(SMART_OVERRIDES)) {
    if (clean.includes(key)) {
       return value;
    }
  }

  // 3. Fold UUID Native Category
  if (categoryId && CATEGORY_ID_MAP[categoryId]) {
    return CATEGORY_ID_MAP[categoryId];
  }
  
  // 4. Legacy Keyword Fallback
  for (const { category, keywords } of CATEGORY_KEYWORDS_FALLBACK) {
    if (keywords.some((k) => clean.includes(k))) return category;
  }
  return "Other";
}

// ─── Tool Schemas ─────────────────────────────────────────────────────────────
const GET_RECENT_TRANSACTIONS_TOOL: Tool = {
  name: "get_recent_transactions",
  description: "Get the most recent transactions from the user's Fold account.",
  inputSchema: {
    type: "object",
    properties: {
      limit: { type: "number", description: "Number of transactions to retrieve (max 500).", default: 20 }
    }
  }
};

const SEARCH_TRANSACTIONS_TOOL: Tool = {
  name: "search_transactions",
  description: "Search transactions by merchant, narration, summary description, exact tag, date range, amount range, payment mode, or type.",
  inputSchema: {
    type: "object",
    properties: {
      query:     { type: "string", description: "Text search on merchant name (LIKE match)." },
      narration: { type: "string", description: "Text search on raw bank narration (LIKE match)." },
      summary:   { type: "string", description: "Text search on the natural-language transaction summary (e.g. 'transferred ₹500 to Zepto'). Catches things merchant search misses." },
      tag:       { type: "string", description: "Exact tag match (e.g. 'food'). Uses proper JSON array lookup — more reliable than query for tags." },
      startDate: { type: "string", description: "Filter from this date (YYYY-MM-DD)." },
      endDate:   { type: "string", description: "Filter to this date (YYYY-MM-DD)." },
      type:      { type: "string", description: "Filter by type: INCOMING or OUTGOING." },
      mode:      { type: "string", description: "Filter by payment mode: CARD, OTHERS, UPI, NEFT, etc." },
      minAmount: { type: "number", description: "Minimum transaction amount (absolute value, in ₹)." },
      maxAmount: { type: "number", description: "Maximum transaction amount (absolute value, in ₹)." },
      limit:     { type: "number", description: "Number of results.", default: 50 }
    }
  }
};

const GET_SPENDING_SUMMARY_TOOL: Tool = {
  name: "get_spending_summary",
  description: "Get a breakdown of income vs spending with top merchants and avg daily spend, optionally filtered by date range.",
  inputSchema: {
    type: "object",
    properties: {
      startDate:        { type: "string",  description: "Start date (YYYY-MM-DD). Defaults to 30 days ago." },
      endDate:          { type: "string",  description: "End date (YYYY-MM-DD). Defaults to today." },
      excludeTransfers: { type: "boolean", description: "Exclude internal transfers between your own accounts. Default false." }
    }
  }
};

const SYNC_FOLD_DATA_TOOL: Tool = {
  name: "sync_fold_data",
  description:
    "Sync Fold transactions into the local database. Splits the range into yearly batches and runs up to 3 in parallel (~3x faster than sequential). " +
    "Each batch takes ~10s. To sync all history set startDate to your earliest Fold usage (e.g. '2023-01-01') and endDate to today. " +
    "If a batch fails (e.g. expired token), remaining batches continue and failures are reported.",
  inputSchema: {
    type: "object",
    properties: {
      startDate: { type: "string", description: "Start of sync range (YYYY-MM-DD). Defaults to 30 days ago." },
      endDate:   { type: "string", description: "End of sync range (YYYY-MM-DD). Defaults to today." }
    }
  }
};

const GET_SYNC_STATUS_TOOL: Tool = {
  name: "get_sync_status",
  description: "Check local database freshness: total transactions, date range, and most recent transaction. Call this before querying to confirm data is up to date.",
  inputSchema: { type: "object", properties: {} }
};

const GET_MERCHANT_SUMMARY_TOOL: Tool = {
  name: "get_merchant_summary",
  description: "Get top merchants by total spend or transaction frequency, optionally filtered by date range.",
  inputSchema: {
    type: "object",
    properties: {
      startDate:        { type: "string",  description: "Start date (YYYY-MM-DD). Defaults to 30 days ago." },
      endDate:          { type: "string",  description: "End date (YYYY-MM-DD). Defaults to today." },
      limit:            { type: "number",  description: "Number of top merchants to return (max 50).", default: 10 },
      sortBy:           { type: "string",  description: "Sort by 'amount' (total spend, default) or 'count' (frequency)." },
      excludeTransfers: { type: "boolean", description: "Exclude internal transfers between your own accounts. Default false." }
    }
  }
};

const GET_MONTHLY_TREND_TOOL: Tool = {
  name: "get_monthly_trend",
  description: "Get month-by-month income and spending totals with net cash flow. Useful for identifying spending patterns and trends.",
  inputSchema: {
    type: "object",
    properties: {
      startDate:        { type: "string",  description: "Start date (YYYY-MM-DD). Defaults to 12 months ago." },
      endDate:          { type: "string",  description: "End date (YYYY-MM-DD). Defaults to today." },
      excludeTransfers: { type: "boolean", description: "Exclude internal transfers between your own accounts. Default false." }
    }
  }
};

const GET_BALANCE_HISTORY_TOOL: Tool = {
  name: "get_balance_history",
  description: "Get average, min, and max account balance by month. Shows financial trajectory over time.",
  inputSchema: {
    type: "object",
    properties: {
      startDate: { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 12 months ago." },
      endDate:   { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." }
    }
  }
};

const GET_SPENDING_BY_MODE_TOOL: Tool = {
  name: "get_spending_by_mode",
  description: "Get spending and income breakdown by payment mode (CARD, UPI, NEFT, OTHERS, etc.), optionally filtered by date range.",
  inputSchema: {
    type: "object",
    properties: {
      startDate: { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 30 days ago." },
      endDate:   { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." }
    }
  }
};

const WRITE_WARNING = "WRITE TOOL — changes your real Fold account. Safe by default: without confirm=true it only previews (nothing is written). Show the preview to the user and only call again with confirm=true after they agree.";

const BOOKMARK_TRANSACTION_TOOL: Tool = {
  name: "bookmark_transaction",
  description: `Bookmark (or un-bookmark) one transaction. ${WRITE_WARNING}`,
  inputSchema: {
    type: "object",
    required: ["transactionId"],
    properties: {
      transactionId: { type: "string", description: "The transaction UUID (shown as [ID: …] in transaction listings)." },
      confirm:       { type: "boolean", description: "Must be true to actually write to Fold. Omit/false = preview only.", default: false },
      bookmarked: { type: "boolean", description: "true = add bookmark (default), false = remove it.", default: true }
    }
  }
};

const SET_TRANSACTION_NOTE_TOOL: Tool = {
  name: "set_transaction_note",
  description: `Set (or clear, with an empty string) the note on one transaction. ${WRITE_WARNING}`,
  inputSchema: {
    type: "object",
    required: ["transactionId", "note"],
    properties: {
      transactionId: { type: "string", description: "The transaction UUID (shown as [ID: …] in transaction listings)." },
      confirm:       { type: "boolean", description: "Must be true to actually write to Fold. Omit/false = preview only.", default: false },
      note: { type: "string", description: "The note text (max 1000 chars). Empty string clears the note." }
    }
  }
};

const SET_CASH_FLOW_EXCLUSION_TOOL: Tool = {
  name: "set_cash_flow_exclusion",
  description: `Exclude (or include again) one transaction from cash-flow totals in Fold. ${WRITE_WARNING}`,
  inputSchema: {
    type: "object",
    required: ["transactionId", "excluded"],
    properties: {
      transactionId: { type: "string", description: "The transaction UUID (shown as [ID: …] in transaction listings)." },
      confirm:       { type: "boolean", description: "Must be true to actually write to Fold. Omit/false = preview only.", default: false },
      excluded: { type: "boolean", description: "true = exclude from cash flow, false = include again." }
    }
  }
};

const LIST_FOLD_CATEGORIES_TOOL: Tool = {
  name: "list_fold_categories",
  description: "List Fold's real categories and subcategories (the only valid names for set_transaction_category). Read-only.",
  inputSchema: {
    type: "object",
    properties: {
      type:  { type: "string", enum: ["OUTGOING", "INCOMING"], description: "Only categories usable for spending (OUTGOING) or income (INCOMING). Omit for all." },
      query: { type: "string", description: "Only categories or subcategories containing this text, e.g. 'fuel'." }
    }
  }
};

const FIND_UNCATEGORIZED_TOOL: Tool = {
  name: "find_uncategorized_transactions",
  description: "Find transactions that still need a category (no category, or the catch-all 'Misc.'), biggest first, with a suggestion based on how the same merchant was categorised before. Uses the synced local copy — run sync_fold_data first if it may be stale. Read-only. Use this to interview the user about their spending, then apply answers with set_transaction_category.",
  inputSchema: {
    type: "object",
    properties: {
      startDate: { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 90 days ago." },
      endDate:   { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." },
      type:      { type: "string", enum: ["OUTGOING", "INCOMING"], description: "Only spending or only income. Omit for both." },
      minAmount: { type: "number", description: "Ignore transactions smaller than this amount (₹)." },
      limit:     { type: "number", description: "How many to return (max 50). Default 15.", default: 15 }
    }
  }
};

const SET_TRANSACTION_CATEGORY_TOOL: Tool = {
  name: "set_transaction_category",
  description: `Set the category and subcategory of one or more transactions (up to 25 at once), using Fold's real category names (see list_fold_categories). ${WRITE_WARNING} All names are validated first; if any change is invalid, nothing is applied.`,
  inputSchema: {
    type: "object",
    required: ["changes"],
    properties: {
      changes: {
        type: "array", minItems: 1, maxItems: 25,
        items: {
          type: "object",
          required: ["transactionId"],
          properties: {
            transactionId: { type: "string", description: "The transaction UUID (the [ID: …] in listings)." },
            category:      { type: "string", description: "Fold category name, e.g. 'Transport'." },
            subcategory:   { type: "string", description: "Fold subcategory name, e.g. 'Fuel'. Required unless the category has only one." }
          }
        }
      },
      confirm: { type: "boolean", description: "Must be true to actually write to Fold. Omit/false = preview only.", default: false }
    }
  }
};

const SET_TRANSACTION_MERCHANT_TOOL: Tool = {
  name: "set_transaction_merchant",
  description: `Change the merchant of one transaction to a merchant from Fold's directory. ${WRITE_WARNING} If the search text matches several merchants, the preview lists them; call again with merchantId to pick one.`,
  inputSchema: {
    type: "object",
    required: ["transactionId", "merchant"],
    properties: {
      transactionId: { type: "string", description: "The transaction UUID (the [ID: …] in listings)." },
      merchant:      { type: "string", description: "Merchant name to search for, e.g. 'Rapido'." },
      merchantId:    { type: "string", description: "Merchant id from a previous preview, to pick between several matches." },
      confirm:       { type: "boolean", description: "Must be true to actually write to Fold. Omit/false = preview only.", default: false }
    }
  }
};

const GET_MERCHANT_CATEGORY_MAP_TOOL: Tool = {
  name: "get_merchant_category_map",
  description: "Show, for every merchant in the user's synced history, which Fold categories they have actually used for it, with counts and a confidence level (high / medium / low-data / CONFLICT), plus how many still-uncategorised transactions each merchant has. Read-only. Use it to review the merchant→category rules together with the user BEFORE bulk-tagging; merchants marked CONFLICT should be asked about, not auto-tagged. Uses the synced local copy — run sync_fold_data first if it may be stale.",
  inputSchema: {
    type: "object",
    properties: {
      view:  { type: "string", enum: ["rules", "conflicts", "all"], description: "rules (default) = merchants that have a clear usual category AND uncategorised transactions waiting; conflicts = merchants used with several categories; all = everything." },
      query: { type: "string", description: "Only merchants whose name contains this text." },
      type:  { type: "string", enum: ["OUTGOING", "INCOMING"], description: "Only spending or only income." },
      limit: { type: "number", description: "How many merchants to show (max 60). Default 25.", default: 25 }
    }
  }
};

const CHECK_FOR_UPDATES_TOOL: Tool = {
  name: "check_for_updates",
  description: "Check if a newer version of fold-mcp is available on GitHub. Fetches from remote and reports how many commits behind you are, with the exact command to update.",
  inputSchema: { type: "object", properties: {} }
};

const GET_WEEKLY_DIGEST_TOOL: Tool = {
  name: "get_weekly_digest",
  description: "7-day spending summary designed for a weekly check-in. Shows total vs your rolling 3-week average, day-by-day breakdown, top merchants, and flags any unusual charges.",
  inputSchema: {
    type: "object",
    properties: {
      weeksBack: { type: "number", description: "Which week to summarize: 0 = last 7 days, 1 = the week before that, etc. Default 0.", default: 0 }
    }
  }
};

const GET_TAX_YEAR_REPORT_TOOL: Tool = {
  name: "get_tax_year_report",
  description: "Full income and spending report for an Indian financial year (April 1 – March 31). Useful for tax filing or year-end review.",
  inputSchema: {
    type: "object",
    properties: {
      year: { type: "number", description: "The year the FY starts (e.g. 2024 for FY 2024-25). Defaults to the current or most recently completed FY." }
    }
  }
};

const GET_UNUSUAL_TRANSACTIONS_TOOL: Tool = {
  name: "get_unusual_transactions",
  description: "Find transactions that are unusually large compared to your normal spend at that merchant. Helps catch unexpected charges or billing errors.",
  inputSchema: {
    type: "object",
    properties: {
      startDate:  { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 90 days ago." },
      endDate:    { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." },
      multiplier: { type: "number", description: "Flag transactions this many times above the merchant average. Default 2.5.", default: 2.5 },
      minHistory: { type: "number", description: "Minimum past transactions at the merchant needed to compare against. Default 3.", default: 3 },
      limit:      { type: "number", description: "Max results. Default 20.", default: 20 }
    }
  }
};

const GET_CATEGORY_BREAKDOWN_TOOL: Tool = {
  name: "get_category_breakdown",
  description: "Group spending into categories: Food Delivery, Transport, Shopping, Entertainment, etc. Gives a high-level picture of where your money goes.",
  inputSchema: {
    type: "object",
    properties: {
      startDate: { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 30 days ago." },
      endDate:   { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." }
    }
  }
};

const GET_SPENDING_STREAK_TOOL: Tool = {
  name: "get_spending_streak",
  description: "Track your current streak of days where you spent less than a daily threshold. Also shows your longest streak in the lookback window.",
  inputSchema: {
    type: "object",
    properties: {
      threshold: { type: "number", description: "Daily spending limit in ₹ to count as a 'good' day. Default 1000.", default: 1000 },
      lookback:  { type: "number", description: "Days to look back for the longest-streak calculation. Default 90.", default: 90 }
    }
  }
};

const GET_RECURRING_MERCHANTS_TOOL: Tool = {
  name: "get_recurring_merchants",
  description: "Find merchants you pay regularly month after month — subscriptions, habits, recurring bills. Shows how many months each appeared and your average spend.",
  inputSchema: {
    type: "object",
    properties: {
      startDate:  { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 12 months ago." },
      endDate:    { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." },
      minMonths:  { type: "number", description: "Minimum distinct months a merchant must appear to be listed. Default 3.", default: 3 },
      limit:      { type: "number", description: "Max results. Default 20.", default: 20 }
    }
  }
};

const COMPARE_PERIODS_TOOL: Tool = {
  name: "compare_periods",
  description: "Compare spending side-by-side across two date ranges. Shows income, spending, net, avg daily spend, and % change between periods.",
  inputSchema: {
    type: "object",
    properties: {
      period1Start:     { type: "string",  description: "Start of period 1 (YYYY-MM-DD). Defaults to first day of this month." },
      period1End:       { type: "string",  description: "End of period 1 (YYYY-MM-DD). Defaults to today." },
      period2Start:     { type: "string",  description: "Start of period 2 (YYYY-MM-DD). Defaults to first day of last month." },
      period2End:       { type: "string",  description: "End of period 2 (YYYY-MM-DD). Defaults to last day of last month." },
      excludeTransfers: { type: "boolean", description: "Exclude internal transfers. Default false." }
    }
  }
};

const GET_SPENDING_FORECAST_TOOL: Tool = {
  name: "get_spending_forecast",
  description: "Project where your spending will land by end of month, based on your pace so far. Compares to last month's actual.",
  inputSchema: {
    type: "object",
    properties: {
      excludeTransfers: { type: "boolean", description: "Exclude internal transfers from the forecast. Default false." }
    }
  }
};

const GET_ACCOUNT_BREAKDOWN_TOOL: Tool = {
  name: "get_account_breakdown",
  description: "Break down spending and income by bank account. You have 4 accounts — this shows which account does what.",
  inputSchema: {
    type: "object",
    properties: {
      startDate: { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 30 days ago." },
      endDate:   { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." }
    }
  }
};

const GET_DAY_OF_WEEK_PATTERNS_TOOL: Tool = {
  name: "get_day_of_week_patterns",
  description: "See which days of the week (or days of the month) you spend the most and least. Surfaces patterns like 'you spend 3x more on Saturdays' or 'salary-day spikes on the 1st'.",
  inputSchema: {
    type: "object",
    properties: {
      startDate: { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 90 days ago." },
      endDate:   { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." },
      groupBy:   { type: "string", description: "'weekday' (default) or 'monthday'." }
    }
  }
};

const FULL_TEXT_SEARCH_TOOL: Tool = {
  name: "full_text_search",
  description: "Fast full-text search across merchant name, bank narration, and the natural-language transaction summary. Supports partial words, multi-term queries, and boolean operators (AND, OR, NOT). Use this when you need to find a transaction by any word in its description — e.g. 'coffee', 'salary HDFC', 'zomato NOT swiggy'.",
  inputSchema: {
    type: "object",
    properties: {
      query:     { type: "string", description: "Search terms. Partial words are matched automatically (e.g. 'swi' matches 'Swiggy'). Use AND/OR/NOT for boolean logic. Use quotes for phrases." },
      startDate: { type: "string", description: "Filter results from this date (YYYY-MM-DD)." },
      endDate:   { type: "string", description: "Filter results to this date (YYYY-MM-DD)." },
      limit:     { type: "number", description: "Max results. Default 30.", default: 30 }
    },
    required: ["query"]
  }
};

const EXPORT_TRANSACTIONS_CSV_TOOL: Tool = {
  name: "export_transactions_csv",
  description: "Export transactions to a CSV file on disk. Same filters as search_transactions. Defaults to ~/Downloads/fold-export-YYYY-MM-DD.csv. Returns the file path and row count.",
  inputSchema: {
    type: "object",
    properties: {
      startDate:  { type: "string",  description: "Filter from this date (YYYY-MM-DD)." },
      endDate:    { type: "string",  description: "Filter to this date (YYYY-MM-DD)." },
      type:       { type: "string",  description: "INCOMING or OUTGOING." },
      mode:       { type: "string",  description: "CARD, UPI, NEFT, OTHERS, etc." },
      query:      { type: "string",  description: "Filter by merchant name (LIKE match)." },
      minAmount:  { type: "number",  description: "Minimum amount in ₹." },
      maxAmount:  { type: "number",  description: "Maximum amount in ₹." },
      outputPath: { type: "string",  description: "Full path for the CSV file. Defaults to ~/Downloads/fold-export-YYYY-MM-DD.csv." }
    }
  }
};

const GET_SAVINGS_RATE_TOOL: Tool = {
  name: "get_savings_rate",
  description: "Month-by-month savings rate: (income − spending) / income. Shows trend, rolling 3-month average, and flags negative-savings months. Useful for tracking financial health over time.",
  inputSchema: {
    type: "object",
    properties: {
      startDate:        { type: "string",  description: "Start date (YYYY-MM-DD). Defaults to 12 months ago." },
      endDate:          { type: "string",  description: "End date (YYYY-MM-DD). Defaults to today." },
      excludeTransfers: { type: "boolean", description: "Exclude internal transfers. Default false." }
    }
  }
};

// ─── Investment tools (mutual funds / stocks / EPF / NPS / PPF / FDs) ────────
const GET_INVESTMENTS_SUMMARY_TOOL: Tool = {
  name: "get_investments_summary",
  description: "One-shot net-worth view across all linked investments: mutual funds, stocks (demat), EPF, NPS, and fixed deposits.",
  inputSchema: { type: "object", properties: {} }
};

const GET_MUTUAL_FUNDS_TOOL: Tool = {
  name: "get_mutual_funds",
  description: "Per-scheme mutual fund holdings: units, current value, invested amount, gain/loss, and XIRR.",
  inputSchema: { type: "object", properties: {} }
};

const GET_STOCK_HOLDINGS_TOOL: Tool = {
  name: "get_stock_holdings",
  description: "Per-stock demat holdings: units, last traded price, and current value.",
  inputSchema: { type: "object", properties: {} }
};

const GET_EPF_BALANCE_TOOL: Tool = {
  name: "get_epf_balance",
  description: "Current EPF balance: UAN, employer/employee/pension share split, interest earned, and current interest rate.",
  inputSchema: { type: "object", properties: {} }
};

const GET_EPF_HISTORY_TOOL: Tool = {
  name: "get_epf_history",
  description: "Year-wise EPF contribution and interest history from the passbook.",
  inputSchema: { type: "object", properties: {} }
};

const GET_NPS_ACCOUNTS_TOOL: Tool = {
  name: "get_nps_accounts",
  description: "Linked National Pension System (NPS) accounts and their value.",
  inputSchema: { type: "object", properties: {} }
};

const GET_PPF_ACCOUNTS_TOOL: Tool = {
  name: "get_ppf_accounts",
  description: "Linked Public Provident Fund (PPF) accounts and their balance.",
  inputSchema: { type: "object", properties: {} }
};

const GET_FIXED_DEPOSITS_TOOL: Tool = {
  name: "get_fixed_deposits",
  description: "Active and archived fixed deposits: principal, maturity amount, and interest.",
  inputSchema: { type: "object", properties: {} }
};

const GET_NET_WORTH_TOOL: Tool = {
  name: "get_net_worth",
  description: "Total net worth (across all linked sources) and how it's changed over the last 30 days.",
  inputSchema: { type: "object", properties: {} }
};

const GET_MUTUAL_FUND_REFRESH_STATUS_TOOL: Tool = {
  name: "get_mutual_fund_refresh_status",
  description: "When your mutual fund holdings were last pulled from the RTA (CAMS/KFintech) and when you're next eligible to pull again (Fold enforces a 14-day free / 5-day Plus cooldown on this). Does not trigger a pull — eligibility check only. Note this is unrelated to NAV pricing, which updates automatically every day regardless.",
  inputSchema: { type: "object", properties: {} }
};

const EXPLAIN_MUTUAL_FUND_PERFORMANCE_TOOL: Tool = {
  name: "explain_mutual_fund_performance",
  description: "Beginner-friendly, per-scheme verdict on whether each mutual fund is beating or lagging its benchmark, over a chosen period. Flags the best and worst performer. Use this when the user doesn't know how to read fund performance numbers themselves.",
  inputSchema: {
    type: "object",
    properties: {
      period: { type: "string", description: "Comparison period: '6M', '1Y', '3Y', '5Y', or '10Y'. Defaults to '1Y'." }
    }
  }
};

const EXPLAIN_PORTFOLIO_HEALTH_TOOL: Tool = {
  name: "explain_portfolio_health",
  description: "Beginner-friendly read on overall portfolio health: concentration risk (too much in one AMC/stock), asset-class mix, and whether returns are beating benchmarks. Use this when the user asks something like 'is my portfolio doing well?' or 'how are my investments doing?'.",
  inputSchema: { type: "object", properties: {} }
};

// ─── Multi-account tools ──────────────────────────────────────────────────────
const LIST_FOLD_ACCOUNTS_TOOL: Tool = {
  name: "list_fold_accounts",
  description: "List every Fold account linked to this server, showing which one is active and when each last synced.",
  inputSchema: { type: "object", properties: {} }
};

const ADD_FOLD_ACCOUNT_TOOL: Tool = {
  name: "add_fold_account",
  description: "Link a new Fold account: creates the account record and sends an OTP to the given phone number. Follow up with verify_fold_account_otp once you have the code.",
  inputSchema: {
    type: "object",
    properties: {
      label: { type: "string", description: "A short name for this account, e.g. 'Dad' or 'Personal'." },
      phone: { type: "string", description: "The phone number associated with the Fold account (without +91 prefix)." }
    },
    required: ["label", "phone"]
  }
};

const VERIFY_FOLD_ACCOUNT_OTP_TOOL: Tool = {
  name: "verify_fold_account_otp",
  description: "Complete linking a Fold account by submitting the OTP received via SMS after calling add_fold_account.",
  inputSchema: {
    type: "object",
    properties: {
      accountId: { type: "string", description: "The account id returned by add_fold_account." },
      otp:       { type: "string", description: "The OTP code received via SMS." }
    },
    required: ["accountId", "otp"]
  }
};

const SET_ACTIVE_FOLD_ACCOUNT_TOOL: Tool = {
  name: "set_active_fold_account",
  description: "Set which linked Fold account is used by default when a tool call doesn't specify one explicitly.",
  inputSchema: {
    type: "object",
    properties: {
      accountId: { type: "string", description: "The account id to make active (see list_fold_accounts)." }
    },
    required: ["accountId"]
  }
};

// Every data-query tool above (all except check_for_updates and the account-management
// tools themselves) gets an optional `account` argument added here in one place, rather
// than by hand-editing 21 near-identical inputSchema objects.
const ACCOUNT_PARAM_DESCRIPTION =
  "Which linked Fold account to use — its id or label (e.g. 'Dad'). Defaults to the active account. Use list_fold_accounts to see what's linked.";
for (const tool of [
  GET_RECENT_TRANSACTIONS_TOOL, SEARCH_TRANSACTIONS_TOOL, GET_SPENDING_SUMMARY_TOOL,
  SYNC_FOLD_DATA_TOOL, GET_SYNC_STATUS_TOOL, GET_MERCHANT_SUMMARY_TOOL, GET_MONTHLY_TREND_TOOL,
  GET_BALANCE_HISTORY_TOOL, GET_SPENDING_BY_MODE_TOOL, GET_WEEKLY_DIGEST_TOOL, GET_TAX_YEAR_REPORT_TOOL,
  GET_UNUSUAL_TRANSACTIONS_TOOL, GET_CATEGORY_BREAKDOWN_TOOL, GET_SPENDING_STREAK_TOOL,
  GET_RECURRING_MERCHANTS_TOOL, COMPARE_PERIODS_TOOL, GET_SPENDING_FORECAST_TOOL,
  GET_ACCOUNT_BREAKDOWN_TOOL, GET_DAY_OF_WEEK_PATTERNS_TOOL, FULL_TEXT_SEARCH_TOOL,
  BOOKMARK_TRANSACTION_TOOL, SET_TRANSACTION_NOTE_TOOL, SET_CASH_FLOW_EXCLUSION_TOOL,
  LIST_FOLD_CATEGORIES_TOOL, FIND_UNCATEGORIZED_TOOL, GET_MERCHANT_CATEGORY_MAP_TOOL, SET_TRANSACTION_CATEGORY_TOOL, SET_TRANSACTION_MERCHANT_TOOL,
  EXPORT_TRANSACTIONS_CSV_TOOL, GET_SAVINGS_RATE_TOOL,
  GET_INVESTMENTS_SUMMARY_TOOL, GET_MUTUAL_FUNDS_TOOL, GET_STOCK_HOLDINGS_TOOL,
  GET_EPF_BALANCE_TOOL, GET_EPF_HISTORY_TOOL, GET_NPS_ACCOUNTS_TOOL, GET_PPF_ACCOUNTS_TOOL,
  GET_FIXED_DEPOSITS_TOOL, GET_NET_WORTH_TOOL, GET_MUTUAL_FUND_REFRESH_STATUS_TOOL,
  EXPLAIN_MUTUAL_FUND_PERFORMANCE_TOOL, EXPLAIN_PORTFOLIO_HEALTH_TOOL,
]) {
  // Sqlite mode has exactly one implicit account — an `account` argument would be
  // meaningless noise in every tool's schema, so only add it when it does something.
  if (backend === "turso") {
    (tool.inputSchema.properties as Record<string, unknown>).account = {
      type: "string",
      description: ACCOUNT_PARAM_DESCRIPTION,
    };
  }
}

// ─── Server ───────────────────────────────────────────────────────────────────
// A Server instance can only ever be connect()ed to one transport — fine for a
// single stdio process, but the HTTP transport serves one session per request
// and needs a fresh Server per session. createServer() builds one; main() below
// picks stdio (one instance, connected once) or HTTP (one instance per session).
const WRITE_TOOLS = new Set(["bookmark_transaction", "set_transaction_note", "set_cash_flow_exclusion"]);

function createServer(): Server {
const server = new Server(
  { name: "fold-mcp", version: "6.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    GET_RECENT_TRANSACTIONS_TOOL,
    SEARCH_TRANSACTIONS_TOOL,
    GET_SPENDING_SUMMARY_TOOL,
    SYNC_FOLD_DATA_TOOL,
    GET_SYNC_STATUS_TOOL,
    GET_MERCHANT_SUMMARY_TOOL,
    GET_MONTHLY_TREND_TOOL,
    GET_BALANCE_HISTORY_TOOL,
    GET_SPENDING_BY_MODE_TOOL,
    CHECK_FOR_UPDATES_TOOL,
    BOOKMARK_TRANSACTION_TOOL,
    SET_TRANSACTION_NOTE_TOOL,
    SET_CASH_FLOW_EXCLUSION_TOOL,
    LIST_FOLD_CATEGORIES_TOOL,
    FIND_UNCATEGORIZED_TOOL,
    GET_MERCHANT_CATEGORY_MAP_TOOL,
    SET_TRANSACTION_CATEGORY_TOOL,
    SET_TRANSACTION_MERCHANT_TOOL,
    GET_WEEKLY_DIGEST_TOOL,
    GET_TAX_YEAR_REPORT_TOOL,
    GET_UNUSUAL_TRANSACTIONS_TOOL,
    GET_CATEGORY_BREAKDOWN_TOOL,
    GET_SPENDING_STREAK_TOOL,
    GET_RECURRING_MERCHANTS_TOOL,
    COMPARE_PERIODS_TOOL,
    GET_SPENDING_FORECAST_TOOL,
    GET_ACCOUNT_BREAKDOWN_TOOL,
    GET_DAY_OF_WEEK_PATTERNS_TOOL,
    FULL_TEXT_SEARCH_TOOL,
    EXPORT_TRANSACTIONS_CSV_TOOL,
    GET_SAVINGS_RATE_TOOL,
    GET_INVESTMENTS_SUMMARY_TOOL,
    GET_MUTUAL_FUNDS_TOOL,
    GET_STOCK_HOLDINGS_TOOL,
    GET_EPF_BALANCE_TOOL,
    GET_EPF_HISTORY_TOOL,
    GET_NPS_ACCOUNTS_TOOL,
    GET_PPF_ACCOUNTS_TOOL,
    GET_FIXED_DEPOSITS_TOOL,
    GET_NET_WORTH_TOOL,
    GET_MUTUAL_FUND_REFRESH_STATUS_TOOL,
    EXPLAIN_MUTUAL_FUND_PERFORMANCE_TOOL,
    EXPLAIN_PORTFOLIO_HEALTH_TOOL,
    // Multi-account management only makes sense with the Turso backend — sqlite
    // mode has exactly one implicit account, so these tools don't apply there.
    ...(backend === "turso" ? [
      LIST_FOLD_ACCOUNTS_TOOL,
      ADD_FOLD_ACCOUNT_TOOL,
      VERIFY_FOLD_ACCOUNT_OTP_TOOL,
      SET_ACTIVE_FOLD_ACCOUNT_TOOL,
    ] : []),
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const MULTI_ACCOUNT_TOOL_NAMES = new Set([
      "list_fold_accounts", "add_fold_account", "verify_fold_account_otp", "set_active_fold_account",
    ]);
    if (backend !== "turso" && MULTI_ACCOUNT_TOOL_NAMES.has(request.params.name)) {
      return {
        content: [{
          type: "text",
          text: `"${request.params.name}" requires the Turso storage backend (multiple linked accounts) — ` +
            `this server is running in local/sqlite mode with a single account. Set TURSO_DATABASE_URL and ` +
            `TURSO_AUTH_TOKEN to enable multi-account support.`,
        }],
      };
    }

    // ── list_fold_accounts ───────────────────────────────────────────────────
    // Account-management tools run before account resolution — they're how you
    // create the first linked account, so they can't require one to already exist.
    if (request.params.name === "list_fold_accounts") {
      const all = await accounts.listAccounts();
      if (!all.length) {
        return { content: [{ type: "text", text: "No Fold accounts linked yet. Use add_fold_account to link one." }] };
      }
      const text = all.map((a) => {
        const flags = [a.isActive ? "active" : null, a.status !== "active" ? a.status : null].filter(Boolean).join(", ");
        return `${a.label} (id: ${a.id})${flags ? ` [${flags}]` : ""} — last synced: ${a.lastSyncedAt ?? "never"}`;
      }).join("\n");
      return { content: [{ type: "text", text }] };
    }

    // ── add_fold_account ─────────────────────────────────────────────────────
    if (request.params.name === "add_fold_account") {
      const label = request.params.arguments?.label as string | undefined;
      const phone = request.params.arguments?.phone as string | undefined;
      if (!label || !phone) throw new Error("Both label and phone are required.");
      const existing = await accounts.getAccountByPhone(phone);
      const account = existing ?? (await accounts.createAccount(label, phone));
      await accounts.sendOtp(account.id);
      return {
        content: [{
          type: "text",
          text: `OTP sent to ${phone}. Call verify_fold_account_otp with accountId "${account.id}" and the code you received.`,
        }],
      };
    }

    // ── verify_fold_account_otp ──────────────────────────────────────────────
    if (request.params.name === "verify_fold_account_otp") {
      const accountId = request.params.arguments?.accountId as string | undefined;
      const otp       = request.params.arguments?.otp       as string | undefined;
      if (!accountId || !otp) throw new Error("Both accountId and otp are required.");
      await accounts.verifyOtp(accountId, otp);
      return { content: [{ type: "text", text: `Login successful — account "${accountId}" is now linked.` }] };
    }

    // ── set_active_fold_account ──────────────────────────────────────────────
    if (request.params.name === "set_active_fold_account") {
      const accountId = request.params.arguments?.accountId as string | undefined;
      if (!accountId) throw new Error("accountId is required.");
      await accounts.setActiveAccountId(accountId);
      return { content: [{ type: "text", text: `Active account set to "${accountId}".` }] };
    }

    // Every remaining tool operates against one linked Fold account — resolve it
    // once (defaulting to the active account) and make it available to every
    // runQuery() call below via AsyncLocalStorage. Sqlite mode has exactly one
    // implicit account, so there's nothing to look up.
    const foldAccountId = backend === "turso"
      ? await accounts.resolveAccountId(request.params.arguments?.account as string | undefined)
      : "local";
    return await withAccount(foldAccountId, async () => {
    // ── investment tools ────────────────────────────────────────────────────
    if (INVESTMENT_TOOL_NAMES.has(request.params.name)) {
      const data = await accounts.getInvestments(foldAccountId);
      return buildInvestmentsToolResult(request.params.name, request.params.arguments, data);
    }

    // ── get_recent_transactions ─────────────────────────────────────────────
    if (request.params.name === "get_recent_transactions") {
      const limit = Math.min(Number(request.params.arguments?.limit ?? 20), 500);
      const rows = await runQuery(
        `SELECT uuid, amount, timestamp, type, merchant, narration, mode, tags, category, account
         FROM transactions ORDER BY timestamp DESC LIMIT ?`,
        [limit]
      );
      return {
        content: [{ type: "text", text: rows.map(formatTransaction).join("\n") || "No transactions found." }]
      };
    }

    // ── search_transactions ─────────────────────────────────────────────────
    if (request.params.name === "search_transactions") {
      const query     = request.params.arguments?.query     as string | undefined;
      const narration = request.params.arguments?.narration as string | undefined;
      const summary   = request.params.arguments?.summary   as string | undefined;
      const tag       = request.params.arguments?.tag       as string | undefined;
      const startDate = request.params.arguments?.startDate as string | undefined;
      const endDate   = request.params.arguments?.endDate   as string | undefined;
      const type      = request.params.arguments?.type      as string | undefined;
      const mode      = request.params.arguments?.mode      as string | undefined;
      const minAmount = request.params.arguments?.minAmount as number | undefined;
      const maxAmount = request.params.arguments?.maxAmount as number | undefined;
      const limit     = Math.min(Number(request.params.arguments?.limit ?? 50), 500);

      const conditions: string[] = [];
      const params: any[] = [];

      if (query)     { conditions.push("merchant LIKE ?");              params.push(`%${query}%`); }
      if (narration) { conditions.push("narration LIKE ?");             params.push(`%${narration}%`); }
      if (summary)   { conditions.push("summary LIKE ?");               params.push(`%${summary}%`); }
      if (startDate) { conditions.push("date(timestamp) >= ?");         params.push(startDate); }
      if (endDate)   { conditions.push("date(timestamp) <= ?");         params.push(endDate); }
      if (type)      { conditions.push("type = ?");                     params.push(type.toUpperCase()); }
      if (mode)      { conditions.push("mode = ?");                     params.push(mode.toUpperCase()); }
      if (minAmount !== undefined) { conditions.push("amount >= ?");    params.push(minAmount); }
      if (maxAmount !== undefined) { conditions.push("amount <= ?");    params.push(maxAmount); }

      // Exact tag match via json_each — guarded so malformed/null tags don't error
      if (tag) {
        conditions.push(
          "tags IS NOT NULL AND tags != '' AND tags != 'null' AND json_valid(tags)" +
          " AND EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?)"
        );
        params.push(tag.toLowerCase().trim());
      }

      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      params.push(limit);

      const rows = await runQuery(
        `SELECT uuid, amount, timestamp, type, merchant, narration, mode, tags, category, account
         FROM transactions ${where} ORDER BY timestamp DESC LIMIT ?`,
        params
      );
      return {
        content: [{ type: "text", text: rows.map(formatTransaction).join("\n") || "No transactions matched." }]
      };
    }

    // ── get_spending_summary ────────────────────────────────────────────────
    if (request.params.name === "get_spending_summary") {
      const today         = new Date().toISOString().slice(0, 10);
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const startDate       = (request.params.arguments?.startDate as string) || thirtyDaysAgo;
      const endDate         = (request.params.arguments?.endDate   as string) || today;
      const excludeTransfers = Boolean(request.params.arguments?.excludeTransfers);
      const xferClause       = excludeTransfers ? " AND excluded_from_cash_flow = 0" : "";

      const [summary] = await runQuery<any>(
        `SELECT
           SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as total_incoming,
           SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as total_outgoing,
           COUNT(*) as tx_count,
           AVG(CASE WHEN type = 'OUTGOING' THEN amount END) as avg_spend
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?${xferClause}`,
        [startDate, endDate]
      );

      const topMerchants = await runQuery<any>(
        `SELECT merchant, SUM(amount) as total, COUNT(*) as cnt
         FROM transactions
         WHERE type = 'OUTGOING' AND date(timestamp) >= ? AND date(timestamp) <= ?
           AND merchant IS NOT NULL AND merchant != ''${xferClause}
         GROUP BY merchant ORDER BY total DESC LIMIT 5`,
        [startDate, endDate]
      );

      const msPerDay = 864e5;
      const days = Math.max(1, Math.round((new Date(endDate).getTime() - new Date(startDate).getTime()) / msPerDay) + 1);
      const incoming = summary.total_incoming || 0;
      const outgoing = summary.total_outgoing || 0;
      const xferNote = excludeTransfers ? " (transfers excluded)" : "";

      let text = `Spending summary (${startDate} → ${endDate})${xferNote}:\n` +
        `- Total Incoming:   ${fmtAmount(incoming)}\n` +
        `- Total Outgoing:   ${fmtAmount(outgoing)}\n` +
        `- Net:              ${outgoing <= incoming ? "+" : "-"}${fmtAmount(incoming - outgoing)}\n` +
        `- Transactions:     ${summary.tx_count || 0}\n` +
        `- Avg Daily Spend:  ${fmtAmount(outgoing / days)}\n`;

      if (topMerchants.length > 0) {
        text += `\nTop 5 merchants by spend:\n`;
        topMerchants.forEach((m: any, i: number) => {
          text += `  ${i + 1}. ${truncate(m.merchant, 35)} — ${fmtAmount(m.total)} (${m.cnt} txns)\n`;
        });
      }

      return { content: [{ type: "text", text }] };
    }

    // ── sync_fold_data ──────────────────────────────────────────────────────
    if (request.params.name === "sync_fold_data") {
      const today         = new Date().toISOString().slice(0, 10);
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const startDate = (request.params.arguments?.startDate as string) || thirtyDaysAgo;
      const endDate   = (request.params.arguments?.endDate   as string) || today;

      const batches = yearlyBatches(startDate, endDate);
      const estimatedSecs = batches.length * 15;

      // Run batches (up to 3 concurrently) in the background so we return
      // immediately and never hit the MCP client's request timeout. This is a
      // plain async call, not awaited — accounts.runSync takes foldAccountId
      // explicitly rather than reading it from context, so it keeps running
      // correctly after this request handler returns.
      startKeepAliveIfNeeded();
      const results: string[] = [];
      let failed = 0;
      const job = runBatchesConcurrent(foldAccountId, batches, 3, (_idx, from, to, result) => {
        if (result instanceof Error) {
          failed++;
          results.push(`✗ ${from} → ${to}: ${result.message.slice(0, 300)}`);
          console.error(`sync_fold_data: batch ${from} → ${to} failed: ${result.message}`);
        } else {
          results.push(`✓ ${from} → ${to}: ${result}`);
          console.error(`sync_fold_data: batch ${from} → ${to} — ${result}`);
        }
      })
        .catch((err) => { failed++; results.push(`✗ ${String(err).slice(0, 300)}`); console.error("sync_fold_data: background sync failed:", err); })
        .finally(() => stopKeepAliveIfDone());

      // Serverless hosts (Deno Deploy) freeze or recycle an instance once the response is sent, which silently
      // killed fire-and-forget syncs. So wait for the sync (up to ~50s, under typical MCP client timeouts)
      // and only fall back to "still running" for very long ranges.
      const WAIT_MS = Number(process.env.SYNC_WAIT_MS ?? 50000);
      const finished = await Promise.race([job.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), WAIT_MS))]);
      if (finished) {
        const head = failed ? `⚠️ Sync finished with ${failed} failed batch${failed === 1 ? "" : "es"} (${startDate} → ${endDate})`
                            : `✅ Sync finished (${startDate} → ${endDate})`;
        return { content: [{ type: "text", text: [head, ...results, "", "Call get_sync_status to see the totals."].join("\n") }] };
      }
      const mins = Math.ceil(estimatedSecs / 60);
      return { content: [{ type: "text", text: [
        `⏳ Sync of ${batches.length} batches (${startDate} → ${endDate}) is still running after ${Math.round(WAIT_MS / 1000)}s (estimated ~${mins} min).`,
        `Finished so far: ${results.length}/${batches.length}. On serverless hosting a long sync can be cut off — if get_sync_status stops moving, re-run with a shorter startDate/endDate range.`,
        ...results,
      ].join("\n") }] };
    }

    // ── get_sync_status ─────────────────────────────────────────────────────
    if (request.params.name === "get_sync_status") {
      await rebuildFtsIfStale().catch(() => {}); // pick up rows from batches that completed since last check
      const [stats] = await runQuery<any>(
        `SELECT COUNT(*) as total,
                MIN(date(timestamp)) as earliest,
                MAX(date(timestamp)) as latest,
                COUNT(DISTINCT date(timestamp)) as days_covered
         FROM transactions`
      );

      const [recent] = await runQuery<any>(
        `SELECT merchant, narration, amount, type, timestamp, mode
         FROM transactions ORDER BY timestamp DESC LIMIT 1`
      );

      const today = new Date().toISOString().slice(0, 10);
      const daysSinceSync = recent
        ? Math.floor((new Date(today).getTime() - new Date((recent.timestamp as string).slice(0, 10)).getTime()) / 864e5)
        : null;

      const freshness =
        daysSinceSync === null ? "no data" :
        daysSinceSync === 0    ? "✅ up to date (synced today)" :
        daysSinceSync === 1    ? "⚠️  synced yesterday" :
                                 `⚠️  last transaction ${daysSinceSync} days ago — consider syncing`;

      let text = `Database status:\n` +
        `- Total transactions: ${(stats.total as number).toLocaleString()}\n` +
        `- Date range: ${stats.earliest || "none"} → ${stats.latest || "none"}\n` +
        `- Days with data: ${stats.days_covered}\n` +
        `- Freshness: ${freshness}\n`;

      if (recent) {
        const merchant = truncate(recent.merchant || recent.narration || "Unknown", 35);
        const sign = recent.type === "INCOMING" ? "+" : "-";
        text += `- Most recent: ${(recent.timestamp as string).slice(0, 10)} | ${sign}${fmtAmount(recent.amount)} | ${merchant} | ${recent.mode || "—"}\n`;
      }

      return { content: [{ type: "text", text }] };
    }

    // ── get_merchant_summary ────────────────────────────────────────────────
    if (request.params.name === "get_merchant_summary") {
      const today         = new Date().toISOString().slice(0, 10);
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const startDate       = (request.params.arguments?.startDate as string) || thirtyDaysAgo;
      const endDate         = (request.params.arguments?.endDate   as string) || today;
      const limit           = Math.min(Number(request.params.arguments?.limit ?? 10), 50);
      const sortCol         = (request.params.arguments?.sortBy as string) === "count" ? "cnt" : "total";
      const excludeTransfers = Boolean(request.params.arguments?.excludeTransfers);
      const xferClause       = excludeTransfers ? " AND excluded_from_cash_flow = 0" : "";

      const rows = await runQuery<any>(
        `SELECT merchant, SUM(amount) as total, COUNT(*) as cnt, AVG(amount) as avg
         FROM transactions
         WHERE type = 'OUTGOING' AND date(timestamp) >= ? AND date(timestamp) <= ?
           AND merchant IS NOT NULL AND merchant != ''${xferClause}
         GROUP BY merchant ORDER BY ${sortCol} DESC LIMIT ?`,
        [startDate, endDate, limit]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No outgoing transactions found from ${startDate} to ${endDate}.` }] };
      }

      const sortLabel = sortCol === "cnt" ? "frequency" : "total spend";
      const xferNote  = excludeTransfers ? " (transfers excluded)" : "";
      let text = `Top merchants by ${sortLabel} (${startDate} → ${endDate})${xferNote}:\n\n`;
      rows.forEach((r: any, i: number) => {
        text += `${i + 1}. ${truncate(cleanMerchant(r.merchant), 45)}\n`;
        text += `   ${fmtAmount(r.total)} total | ${r.cnt} txn${r.cnt === 1 ? "" : "s"} | ${fmtAmount(r.avg)} avg\n`;
      });

      return { content: [{ type: "text", text }] };
    }

    // ── get_monthly_trend ───────────────────────────────────────────────────
    if (request.params.name === "get_monthly_trend") {
      const today           = new Date().toISOString().slice(0, 10);
      const twelveMonthsAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
      const startDate        = (request.params.arguments?.startDate as string) || twelveMonthsAgo;
      const endDate          = (request.params.arguments?.endDate   as string) || today;
      const excludeTransfers = Boolean(request.params.arguments?.excludeTransfers);
      const xferClause       = excludeTransfers ? " AND excluded_from_cash_flow = 0" : "";

      const rows = await runQuery<any>(
        `SELECT strftime('%Y-%m', timestamp) as month,
                SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming,
                SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing,
                COUNT(*) as tx_count
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?${xferClause}
         GROUP BY month ORDER BY month ASC`,
        [startDate, endDate]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No transactions found from ${startDate} to ${endDate}.` }] };
      }

      const pad = (s: string, w: number) => s.padStart(w);
      const xferNote = excludeTransfers ? " (transfers excluded)" : "";
      let text = `Monthly trend (${startDate} → ${endDate})${xferNote}:\n\n`;
      text += `Month    | Income        | Spending      | Net           | Txns\n`;
      text += `---------|---------------|---------------|---------------|----- \n`;

      let totalIn = 0, totalOut = 0;
      rows.forEach((r: any) => {
        totalIn  += r.incoming;
        totalOut += r.outgoing;
        const net = r.incoming - r.outgoing;
        const netStr = (net >= 0 ? "+" : "-") + fmtAmount(net);
        text += `${r.month}  | ${pad(fmtAmount(r.incoming), 13)} | ${pad(fmtAmount(r.outgoing), 13)} | ${pad(netStr, 13)} | ${r.tx_count}\n`;
      });

      text += `---------|---------------|---------------|---------------|----- \n`;
      const totalNet = totalIn - totalOut;
      text += `TOTAL    | ${pad(fmtAmount(totalIn), 13)} | ${pad(fmtAmount(totalOut), 13)} | ${pad((totalNet >= 0 ? "+" : "-") + fmtAmount(totalNet), 13)} |\n`;

      return { content: [{ type: "text", text }] };
    }

    // ── get_balance_history ─────────────────────────────────────────────────
    if (request.params.name === "get_balance_history") {
      const today          = new Date().toISOString().slice(0, 10);
      const twelveMonthsAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
      const startDate = (request.params.arguments?.startDate as string) || twelveMonthsAgo;
      const endDate   = (request.params.arguments?.endDate   as string) || today;

      const rows = await runQuery<any>(
        `SELECT strftime('%Y-%m', timestamp) as month,
                ROUND(AVG(current_balance), 0)  as avg_balance,
                ROUND(MIN(current_balance), 0)  as min_balance,
                ROUND(MAX(current_balance), 0)  as max_balance
         FROM transactions
         WHERE current_balance > 0
           AND date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY month ORDER BY month ASC`,
        [startDate, endDate]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No balance data found from ${startDate} to ${endDate}. The current_balance field may not be populated for your account type.` }] };
      }

      const pad = (s: string, w: number) => s.padStart(w);
      let text = `Balance history (${startDate} → ${endDate}):\n`;
      text += `Note: avg/min/max computed from individual transaction snapshots.\n\n`;
      text += `Month    | Avg Balance   | Min           | Max\n`;
      text += `---------|---------------|---------------|---------------\n`;
      rows.forEach((r: any) => {
        text += `${r.month}  | ${pad(fmtAmount(r.avg_balance), 13)} | ${pad(fmtAmount(r.min_balance), 13)} | ${pad(fmtAmount(r.max_balance), 13)}\n`;
      });

      return { content: [{ type: "text", text }] };
    }

    // ── get_spending_by_mode ────────────────────────────────────────────────
    if (request.params.name === "get_spending_by_mode") {
      const today         = new Date().toISOString().slice(0, 10);
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const startDate = (request.params.arguments?.startDate as string) || thirtyDaysAgo;
      const endDate   = (request.params.arguments?.endDate   as string) || today;

      const rows = await runQuery<any>(
        `SELECT COALESCE(NULLIF(mode, ''), 'UNKNOWN') as mode,
                SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing,
                SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming,
                COUNT(*) as tx_count
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY mode ORDER BY outgoing DESC`,
        [startDate, endDate]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No transactions found from ${startDate} to ${endDate}.` }] };
      }

      const totalOut = rows.reduce((s: number, r: any) => s + r.outgoing, 0);
      let text = `Spending by payment mode (${startDate} → ${endDate}):\n\n`;
      rows.forEach((r: any) => {
        const pct = totalOut > 0 ? ((r.outgoing / totalOut) * 100).toFixed(1) : "0.0";
        text += `${r.mode.padEnd(8)} | Out: ${fmtAmount(r.outgoing).padStart(12)} (${pct.padStart(5)}%) | In: ${fmtAmount(r.incoming).padStart(12)} | ${r.tx_count} txns\n`;
      });

      return { content: [{ type: "text", text }] };
    }

    // ── list_fold_categories (read-only) ────────────────────────────────────
    if (request.params.name === "list_fold_categories") {
      const type = request.params.arguments?.type as string | undefined;
      const q = String(request.params.arguments?.query ?? "").trim().toLowerCase();
      const lines: string[] = [];
      for (const c of FOLD_CATEGORIES) {
        if (type && !c.types.includes(type)) continue;
        let subs = c.subcategories.map((x) => x.name);
        if (q) {
          const catHit = c.name.toLowerCase().includes(q);
          const subHits = subs.filter((n) => n.toLowerCase().includes(q));
          if (!catHit && !subHits.length) continue;
          if (!catHit) subs = subHits;
        }
        lines.push(`${c.name} [${c.types.join("/")}]: ${subs.join(", ")}`);
      }
      return { content: [{ type: "text", text: lines.length ? lines.join("\n") : "No categories match." }] };
    }

    // ── find_uncategorized_transactions (read-only) ─────────────────────────
    if (request.params.name === "find_uncategorized_transactions") {
      const a = request.params.arguments ?? {};
      const today = new Date().toISOString().slice(0, 10);
      const startDate = (a.startDate as string) || new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
      const endDate = (a.endDate as string) || today;
      const limit = Math.max(1, Math.min(Number(a.limit ?? 15), 50));
      const type = a.type === "OUTGOING" || a.type === "INCOMING" ? (a.type as string) : null;
      const minAmount = Number(a.minAmount ?? 0) || 0;
      const miscIds = FOLD_CATEGORIES.filter((c) => c.name === "Misc.").map((c) => c.id);
      const miscList = miscIds.map(() => "?").join(",");
      const catExpr = "COALESCE(NULLIF(category_id, ''), NULLIF(category, ''))";
      const needs = `(${catExpr} IS NULL OR ${catExpr} IN (${miscList}))`;
      const where = `date(timestamp) >= ? AND date(timestamp) <= ? AND amount >= ? ${type ? "AND type = ?" : ""} AND ${needs}`;
      const params = [startDate, endDate, minAmount, ...(type ? [type] : []), ...miscIds];

      const [{ n, total } = { n: 0, total: 0 }] = await runQuery<any>(
        `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM transactions WHERE ${where}`, params);
      if (!n) {
        return { content: [{ type: "text", text: `Nothing needs a category between ${startDate} and ${endDate}. (Run sync_fold_data if you expect more.)` }] };
      }
      const rows = await runQuery<any>(
        `SELECT uuid, timestamp, amount, type, merchant, narration FROM transactions WHERE ${where} ORDER BY amount DESC LIMIT ?`,
        [...params, limit]);

      // Past behaviour per merchant: the category most often used for it when it WAS categorised.
      const hist = await runQuery<any>(
        `SELECT merchant, type, ${catExpr} AS cat, subcategory AS sub, COUNT(*) AS c FROM transactions
         WHERE merchant IS NOT NULL AND merchant != '' AND ${catExpr} IS NOT NULL AND ${catExpr} NOT IN (${miscList})
         GROUP BY merchant, type, ${catExpr}, subcategory`, miscIds);
      // Per merchant AND direction; categories that can't apply to that direction are ignored.
      const catOf = new Map(FOLD_CATEGORIES.map((c) => [c.id, c]));
      const nrm = (x: string) => x.toLowerCase().replace(/[_\-\s]+/g, " ").trim();
      const tally = new Map<string, Map<string, { c: number; subs: Map<string, number> }>>();
      for (const h of hist) {
        const cat = catOf.get(h.cat);
        if (cat && h.type && !cat.types.includes(h.type) && !cat.types.includes("BOTH")) continue;
        const k = h.merchant + "|" + (h.type ?? "");
        const per = tally.get(k) ?? new Map();
        const e = per.get(h.cat) ?? { c: 0, subs: new Map<string, number>() };
        e.c += h.c; e.subs.set(h.sub ?? "", (e.subs.get(h.sub ?? "") ?? 0) + h.c);
        per.set(h.cat, e); tally.set(k, per);
      }
      const best = new Map<string, { cat: string; c: number; sub: string | null }>();
      for (const [k, per] of tally) {
        const [cat, e] = [...per.entries()].sort((x, y) => y[1].c - x[1].c)[0];
        const c = catOf.get(cat);
        let sub: string | null = null;
        if (c?.subcategories.length === 1) sub = c.subcategories[0].id;
        else if (c) for (const [txt] of [...e.subs.entries()].sort((x, y) => y[1] - x[1])) {
          const m = c.subcategories.filter((x) => nrm(x.name) === nrm(txt));
          if (txt && m.length === 1) { sub = m[0].id; break; }
        }
        best.set(k, { cat, c: e.c, sub });
      }

      let text = `${n} transaction${n === 1 ? "" : "s"} need a category (${fmtAmount(total)} total) between ${startDate} and ${endDate}. Showing the biggest ${rows.length}:\n\n`;
      for (const r of rows) {
        const sign = r.type === "INCOMING" ? "+" : "-";
        const name = truncate(cleanMerchant(r.merchant || r.narration || "Unknown"), 40);
        const sug = r.merchant ? best.get(r.merchant + "|" + (r.type ?? "")) : undefined;
        const sugText = sug ? ` | suggestion: ${describeCategory(sug.cat, sug.sub)}${sug.sub ? "" : " (subcategory unknown — ask)"} (used ${sug.c}× for this merchant, same direction)` : "";
        text += `${(r.timestamp as string).slice(0, 10)} | ${sign}${fmtAmount(r.amount)} | ${name}${sugText} [ID: ${r.uuid}]\n`;
      }
      return { content: [{ type: "text", text }] };
    }

    // ── get_merchant_category_map (read-only) ───────────────────────────────
    if (request.params.name === "get_merchant_category_map") {
      const a = request.params.arguments ?? {};
      const view = a.view === "conflicts" || a.view === "all" ? (a.view as string) : "rules";
      const q = String(a.query ?? "").trim().toLowerCase();
      const type = a.type === "OUTGOING" || a.type === "INCOMING" ? (a.type as string) : null;
      const limit = Math.max(1, Math.min(Number(a.limit ?? 25), 60));
      const miscIds = new Set(FOLD_CATEGORIES.filter((c) => c.name === "Misc.").map((c) => c.id));
      const catExpr = "COALESCE(NULLIF(category_id, ''), NULLIF(category, ''))";

      const rows = await runQuery<any>(
        `SELECT merchant, type, ${catExpr} AS cat, subcategory AS sub, COUNT(*) AS c, SUM(amount) AS amt
         FROM transactions WHERE merchant IS NOT NULL AND TRIM(merchant) != '' ${type ? "AND type = ?" : ""}
         GROUP BY merchant, type, ${catExpr}, subcategory`,
        type ? [type] : []
      );

      const catById = new Map(FOLD_CATEGORIES.map((c) => [c.id, c]));
      const nrm = (x: string) => x.toLowerCase().replace(/[_\-\s]+/g, " ").trim();
      // The synced copy stores the subcategory as a name/icon text, not an id, so map it back to the taxonomy.
      const resolveSub = (catId: string, text: string | null) => {
        const c = catById.get(catId);
        if (!c) return null;
        if (c.subcategories.length === 1) return c.subcategories[0];
        if (!text) return null;
        const t = nrm(text);
        const hit = c.subcategories.filter((x) => nrm(x.name) === t);
        return hit.length === 1 ? hit[0] : null;
      };

      // Rules are per merchant AND direction: money you sent never learns from money you received.
      interface M { name: string; type: string; nameCount: number; cats: Map<string, number>; subs: Map<string, Map<string, number>>; done: number; todo: number; todoAmt: number; mismatched: number }
      const byKey = new Map<string, M>();
      for (const r of rows) {
        const key = String(r.merchant).trim().toLowerCase() + "|" + (r.type ?? "");
        if (q && !key.split("|")[0].includes(q)) continue;
        let m = byKey.get(key);
        if (!m) { m = { name: String(r.merchant).trim(), type: r.type ?? "", nameCount: 0, cats: new Map(), subs: new Map(), done: 0, todo: 0, todoAmt: 0, mismatched: 0 }; byKey.set(key, m); }
        if (r.c > m.nameCount) { m.name = String(r.merchant).trim(); m.nameCount = r.c; }
        if (!r.cat || miscIds.has(r.cat)) { m.todo += r.c; m.todoAmt += r.amt ?? 0; continue; }
        const cat = catById.get(r.cat);
        if (cat && m.type && !cat.types.includes(m.type) && !cat.types.includes("BOTH")) { m.mismatched += r.c; continue; }
        m.cats.set(r.cat, (m.cats.get(r.cat) ?? 0) + r.c); m.done += r.c;
        const sk = r.sub ? String(r.sub) : "";
        const sm = m.subs.get(r.cat) ?? new Map<string, number>();
        sm.set(sk, (sm.get(sk) ?? 0) + r.c); m.subs.set(r.cat, sm);
      }

      type Verdict = "high" | "medium" | "low-data" | "CONFLICT" | "no-history";
      const judged = [...byKey.values()].map((m) => {
        const sorted = [...m.cats.entries()].sort((x, y) => y[1] - x[1]);
        const top = sorted[0];
        const share = top ? top[1] / m.done : 0;
        let verdict: Verdict;
        if (!top) verdict = "no-history";
        else if (sorted.length > 1 && share < 0.7) verdict = "CONFLICT";
        else if (m.done < 3) verdict = "low-data";
        else verdict = share >= 0.9 ? "high" : "medium";
        let sub: { id: string; name: string } | null = null;
        if (top) {
          const sm = [...(m.subs.get(top[0])?.entries() ?? [])].sort((x, y) => y[1] - x[1]);
          for (const [txt] of sm) { sub = resolveSub(top[0], txt || null); if (sub) break; }
          if (!sub) sub = resolveSub(top[0], null);
        }
        const ready = !!top && !!sub && (verdict === "high" || verdict === "medium");
        return { m, sorted, top, share, verdict, sub, ready };
      });

      const counts = { high: 0, medium: 0, "low-data": 0, CONFLICT: 0, "no-history": 0 } as Record<Verdict, number>;
      let fixable = 0, fixableAmt = 0, needSub = 0;
      for (const j of judged) {
        counts[j.verdict]++;
        if (j.ready && j.m.todo) { fixable += j.m.todo; fixableAmt += j.m.todoAmt; }
        else if ((j.verdict === "high" || j.verdict === "medium") && j.m.todo) { needSub += j.m.todo; }
      }
      if (!judged.length) return { content: [{ type: "text", text: "No merchants found. (Run sync_fold_data if you expect data.)" }] };

      let shown = judged.filter((j) =>
        view === "all" ? true :
        view === "conflicts" ? j.verdict === "CONFLICT" :
        (j.verdict === "high" || j.verdict === "medium") && j.m.todo > 0);
      shown.sort((x, y) => (y.m.todoAmt - x.m.todoAmt) || (y.m.done - x.m.done));
      const total = shown.length;
      shown = shown.slice(0, limit);

      let text = `Merchant → category map from your synced history (${judged.length} merchants):\n` +
        `• ${counts.high} high-confidence, ${counts.medium} medium, ${counts["low-data"]} with too little data (<3 categorised), ${counts.CONFLICT} CONFLICTS, ${counts["no-history"]} never categorised.\n` +
        `• READY rules (category AND subcategory known, same direction) cover ${fixable} uncategorised transaction${fixable === 1 ? "" : "s"} (${fmtAmount(fixableAmt)}). ${needSub} more are high/medium but the subcategory is unknown — ask the user.\n` +
        `• Rules are per merchant and per direction (money out vs money in); categories that don't fit a transaction's direction are ignored.\n` +
        `Showing view="${view}": ${shown.length} of ${total}.\n\n`;
      for (const j of shown) {
        const dist = j.sorted.slice(0, 3).map(([id, n]) => `${describeCategory(id)} ×${n}`).join("; ");
        text += `${truncate(cleanMerchant(j.m.name), 36)} — ${j.verdict}` +
          (j.top ? `: ${dist}${j.sorted.length > 3 ? "; …" : ""} (${Math.round(j.share * 100)}% ${describeCategory(j.top[0])})` : "") +
          (j.m.todo ? ` | uncategorised: ${j.m.todo} (${fmtAmount(j.m.todoAmt)})` : "") +
          ` | ${j.m.type || "?"}` +
          (j.top ? (j.ready ? ` | READY → ${describeCategory(j.top[0], j.sub!.id)}` :
            (j.verdict === "high" || j.verdict === "medium") ? ` | needs subcategory: ${(catById.get(j.top[0])?.subcategories ?? []).map((x) => x.name).join(", ")}` : "") : "") +
          (j.m.mismatched ? ` | ignored ${j.m.mismatched} wrong-direction` : "") + "\n";
      }
      if (view === "rules") text += `\nNext: review these with the user; ask about CONFLICT merchants (view="conflicts"); then apply with set_transaction_category.`;
      return { content: [{ type: "text", text }] };
    }

    // ── set_transaction_category (WRITE, batch) ─────────────────────────────
    if (request.params.name === "set_transaction_category") {
      const a = request.params.arguments ?? {};
      const confirm = a.confirm === true;
      const changes = Array.isArray(a.changes) ? (a.changes as any[]) : [];
      if (changes.length < 1 || changes.length > 25) throw new Error("changes must contain 1 to 25 items.");

      // 1) resolve + validate everything BEFORE any write
      const plan: { id: string; state: accounts.TransactionState; catId: string; subId: string; label: string }[] = [];
      const problems: string[] = [];
      const seen = new Set<string>();
      for (const [i, c] of changes.entries()) {
        const id = String(c?.transactionId ?? "");
        try {
          if (seen.has(id)) throw new Error("listed twice");
          seen.add(id);
          const state = await accounts.getTransactionState(foldAccountId, id);
          const r = resolveCategory(state.type, c.category, c.subcategory);
          plan.push({ id, state, catId: r.category.id, subId: r.subcategory.id,
            label: r.subcategory.name.toLowerCase() === r.category.name.toLowerCase() ? r.category.name : `${r.category.name} / ${r.subcategory.name}` });
        } catch (err: any) {
          problems.push(`#${i + 1} ${id.slice(0, 8) || "(no id)"}: ${err.message}`);
        }
      }
      if (problems.length) {
        return { content: [{ type: "text", text: `No changes were made — fix these first:\n${problems.join("\n")}` }] };
      }

      const line = (p: (typeof plan)[number]) =>
        `${p.state.type === "INCOMING" ? "+" : "-"}${fmtAmount(p.state.amount)} | ${truncate(p.state.narration, 40)} | ` +
        `${describeCategory(p.state.category?.id, p.state.category?.subcategory_id)} → ${p.label}`;
      const todo = plan.filter((p) => !(p.state.category?.id === p.catId && p.state.category?.subcategory_id === p.subId));

      if (!confirm) {
        return { content: [{ type: "text", text:
          `PREVIEW ONLY — nothing was changed.\n` + plan.map((p) => `• ${line(p)}${todo.includes(p) ? "" : " (already set)"}`).join("\n") +
          `\n${todo.length ? `Would update ${todo.length} transaction${todo.length === 1 ? "" : "s"}. Call again with confirm=true to apply.` : "Nothing to change."}` }] };
      }

      // 2) apply sequentially, report each outcome
      const done: string[] = [], failed: string[] = [];
      for (const p of todo) {
        try {
          const r = await accounts.writeTransaction(foldAccountId, p.id, { kind: "category", categoryId: p.catId, subcategoryId: p.subId }, false);
          const ok = r.after?.category?.id === p.catId && r.after?.category?.subcategory_id === p.subId;
          (ok ? done : failed).push(ok ? `• ${line(p)}` : `• ${line(p)} — Fold did not report the new category`);
        } catch (err: any) {
          failed.push(`• ${line(p)} — ${err.message}`);
        }
      }
      return { content: [{ type: "text", text:
        `${failed.length ? "Partly done" : "Done"}: ${done.length} updated${plan.length - todo.length ? `, ${plan.length - todo.length} already set` : ""}${failed.length ? `, ${failed.length} failed` : ""}.\n` +
        done.join("\n") + (failed.length ? `\nFAILED:\n${failed.join("\n")}` : "") +
        `\n(Local synced copy updates on your next sync_fold_data.)` }] };
    }

    // ── set_transaction_merchant (WRITE) ────────────────────────────────────
    if (request.params.name === "set_transaction_merchant") {
      const a = request.params.arguments ?? {};
      const transactionId = String(a.transactionId ?? "");
      const query = String(a.merchant ?? "").trim();
      if (!query) throw new Error("merchant (search text) is required.");
      const confirm = a.confirm === true;

      const state = await accounts.getTransactionState(foldAccountId, transactionId);
      const results = await accounts.searchMerchants(foldAccountId, query);
      let chosen = a.merchantId ? results.find((m) => m.id === a.merchantId) : undefined;
      if (a.merchantId && !chosen) throw new Error("merchantId wasn't among the matches for that search text. Search again and pick one from the list.");
      if (!chosen) {
        const exact = results.filter((m) => m.name.toLowerCase() === query.toLowerCase());
        chosen = exact.length === 1 ? exact[0] : results.length === 1 ? results[0] : undefined;
      }
      const desc = `${state.type === "INCOMING" ? "+" : "-"}${fmtAmount(state.amount)} | ${truncate(state.narration, 50)} | current merchant: ${state.merchant?.name ?? "(none)"}`;

      if (!chosen) {
        return { content: [{ type: "text", text: results.length
          ? `${desc}\nSeveral merchants match "${query}". Ask the user which one, then call again with merchantId:\n` +
            results.map((m) => `• ${m.name} (${m.type}) [merchantId: ${m.id}]`).join("\n")
          : `${desc}\nNo merchant in Fold's directory matches "${query}". Try a shorter name.` }] };
      }
      if (!confirm) {
        const same = state.merchant?.id === chosen.id;
        return { content: [{ type: "text", text: `PREVIEW ONLY — nothing was changed.\n${desc}\n` +
          (same ? "Already set to that merchant." : `Would change the merchant to "${chosen.name}" (${chosen.type}). Call again with confirm=true to apply.`) }] };
      }
      const r = await accounts.writeTransaction(foldAccountId, transactionId, { kind: "merchant", merchant: chosen }, false);
      if (!r.changed) return { content: [{ type: "text", text: `No change needed — already set to "${chosen.name}".` }] };
      const ok = r.after?.merchant?.id === chosen.id;
      return { content: [{ type: "text", text: `${ok ? "Done" : "WARNING: Fold did not report the expected state"}: merchant ${r.before.merchant?.name ?? "(none)"} → ${chosen.name}.` }] };
    }

    // ── Write tools: bookmark_transaction / set_transaction_note / set_cash_flow_exclusion ──
    if (WRITE_TOOLS.has(request.params.name)) {
      const args = request.params.arguments ?? {};
      const transactionId = String(args.transactionId ?? "");
      const confirm = args.confirm === true;

      let change: accounts.TransactionChange;
      let verb: string;
      if (request.params.name === "bookmark_transaction") {
        const v = args.bookmarked !== false;
        change = { kind: "bookmark", value: v };
        verb = v ? "add a bookmark to" : "remove the bookmark from";
      } else if (request.params.name === "set_transaction_note") {
        if (typeof args.note !== "string") throw new Error("note (string) is required.");
        change = { kind: "note", value: args.note };
        verb = args.note === "" ? "clear the note on" : `set the note on`;
      } else {
        if (typeof args.excluded !== "boolean") throw new Error("excluded (true/false) is required.");
        change = { kind: "cashflow_excluded", value: args.excluded };
        verb = args.excluded ? "exclude from cash flow" : "include in cash flow again";
      }

      const r = await accounts.writeTransaction(foldAccountId, transactionId, change, !confirm);
      const b = r.before;
      const desc = `${b.type === "INCOMING" ? "+" : "-"}${fmtAmount(b.amount)} | ${truncate(b.narration, 60)}`;
      const detail = change.kind === "note" ? ` to "${truncate(change.value, 80)}"` : "";

      if (!confirm) {
        return { content: [{ type: "text", text:
          `PREVIEW ONLY — nothing was changed.\n${desc}\n` +
          (r.changed
            ? `Would ${verb} this transaction${detail}. Call again with confirm=true to apply.`
            : "Already in the requested state; no change needed.") }] };
      }
      if (!r.changed) {
        return { content: [{ type: "text", text: `No change needed — already in the requested state.\n${desc}` }] };
      }
      const a = r.after!;
      const confirmed =
        change.kind === "bookmark" ? a.is_bookmarked === change.value :
        change.kind === "note" ? (a.notes ?? "") === change.value :
        a.excluded_from_cash_flow === change.value;
      return { content: [{ type: "text", text:
        `${confirmed ? "Done" : "WARNING: Fold did not report the expected state"}: ${desc}\n` +
        `Applied: ${verb} this transaction${detail}. (Local synced copy updates on your next sync_fold_data.)` }] };
    }

    // ── check_for_updates ───────────────────────────────────────────────────
    if (request.params.name === "check_for_updates") {
      return { content: [{ type: "text", text: await checkForUpdates(cliDir) }] };
    }

    // ── get_weekly_digest ───────────────────────────────────────────────────
    if (request.params.name === "get_weekly_digest") {
      const weeksBack = Math.max(0, Math.min(Number(request.params.arguments?.weeksBack ?? 0), 52));
      const today = new Date();

      const weekEndMs   = today.getTime() - weeksBack * 7 * 864e5;
      const weekEndStr   = new Date(weekEndMs).toISOString().slice(0, 10);
      const weekStartStr = new Date(weekEndMs - 6 * 864e5).toISOString().slice(0, 10);

      // Baseline: 3 prior weeks for rolling average
      const baselineEndStr   = new Date(weekEndMs - 7 * 864e5).toISOString().slice(0, 10);
      const baselineStartStr = new Date(weekEndMs - 4 * 7 * 864e5).toISOString().slice(0, 10);

      const weekRows = await runQuery<any>(
        `SELECT date(timestamp) as day,
                SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing,
                SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY day ORDER BY day ASC`,
        [weekStartStr, weekEndStr]
      );

      const [baseline] = await runQuery<any>(
        `SELECT SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as total_outgoing
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?`,
        [baselineStartStr, baselineEndStr]
      );

      const topMerchants = await runQuery<any>(
        `SELECT merchant, SUM(amount) as total, COUNT(*) as cnt
         FROM transactions
         WHERE type = 'OUTGOING' AND date(timestamp) >= ? AND date(timestamp) <= ?
           AND merchant IS NOT NULL AND merchant != ''
         GROUP BY merchant ORDER BY total DESC LIMIT 5`,
        [weekStartStr, weekEndStr]
      );

      const ninetyDaysAgo = new Date(today.getTime() - 90 * 864e5).toISOString().slice(0, 10);
      // Aliased FROM + JOIN subquery on transactions — auto-scoping can't handle this
      // safely (see scopeSql in db.ts), so both occurrences are scoped explicitly here.
      const unusualRows = await runQueryManual<any>(
        `SELECT t.timestamp, t.merchant, t.amount, stats.avg_amount,
                ROUND(CAST(t.amount AS REAL) / stats.avg_amount, 1) as multiplier
         FROM transactions t
         JOIN (
           SELECT merchant, AVG(amount) as avg_amount, COUNT(*) as tx_count
           FROM transactions
           WHERE fold_account_id = ? AND type = 'OUTGOING' AND merchant IS NOT NULL AND merchant != ''
             AND date(timestamp) >= ?
           GROUP BY merchant HAVING COUNT(*) >= 3
         ) stats ON t.merchant = stats.merchant
         WHERE t.fold_account_id = ? AND t.type = 'OUTGOING'
           AND date(t.timestamp) >= ? AND date(t.timestamp) <= ?
           AND t.amount >= stats.avg_amount * 2.5
         ORDER BY multiplier DESC LIMIT 5`,
        (foldAccountId) => [foldAccountId, ninetyDaysAgo, foldAccountId, weekStartStr, weekEndStr]
      );

      const weekDayMap = new Map<string, { outgoing: number; incoming: number }>();
      let weekOutgoing = 0, weekIncoming = 0;
      for (const r of weekRows) {
        weekDayMap.set(r.day, r);
        weekOutgoing += r.outgoing;
        weekIncoming += r.incoming;
      }

      const avgWeeklySpend = (baseline.total_outgoing ?? 0) / 3;
      const vsAvg = avgWeeklySpend > 0
        ? (((weekOutgoing - avgWeeklySpend) / avgWeeklySpend) * 100).toFixed(0)
        : null;

      const label = weeksBack === 0 ? "This week" : `Week of ${weekStartStr}`;
      let text = `Weekly digest — ${label} (${weekStartStr} → ${weekEndStr})\n`;
      text += "─".repeat(55) + "\n\n";
      text += `Total spending:   ${fmtAmount(weekOutgoing)}`;
      if (vsAvg !== null) {
        const sign = Number(vsAvg) >= 0 ? "+" : "";
        text += `  (${sign}${vsAvg}% vs 3-week avg of ${fmtAmount(avgWeeklySpend)})`;
      }
      text += `\nTotal income:     ${fmtAmount(weekIncoming)}\n`;
      text += `Avg daily spend:  ${fmtAmount(weekOutgoing / 7)}\n\n`;

      text += `Day-by-day:\n`;
      const cur = new Date(weekStartStr + "T00:00:00Z");
      const wEnd = new Date(weekEndStr + "T00:00:00Z");
      while (cur <= wEnd) {
        const d = cur.toISOString().slice(0, 10);
        const out = weekDayMap.get(d)?.outgoing ?? 0;
        const bar = out > 0 ? "▓".repeat(Math.min(Math.round(out / 500), 20)) : "·";
        text += `  ${d}  ${fmtAmount(out).padStart(10)}  ${bar}\n`;
        cur.setUTCDate(cur.getUTCDate() + 1);
      }

      if (topMerchants.length > 0) {
        text += `\nTop merchants:\n`;
        topMerchants.forEach((m: any, i: number) => {
          text += `  ${i + 1}. ${truncate(cleanMerchant(m.merchant), 35).padEnd(37)} ${fmtAmount(m.total)}  (${m.cnt} txns)\n`;
        });
      }

      if (unusualRows.length > 0) {
        text += `\n⚠️  Unusual charges this week:\n`;
        unusualRows.forEach((r: any) => {
          text += `  ${(r.timestamp as string).slice(0, 10)} | ${fmtAmount(r.amount)} | ${truncate(r.merchant, 30)} — ${r.multiplier}x your usual ${fmtAmount(r.avg_amount)}\n`;
        });
      }

      return { content: [{ type: "text", text }] };
    }

    // ── get_tax_year_report ─────────────────────────────────────────────────
    if (request.params.name === "get_tax_year_report") {
      const today = new Date();
      const currentMonth = today.getMonth() + 1;
      const currentYear  = today.getFullYear();
      const defaultFYStart = currentMonth >= 4 ? currentYear : currentYear - 1;
      const fyStartYear = Number(request.params.arguments?.year ?? defaultFYStart);

      const startDate = `${fyStartYear}-04-01`;
      const endDate   = `${fyStartYear + 1}-03-31`;
      const fyLabel   = `FY ${fyStartYear}-${String(fyStartYear + 1).slice(2)}`;

      const [summary] = await runQuery<any>(
        `SELECT SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as total_incoming,
                SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as total_outgoing,
                COUNT(*) as tx_count
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?`,
        [startDate, endDate]
      );

      const monthRows = await runQuery<any>(
        `SELECT strftime('%Y-%m', timestamp) as month,
                SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming,
                SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY month ORDER BY month ASC`,
        [startDate, endDate]
      );

      const topMerchants = await runQuery<any>(
        `SELECT merchant, SUM(amount) as total, COUNT(*) as cnt
         FROM transactions
         WHERE type = 'OUTGOING' AND date(timestamp) >= ? AND date(timestamp) <= ?
           AND merchant IS NOT NULL AND merchant != ''
         GROUP BY merchant ORDER BY total DESC LIMIT 10`,
        [startDate, endDate]
      );

      const incoming = summary.total_incoming || 0;
      const outgoing = summary.total_outgoing || 0;
      const savings  = incoming - outgoing;
      const savingsRate = incoming > 0 ? ((savings / incoming) * 100).toFixed(1) : "N/A";
      const isComplete = today.toISOString().slice(0, 10) > endDate;
      const completionNote = isComplete ? "" : ` (in progress — FY ends ${endDate})`;

      let text = `${fyLabel} Report${completionNote}\n`;
      text += "─".repeat(50) + "\n\n";
      text += `Total income:    ${fmtAmount(incoming)}\n`;
      text += `Total spending:  ${fmtAmount(outgoing)}\n`;
      text += `Net savings:     ${savings >= 0 ? "+" : "-"}${fmtAmount(savings)}\n`;
      text += `Savings rate:    ${savingsRate}%\n`;
      text += `Transactions:    ${(summary.tx_count as number).toLocaleString()}\n\n`;

      if (monthRows.length > 0) {
        text += `Month-by-month:\n`;
        for (const r of monthRows) {
          const net = r.incoming - r.outgoing;
          const pad = (s: string) => s.padStart(12);
          text += `  ${r.month}  In: ${pad(fmtAmount(r.incoming))}  Out: ${pad(fmtAmount(r.outgoing))}  Net: ${pad((net >= 0 ? "+" : "-") + fmtAmount(net))}\n`;
        }
        text += "\n";
      }

      if (topMerchants.length > 0) {
        text += `Top 10 merchants by spend:\n`;
        topMerchants.forEach((m: any, i: number) => {
          const pct = outgoing > 0 ? ((m.total / outgoing) * 100).toFixed(1) : "0.0";
          text += `  ${String(i + 1).padStart(2)}. ${truncate(m.merchant, 35).padEnd(37)} ${fmtAmount(m.total).padStart(12)} (${pct}%)\n`;
        });
      }

      return { content: [{ type: "text", text }] };
    }

    // ── get_unusual_transactions ────────────────────────────────────────────
    if (request.params.name === "get_unusual_transactions") {
      const today         = new Date().toISOString().slice(0, 10);
      const ninetyDaysAgo = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
      const startDate  = (request.params.arguments?.startDate  as string) || ninetyDaysAgo;
      const endDate    = (request.params.arguments?.endDate    as string) || today;
      const multiplier = Number(request.params.arguments?.multiplier ?? 2.5);
      const minHistory = Number(request.params.arguments?.minHistory ?? 3);
      const limit      = Math.min(Number(request.params.arguments?.limit ?? 20), 100);

      // Aliased FROM + JOIN subquery on transactions — see the identical note in
      // get_weekly_digest above. Both occurrences are scoped explicitly here.
      const rows = await runQueryManual<any>(
        `SELECT t.uuid, t.timestamp, t.merchant, t.amount,
                stats.avg_amount, stats.tx_count,
                ROUND(CAST(t.amount AS REAL) / stats.avg_amount, 1) as multiplier
         FROM transactions t
         JOIN (
           SELECT merchant, AVG(amount) as avg_amount, COUNT(*) as tx_count
           FROM transactions
           WHERE fold_account_id = ? AND type = 'OUTGOING' AND merchant IS NOT NULL AND merchant != ''
             AND date(timestamp) >= ? AND date(timestamp) <= ?
           GROUP BY merchant HAVING COUNT(*) >= ?
         ) stats ON t.merchant = stats.merchant
         WHERE t.fold_account_id = ? AND t.type = 'OUTGOING'
           AND date(t.timestamp) >= ? AND date(t.timestamp) <= ?
           AND t.amount >= stats.avg_amount * ?
         ORDER BY multiplier DESC
         LIMIT ?`,
        (foldAccountId) => [foldAccountId, startDate, endDate, minHistory, foldAccountId, startDate, endDate, multiplier, limit]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No unusual transactions found (${startDate} → ${endDate}, threshold: ${multiplier}x above average, min ${minHistory} past transactions).` }] };
      }

      let text = `Unusual transactions (${startDate} → ${endDate}) — above ${multiplier}x merchant average:\n\n`;
      rows.forEach((r: any) => {
        text += `${(r.timestamp as string).slice(0, 10)} | ${fmtAmount(r.amount)} | ${truncate(r.merchant, 35)}\n`;
        text += `   ${r.multiplier}x your usual ${fmtAmount(r.avg_amount)} avg (based on ${r.tx_count} transactions)\n`;
      });

      return { content: [{ type: "text", text }] };
    }

    // ── get_category_breakdown ──────────────────────────────────────────────
    if (request.params.name === "get_category_breakdown") {
      const today         = new Date().toISOString().slice(0, 10);
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const startDate = (request.params.arguments?.startDate as string) || thirtyDaysAgo;
      const endDate   = (request.params.arguments?.endDate   as string) || today;

      const rows = await runQuery<any>(
        `SELECT merchant, category, SUM(amount) as total, COUNT(*) as cnt
         FROM transactions
         WHERE type = 'OUTGOING' AND merchant IS NOT NULL AND merchant != ''
           AND date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY merchant, category`,
        [startDate, endDate]
      );

      interface CatData { total: number; count: number; merchantAmounts: Map<string, number> }
      const cats = new Map<string, CatData>();
      let grandTotal = 0;

      for (const r of rows) {
        const cat = categorize(r.category, r.merchant as string);
        if (!cats.has(cat)) cats.set(cat, { total: 0, count: 0, merchantAmounts: new Map() });
        const d = cats.get(cat)!;
        d.total += r.total;
        d.count += r.cnt;
        d.merchantAmounts.set(r.merchant, (d.merchantAmounts.get(r.merchant) ?? 0) + r.total);
        grandTotal += r.total;
      }

      const sorted = [...cats.entries()].sort((a, b) => b[1].total - a[1].total);

      let text = `Category breakdown (${startDate} → ${endDate}):\n\n`;
      for (const [cat, d] of sorted) {
        const pct = grandTotal > 0 ? ((d.total / grandTotal) * 100).toFixed(1) : "0.0";
        text += `${cat.padEnd(20)} ${fmtAmount(d.total).padStart(12)}  (${pct.padStart(5)}%)  ${d.count} txns\n`;
        const top3 = [...d.merchantAmounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([m]) => truncate(m, 20))
          .join(", ");
        text += `  └─ ${top3}\n`;
      }
      text += `\n${"TOTAL".padEnd(20)} ${fmtAmount(grandTotal).padStart(12)}\n`;

      return { content: [{ type: "text", text }] };
    }

    // ── get_spending_streak ─────────────────────────────────────────────────
    if (request.params.name === "get_spending_streak") {
      const threshold = Number(request.params.arguments?.threshold ?? 1000);
      const lookback  = Math.min(Number(request.params.arguments?.lookback ?? 90), 365);

      const today = new Date();
      const todayStr  = today.toISOString().slice(0, 10);
      const startDate = new Date(today.getTime() - lookback * 864e5).toISOString().slice(0, 10);

      const rows = await runQuery<any>(
        `SELECT date(timestamp) as day, SUM(amount) as total
         FROM transactions
         WHERE type = 'OUTGOING' AND date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY day`,
        [startDate, todayStr]
      );

      const spendMap = new Map<string, number>();
      for (const r of rows) spendMap.set(r.day as string, r.total as number);

      // Build ordered list of all dates in range
      const allDates: string[] = [];
      const cur = new Date(startDate + "T00:00:00Z");
      const end = new Date(todayStr + "T00:00:00Z");
      while (cur <= end) {
        allDates.push(cur.toISOString().slice(0, 10));
        cur.setUTCDate(cur.getUTCDate() + 1);
      }

      // Current streak (from today backwards)
      let currentStreak = 0;
      for (let i = allDates.length - 1; i >= 0; i--) {
        if ((spendMap.get(allDates[i]) ?? 0) <= threshold) currentStreak++;
        else break;
      }

      // Longest streak in the period
      let longestStreak = 0, run = 0;
      for (const d of allDates) {
        if ((spendMap.get(d) ?? 0) <= threshold) { run++; if (run > longestStreak) longestStreak = run; }
        else run = 0;
      }

      const threshFmt = fmtAmount(threshold);
      let text = `Spending streak (days under ${threshFmt}/day):\n\n`;
      text += `Current streak:       ${currentStreak} day${currentStreak !== 1 ? "s" : ""}\n`;
      text += `Longest in ${lookback} days:  ${longestStreak} day${longestStreak !== 1 ? "s" : ""}\n`;

      if (currentStreak >= 7)      text += `\n🔥 A full week-long streak — solid!`;
      else if (currentStreak >= 3) text += `\n💪 ${currentStreak} days in a row.`;
      else if (currentStreak === 0) text += `\nToday was over ${threshFmt}.`;

      text += `\n\nLast 7 days:\n`;
      for (const d of allDates.slice(-7)) {
        const spend = spendMap.get(d) ?? 0;
        text += `  ${spend <= threshold ? "✅" : "❌"} ${d}  ${fmtAmount(spend)}\n`;
      }

      return { content: [{ type: "text", text }] };
    }

    // ── get_recurring_merchants ─────────────────────────────────────────────
    if (request.params.name === "get_recurring_merchants") {
      const today          = new Date().toISOString().slice(0, 10);
      const twelveMonthsAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
      const startDate = (request.params.arguments?.startDate as string) || twelveMonthsAgo;
      const endDate   = (request.params.arguments?.endDate   as string) || today;
      const minMonths = Number(request.params.arguments?.minMonths ?? 3);
      const limit     = Math.min(Number(request.params.arguments?.limit ?? 20), 100);

      const rows = await runQuery<any>(
        `SELECT merchant,
                COUNT(DISTINCT strftime('%Y-%m', timestamp)) as months_active,
                COUNT(*) as total_transactions,
                ROUND(AVG(amount), 0) as avg_amount,
                SUM(amount) as total_spent,
                MIN(date(timestamp)) as first_seen,
                MAX(date(timestamp)) as last_seen
         FROM transactions
         WHERE type = 'OUTGOING'
           AND merchant IS NOT NULL AND merchant != ''
           AND date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY merchant
         HAVING COUNT(DISTINCT strftime('%Y-%m', timestamp)) >= ?
         ORDER BY months_active DESC, avg_amount DESC
         LIMIT ?`,
        [startDate, endDate, minMonths, limit]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No recurring merchants found (${startDate} → ${endDate}, min ${minMonths} months).` }] };
      }

      let text = `Recurring merchants (${startDate} → ${endDate}, appearing in ${minMonths}+ months):\n\n`;
      rows.forEach((r: any, i: number) => {
        text += `${i + 1}. ${truncate(cleanMerchant(r.merchant), 40)}\n`;
        text += `   ${r.months_active} months | ${fmtAmount(r.avg_amount)}/time avg | ${fmtAmount(r.total_spent)} total | ${r.total_transactions} txns\n`;
        text += `   Active: ${r.first_seen} → ${r.last_seen}\n`;
      });

      return { content: [{ type: "text", text }] };
    }

    // ── compare_periods ─────────────────────────────────────────────────────
    if (request.params.name === "compare_periods") {
      const today = new Date();
      const todayStr = today.toISOString().slice(0, 10);

      // Default period 1: this month so far
      const thisMonthStart = `${todayStr.slice(0, 7)}-01`;
      // Default period 2: full previous month
      const prevMonthDate  = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const prevMonthStart = prevMonthDate.toISOString().slice(0, 7) + "-01";
      const prevMonthEnd   = new Date(today.getFullYear(), today.getMonth(), 0).toISOString().slice(0, 10);

      const p1Start         = (request.params.arguments?.period1Start as string) || thisMonthStart;
      const p1End           = (request.params.arguments?.period1End   as string) || todayStr;
      const p2Start         = (request.params.arguments?.period2Start as string) || prevMonthStart;
      const p2End           = (request.params.arguments?.period2End   as string) || prevMonthEnd;
      const excludeTransfers = Boolean(request.params.arguments?.excludeTransfers);
      const xferClause       = excludeTransfers ? " AND excluded_from_cash_flow = 0" : "";

      async function periodStats(start: string, end: string) {
        const [s] = await runQuery<any>(
          `SELECT SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming,
                  SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing,
                  COUNT(*) as tx_count
           FROM transactions
           WHERE date(timestamp) >= ? AND date(timestamp) <= ?${xferClause}`,
          [start, end]
        );
        const days = Math.max(1, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 864e5) + 1);
        return { incoming: s.incoming || 0, outgoing: s.outgoing || 0, tx_count: s.tx_count || 0, days };
      }

      const [p1, p2] = await Promise.all([periodStats(p1Start, p1End), periodStats(p2Start, p2End)]);

      function pctChange(a: number, b: number): string {
        if (b === 0) return "N/A";
        const pct = ((a - b) / b * 100).toFixed(0);
        return (Number(pct) >= 0 ? "+" : "") + pct + "%";
      }

      const xferNote = excludeTransfers ? " (transfers excluded)" : "";
      let text = `Period comparison${xferNote}:\n\n`;
      const col1 = `${p1Start} → ${p1End}`.padEnd(26);
      const col2 = `${p2Start} → ${p2End}`.padEnd(26);
      text += `                       ${col1}  ${col2}  Change\n`;
      text += `${"─".repeat(90)}\n`;

      const rows2 = [
        ["Spending",    fmtAmount(p1.outgoing),        fmtAmount(p2.outgoing),        pctChange(p1.outgoing, p2.outgoing)],
        ["Income",      fmtAmount(p1.incoming),        fmtAmount(p2.incoming),        pctChange(p1.incoming, p2.incoming)],
        ["Net",         (p1.incoming - p1.outgoing >= 0 ? "+" : "-") + fmtAmount(p1.incoming - p1.outgoing),
                        (p2.incoming - p2.outgoing >= 0 ? "+" : "-") + fmtAmount(p2.incoming - p2.outgoing), ""],
        ["Avg/day",     fmtAmount(p1.outgoing / p1.days), fmtAmount(p2.outgoing / p2.days), pctChange(p1.outgoing / p1.days, p2.outgoing / p2.days)],
        ["Transactions",String(p1.tx_count),            String(p2.tx_count),            pctChange(p1.tx_count, p2.tx_count)],
      ];

      for (const [label, v1, v2, chg] of rows2) {
        text += `${label.padEnd(15)} ${v1.padStart(18)}  ${v2.padStart(26)}  ${chg}\n`;
      }

      return { content: [{ type: "text", text }] };
    }

    // ── get_spending_forecast ────────────────────────────────────────────────
    if (request.params.name === "get_spending_forecast") {
      const excludeTransfers = Boolean(request.params.arguments?.excludeTransfers);
      const xferClause       = excludeTransfers ? " AND excluded_from_cash_flow = 0" : "";

      const today = new Date();
      const todayStr       = today.toISOString().slice(0, 10);
      const monthStart     = `${todayStr.slice(0, 7)}-01`;
      const dayOfMonth     = today.getDate();
      const daysInMonth    = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();

      // Previous month
      const prevMonthDate  = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const prevStart      = prevMonthDate.toISOString().slice(0, 7) + "-01";
      const prevEnd        = new Date(today.getFullYear(), today.getMonth(), 0).toISOString().slice(0, 10);

      const [[current], [prev]] = await Promise.all([
        runQuery<any>(
          `SELECT SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing,
                  SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming
           FROM transactions
           WHERE date(timestamp) >= ? AND date(timestamp) <= ?${xferClause}`,
          [monthStart, todayStr]
        ),
        runQuery<any>(
          `SELECT SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing
           FROM transactions
           WHERE date(timestamp) >= ? AND date(timestamp) <= ?${xferClause}`,
          [prevStart, prevEnd]
        ),
      ]);

      const spentSoFar  = current.outgoing || 0;
      const incomeSoFar = current.incoming || 0;
      const projected   = dayOfMonth > 0 ? Math.round((spentSoFar / dayOfMonth) * daysInMonth) : 0;
      const lastMonth   = prev.outgoing || 0;
      const vsLastMonth = lastMonth > 0 ? (((projected - lastMonth) / lastMonth) * 100).toFixed(0) : null;

      const xferNote = excludeTransfers ? " (transfers excluded)" : "";
      let text = `Spending forecast — ${todayStr.slice(0, 7)}${xferNote}:\n\n`;
      text += `Day ${dayOfMonth} of ${daysInMonth}\n\n`;
      text += `Spent so far:    ${fmtAmount(spentSoFar)}\n`;
      text += `Income so far:   ${fmtAmount(incomeSoFar)}\n`;
      text += `Projected total: ${fmtAmount(projected)}`;
      if (vsLastMonth !== null) {
        const sign = Number(vsLastMonth) >= 0 ? "+" : "";
        text += `  (${sign}${vsLastMonth}% vs last month's ${fmtAmount(lastMonth)})`;
      }
      text += `\n\nDaily pace:      ${fmtAmount(Math.round(spentSoFar / dayOfMonth))}/day\n`;
      text += `Remaining days:  ${daysInMonth - dayOfMonth}\n`;
      text += `Budget to stay flat: ${fmtAmount(Math.max(0, lastMonth - spentSoFar))} left to match last month\n`;

      return { content: [{ type: "text", text }] };
    }

    // ── get_account_breakdown ────────────────────────────────────────────────
    if (request.params.name === "get_account_breakdown") {
      const today         = new Date().toISOString().slice(0, 10);
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const startDate = (request.params.arguments?.startDate as string) || thirtyDaysAgo;
      const endDate   = (request.params.arguments?.endDate   as string) || today;

      const rows = await runQuery<any>(
        `SELECT account_id,
                SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing,
                SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming,
                COUNT(*) as tx_count,
                MAX(date(timestamp)) as last_activity
         FROM transactions
         WHERE account_id IS NOT NULL AND account_id != ''
           AND date(timestamp) >= ? AND date(timestamp) <= ?
         GROUP BY account_id
         ORDER BY outgoing DESC`,
        [startDate, endDate]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No transactions with account data found from ${startDate} to ${endDate}.` }] };
      }

      let text = `Account breakdown (${startDate} → ${endDate}):\n`;
      text += `(Accounts shown by UUID — label them once you identify which is which)\n\n`;
      rows.forEach((r: any, i: number) => {
        const net = r.incoming - r.outgoing;
        const shortId = (r.account_id as string).slice(0, 8) + "…";
        text += `Account ${i + 1}  [${shortId}]\n`;
        text += `  Spending:  ${fmtAmount(r.outgoing)}\n`;
        text += `  Income:    ${fmtAmount(r.incoming)}\n`;
        text += `  Net:       ${net >= 0 ? "+" : "-"}${fmtAmount(net)}\n`;
        text += `  Txns:      ${r.tx_count}  |  Last active: ${r.last_activity}\n\n`;
      });

      return { content: [{ type: "text", text }] };
    }

    // ── get_day_of_week_patterns ─────────────────────────────────────────────
    if (request.params.name === "get_day_of_week_patterns") {
      const today        = new Date().toISOString().slice(0, 10);
      const ninetyDaysAgo = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
      const startDate = (request.params.arguments?.startDate as string) || ninetyDaysAgo;
      const endDate   = (request.params.arguments?.endDate   as string) || today;
      const groupBy   = (request.params.arguments?.groupBy   as string) === "monthday" ? "monthday" : "weekday";

      if (groupBy === "weekday") {
        const rows = await runQuery<any>(
          `SELECT strftime('%w', timestamp) as dow,
                  COUNT(DISTINCT date(timestamp)) as days_sampled,
                  SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as total_out,
                  COUNT(CASE WHEN type = 'OUTGOING' THEN 1 END) as tx_count
           FROM transactions
           WHERE date(timestamp) >= ? AND date(timestamp) <= ?
           GROUP BY dow ORDER BY dow`,
          [startDate, endDate]
        );

        const DOW_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        const allDow = Array.from({ length: 7 }, (_, i) => {
          const r = rows.find((row: any) => Number(row.dow) === i);
          return { label: DOW_LABELS[i], days: r?.days_sampled ?? 0, total: r?.total_out ?? 0, txns: r?.tx_count ?? 0 };
        });

        const avgPerDay = allDow.map(d => d.days > 0 ? d.total / d.days : 0);
        const maxAvg    = Math.max(...avgPerDay, 1);

        let text = `Day-of-week spending patterns (${startDate} → ${endDate}):\n\n`;
        allDow.forEach((d, i) => {
          const avg = avgPerDay[i];
          const bar = avg > 0 ? "█".repeat(Math.round((avg / maxAvg) * 15)) : "·";
          text += `${d.label.padEnd(10)} ${fmtAmount(avg).padStart(10)}/day  ${bar}\n`;
        });

        const maxDay = allDow.reduce((a, b, i) => avgPerDay[i] > avgPerDay[a] ? i : a, 0);
        const minDay = allDow.filter((_, i) => avgPerDay[i] > 0).reduce((a, b, i) => {
          const ri = allDow.indexOf(allDow.filter((_, j) => avgPerDay[j] > 0)[i]);
          return avgPerDay[ri] < avgPerDay[a] ? ri : a;
        }, maxDay);

        if (avgPerDay[minDay] > 0 && avgPerDay[maxDay] > avgPerDay[minDay]) {
          const ratio = (avgPerDay[maxDay] / avgPerDay[minDay]).toFixed(1);
          text += `\nYou spend ${ratio}x more on ${allDow[maxDay].label}s than ${allDow[minDay].label}s.`;
        }

        return { content: [{ type: "text", text }] };
      } else {
        // Day of month
        const rows = await runQuery<any>(
          `SELECT CAST(strftime('%d', timestamp) AS INTEGER) as dom,
                  COUNT(DISTINCT date(timestamp)) as days_sampled,
                  SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as total_out
           FROM transactions
           WHERE date(timestamp) >= ? AND date(timestamp) <= ?
           GROUP BY dom ORDER BY dom`,
          [startDate, endDate]
        );

        const maxTotal = Math.max(...rows.map((r: any) => r.total_out), 1);
        let text = `Day-of-month spending patterns (${startDate} → ${endDate}):\n\n`;
        rows.forEach((r: any) => {
          const bar = r.total_out > 0 ? "█".repeat(Math.round((r.total_out / maxTotal) * 15)) : "·";
          text += `Day ${String(r.dom).padStart(2)}  ${fmtAmount(r.total_out / r.days_sampled).padStart(10)}/day  ${bar}\n`;
        });

        return { content: [{ type: "text", text }] };
      }
    }

    // ── full_text_search ─────────────────────────────────────────────────────
    if (request.params.name === "full_text_search") {
      const query     = (request.params.arguments?.query as string) || "";
      const startDate = request.params.arguments?.startDate as string | undefined;
      const endDate   = request.params.arguments?.endDate   as string | undefined;
      const limit     = Math.min(Number(request.params.arguments?.limit ?? 30), 200);

      if (!query.trim()) {
        return { content: [{ type: "text", text: "Please provide a search query." }] };
      }

      // Ensure the FTS index reflects the latest synced rows even if get_sync_status
      // was never called — otherwise a fresh/stale index just returns "no matches".
      await rebuildFtsIfStale().catch(() => {});

      let uuids: string[];

      try {
        const ftsQ = toFtsQuery(query);
        const ftsRows = await runFtsQuery<any>(
          `SELECT uuid FROM tx_fts WHERE tx_fts MATCH ? ORDER BY rank LIMIT ?`,
          [ftsQ, limit * 3]
        );
        uuids = ftsRows.map((r: any) => r.uuid as string);
      } catch {
        // FTS unavailable — fall back to LIKE search across all three text columns
        const like = `%${query}%`;
        const fallbackRows = await runQuery<any>(
          `SELECT uuid FROM transactions
           WHERE (merchant LIKE ? OR narration LIKE ? OR summary LIKE ?)
           ORDER BY timestamp DESC LIMIT ?`,
          [like, like, like, limit]
        );
        uuids = fallbackRows.map((r: any) => r.uuid as string);
      }

      if (!uuids.length) {
        return { content: [{ type: "text", text: `No transactions matched "${query}".` }] };
      }

      // Fetch full rows from main DB, apply date filters, preserve FTS ranking order
      const placeholders = uuids.map(() => "?").join(",");
      const dateConditions: string[] = [];
      const dateParams: any[] = [];
      if (startDate) { dateConditions.push("date(timestamp) >= ?"); dateParams.push(startDate); }
      if (endDate)   { dateConditions.push("date(timestamp) <= ?"); dateParams.push(endDate); }
      const dateWhere = dateConditions.length ? ` AND ${dateConditions.join(" AND ")}` : "";

      const rows = await runQuery<any>(
        `SELECT uuid, amount, timestamp, type, merchant, narration, mode, tags, category, account
         FROM transactions
         WHERE uuid IN (${placeholders})${dateWhere}`,
        [...uuids, ...dateParams]
      );

      // Re-sort by FTS rank (uuids order) then by date within same rank
      const uuidRank = new Map(uuids.map((id, i) => [id, i]));
      rows.sort((a: any, b: any) => {
        const rankDiff = (uuidRank.get(a.uuid) ?? 999) - (uuidRank.get(b.uuid) ?? 999);
        if (rankDiff !== 0) return rankDiff;
        return (b.timestamp as string).localeCompare(a.timestamp as string);
      });

      const displayed = rows.slice(0, limit);
      const note = rows.length > limit ? `\n(showing top ${limit} of ${rows.length} matches)` : "";
      const dateNote = (startDate || endDate) ? ` | date filter: ${startDate ?? "any"} → ${endDate ?? "any"}` : "";

      return {
        content: [{
          type: "text",
          text: `Full-text search: "${query}"${dateNote} — ${displayed.length} result${displayed.length !== 1 ? "s" : ""}${note}\n\n` +
                displayed.map(formatTransaction).join("\n")
        }]
      };
    }

    // ── export_transactions_csv ──────────────────────────────────────────────
    if (request.params.name === "export_transactions_csv") {
      const startDate = request.params.arguments?.startDate as string | undefined;
      const endDate   = request.params.arguments?.endDate   as string | undefined;
      const type      = request.params.arguments?.type      as string | undefined;
      const mode      = request.params.arguments?.mode      as string | undefined;
      const query     = request.params.arguments?.query     as string | undefined;
      const minAmount = request.params.arguments?.minAmount as number | undefined;
      const maxAmount = request.params.arguments?.maxAmount as number | undefined;

      const today = new Date().toISOString().slice(0, 10);
      const defaultPath = path.join(os.homedir(), "Downloads", `fold-export-${today}.csv`);
      const outputPath  = resolveExportPath(request.params.arguments?.outputPath as string | undefined, defaultPath);

      const conditions: string[] = [];
      const params: any[] = [];
      if (startDate)               { conditions.push("date(timestamp) >= ?"); params.push(startDate); }
      if (endDate)                 { conditions.push("date(timestamp) <= ?"); params.push(endDate); }
      if (type)                    { conditions.push("type = ?");             params.push(type.toUpperCase()); }
      if (mode)                    { conditions.push("mode = ?");             params.push(mode.toUpperCase()); }
      if (query)                   { conditions.push("merchant LIKE ?");      params.push(`%${query}%`); }
      if (minAmount !== undefined) { conditions.push("amount >= ?");          params.push(minAmount); }
      if (maxAmount !== undefined) { conditions.push("amount <= ?");          params.push(maxAmount); }

      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const rows = await runQuery<any>(
        `SELECT date(timestamp) as date, merchant, narration, amount, type, mode,
                COALESCE(account_id, '') as account_id, tags, category
         FROM transactions ${where} ORDER BY timestamp DESC`,
        params
      );

      const escape = (v: string | number | null) => {
        const s = String(v ?? "");
        return s.includes(",") || s.includes('"') || s.includes("\n")
          ? `"${s.replace(/"/g, '""')}"`
          : s;
      };
      // Text fields sourced from merchant/bank data are attacker/externally influenceable —
      // neutralize a leading =/+/-/@ so opening the export in Excel/Sheets can't execute a formula.
      const escapeText = (v: string | number | null) => {
        let s = String(v ?? "");
        if (/^[=+\-@]/.test(s)) s = "'" + s;
        return escape(s);
      };

      const header = "date,merchant,narration,amount,type,mode,account_id,category,tags";
      const csvLines = [header];
      for (const r of rows) {
        const merchantRaw = r.merchant || "";
        const tags = parseTags(r.tags).join(";");
        csvLines.push([
          escape(r.date),
          escapeText(cleanMerchant(merchantRaw)),
          escapeText(r.narration || ""),
          escape(r.amount),
          escape(r.type),
          escape(r.mode || ""),
          escape(r.account_id),
          escapeText(categorize(r.category, merchantRaw)),
          escapeText(tags),
        ].join(","));
      }

      fs.writeFileSync(outputPath, csvLines.join("\n") + "\n", "utf8");

      const filterNote = conditions.length
        ? ` | filters: ${[
            startDate ? `from ${startDate}` : "",
            endDate   ? `to ${endDate}`   : "",
            type      ? `type=${type}`    : "",
            mode      ? `mode=${mode}`    : "",
            query     ? `merchant≈${query}` : "",
          ].filter(Boolean).join(", ")}`
        : " | no filters (all transactions)";

      return {
        content: [{
          type: "text",
          text: `✅ Exported ${rows.length.toLocaleString()} transactions to:\n${outputPath}${filterNote}\n\nColumns: date, merchant, narration, amount, type, mode, account_id, category, tags`,
        }]
      };
    }

    // ── get_savings_rate ─────────────────────────────────────────────────────
    if (request.params.name === "get_savings_rate") {
      const today           = new Date().toISOString().slice(0, 10);
      const twelveMonthsAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
      const startDate        = (request.params.arguments?.startDate as string) || twelveMonthsAgo;
      const endDate          = (request.params.arguments?.endDate   as string) || today;
      const excludeTransfers = Boolean(request.params.arguments?.excludeTransfers);
      const xferClause       = excludeTransfers ? " AND excluded_from_cash_flow = 0" : "";

      const rows = await runQuery<any>(
        `SELECT strftime('%Y-%m', timestamp) as month,
                SUM(CASE WHEN type = 'INCOMING' THEN amount ELSE 0 END) as incoming,
                SUM(CASE WHEN type = 'OUTGOING' THEN amount ELSE 0 END) as outgoing
         FROM transactions
         WHERE date(timestamp) >= ? AND date(timestamp) <= ?${xferClause}
         GROUP BY month ORDER BY month ASC`,
        [startDate, endDate]
      );

      if (!rows.length) {
        return { content: [{ type: "text", text: `No transactions found from ${startDate} to ${endDate}.` }] };
      }

      interface MonthData { month: string; incoming: number; outgoing: number; savings: number; rate: number | null }
      const months: MonthData[] = rows.map((r: any) => {
        const incoming = r.incoming as number;
        const outgoing = r.outgoing as number;
        const savings  = incoming - outgoing;
        const rate     = incoming > 0 ? (savings / incoming) * 100 : null;
        return { month: r.month as string, incoming, outgoing, savings, rate };
      });

      // Rolling 3-month average savings rate
      const rolling3: (number | null)[] = months.map((_, i) => {
        const window = months.slice(Math.max(0, i - 2), i + 1).filter(m => m.rate !== null);
        if (!window.length) return null;
        return window.reduce((s, m) => s + m.rate!, 0) / window.length;
      });

      const allRates   = months.filter(m => m.rate !== null).map(m => m.rate!);
      const avgRate    = allRates.length > 0 ? allRates.reduce((s, r) => s + r, 0) / allRates.length : null;
      const negMonths  = months.filter(m => m.savings < 0);
      const xferNote   = excludeTransfers ? " (transfers excluded)" : "";

      // Trend: compare first half avg vs second half avg
      let trendNote = "";
      if (allRates.length >= 4) {
        const half   = Math.floor(allRates.length / 2);
        const early  = allRates.slice(0, half).reduce((s, r) => s + r, 0) / half;
        const recent = allRates.slice(half).reduce((s, r) => s + r, 0) / (allRates.length - half);
        const delta  = recent - early;
        trendNote = Math.abs(delta) < 1 ? "stable" :
          delta > 0 ? `↑ improving (+${delta.toFixed(1)}pp over period)` :
                      `↓ declining (${delta.toFixed(1)}pp over period)`;
      }

      let text = `Savings rate (${startDate} → ${endDate})${xferNote}:\n`;
      if (avgRate !== null) text += `Overall avg: ${avgRate.toFixed(1)}%${trendNote ? `  |  Trend: ${trendNote}` : ""}\n`;
      text += "\n";
      text += `Month    | Income        | Spending      | Savings       | Rate    | 3M Avg\n`;
      text += `---------|---------------|---------------|---------------|---------|---------\n`;

      months.forEach((m, i) => {
        const rateStr = m.rate !== null ? `${m.rate.toFixed(1)}%` : "N/A";
        const r3 = rolling3[i];
        const r3Str = r3 !== null ? `${r3.toFixed(1)}%` : "—";
        const flag = m.savings < 0 ? " ⚠️" : "";
        text += `${m.month}  | ${fmtAmount(m.incoming).padStart(13)} | ${fmtAmount(m.outgoing).padStart(13)} | ${(m.savings >= 0 ? "+" : "-") + fmtAmount(m.savings).padStart(12)} | ${rateStr.padStart(7)} | ${r3Str.padStart(7)}${flag}\n`;
      });

      if (negMonths.length > 0) {
        text += `\n⚠️  Negative savings months (${negMonths.length}): ${negMonths.map(m => m.month).join(", ")}\n`;
        text += `   These months you spent more than you earned. Consider reviewing what drove the deficit.\n`;
      }

      return { content: [{ type: "text", text }] };
    }

      throw new Error(`Unknown tool: ${request.params.name}`);
    });
  } catch (error: any) {
    return {
      content: [{ type: "text", text: `Error: ${error.message}` }],
      isError: true,
    };
  }
});

  return server;
}

// ─── Transport: stdio (Claude Desktop) or HTTP (remote, Claude web/mobile) ──
// Storage backend is auto-selected (storage/index.ts): Turso if TURSO_DATABASE_URL
// is set (connects lazily on first use), otherwise the zero-config local sqlite
// backend, which needs its one-time init() (loads db.sqlite + builds the FTS index)
// before any tool call can run.
async function main() {
  await initStorage();
  console.error(`Fold MCP Server v6.0.0 — storage backend: ${backend}`);

  if (process.env.MCP_TRANSPORT === "http") {
    await startHttpServer();
  } else {
    const server = createServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("Fold MCP Server v6.0.0 running on stdio");
  }
}

/**
 * One MCP session = one Server instance + one StreamableHTTPServerTransport,
 * keyed by the mcp-session-id header the SDK issues on initialize. This is the
 * SDK's documented stateful multi-session pattern — the Server class itself
 * can only ever be connect()ed to a single transport, hence createServer()
 * being called fresh per session below rather than reusing one global server.
 */
const recentRequests: string[] = [];

async function startHttpServer(): Promise<void> {
  const app = express();
  // Render (like Heroku/most PaaS) sits behind a reverse proxy and sets
  // X-Forwarded-For; without this, express-rate-limit (used internally by
  // mcpAuthRouter's /authorize and /token endpoints) refuses to trust it and
  // logs a validation error on every request to those routes.
  app.set("trust proxy", 1);
  app.use(express.json());

  // One line per request (no bodies, no tokens) so a failing connector can be diagnosed from the
  // host's logs: which route, the MCP method / tool name, status code and why a 401 happened.
  app.use((req, res, next) => {
    const t0 = Date.now();
    res.on("finish", () => {
      const b: any = req.body;
      const rpc = b && typeof b === "object" && b.method
        ? ` rpc=${b.method}${b.params?.name ? `:${b.params.name}` : ""}` : "";
      const why = res.statusCode === 401 || res.statusCode === 403
        ? ` www-authenticate=${String(res.getHeader("www-authenticate") ?? "").slice(0, 160)}` : "";
      const line = `[http] ${req.method} ${req.path} -> ${res.statusCode} ${Date.now() - t0}ms${rpc}${why}`;
      console.error(line);
      recentRequests.push(`${new Date().toISOString()} ${line.slice(7)} ua=${String(req.headers["user-agent"] ?? "").slice(0, 60)}`);
      if (recentRequests.length > 200) recentRequests.shift();
    });
    next();
  });

  // Phone-friendly diagnostics when the host's log viewer is hard to reach: the last 200 requests
  // (route, status, timing — no bodies, no tokens). Requires the shared password as ?key=.
  app.get("/debug/requests", (req, res) => {
    const key = String(req.query.key ?? "").trim();
    const want = config.mcpSharedPassword;
    const ok = key.length === want.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want));
    if (!ok) {
      // Temporary aid for phone debugging: say whether the typed key and the stored password differ in length
      // (a stray space/newline is the usual culprit). Reveals only a length, never content.
      if (req.query.key === undefined) return res.status(404).send("Not found");
      const trimmedMatch = key.trim() === want.trim();
      return res.status(404).send(`Not found (key length ${key.length}, stored password length ${want.length}${trimmedMatch ? ", they match once spaces are trimmed" : ""})`);
    }
    const errs = recentErrors.slice().reverse().join("\n");
    res.type("text/plain").send((errs ? `ERRORS:\n${errs}\n\nREQUESTS:\n` : "") + (recentRequests.slice().reverse().join("\n") || "(no requests yet)"));
  });

  const issuerUrl = new URL(config.publicBaseUrl);
  const oauthProvider = new TursoOAuthProvider();
  app.use(mcpAuthRouter({ provider: oauthProvider, issuerUrl }));

  const bearerAuth = requireBearerAuth({ verifier: oauthProvider });

  const transports: Record<string, StreamableHTTPServerTransport> = {};

  app.get("/healthz", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  // Stateless by default: every request gets its own Server + transport and nothing is
  // remembered between requests. Serverless hosts (Deno Deploy, scale-to-zero PaaS) start and
  // stop instances constantly, which wiped the in-memory session map and made clients see
  // "No valid session ID provided". No tool keeps per-session state (account selection lives
  // in the database), so this is safe. Set MCP_STATEFUL=1 to get the old session behaviour.
  const stateful = process.env.MCP_STATEFUL === "1";

  if (!stateful) {
    app.post("/mcp", bearerAuth, async (req, res) => {
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      const server = createServer();
      res.on("close", () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (err) {
        console.error("/mcp stateless request failed:", err);
        if (!res.headersSent) {
          res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
        }
      }
    });
    const notSupported = (_req: express.Request, res: express.Response) => {
      res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed (stateless server)." }, id: null });
    };
    app.get("/mcp", bearerAuth, notSupported);
    app.delete("/mcp", bearerAuth, notSupported);
  }

  app.post("/mcp", bearerAuth, async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    const method = (req.body as any)?.method;
    let transport: StreamableHTTPServerTransport;

    if (sessionId && transports[sessionId]) {
      transport = transports[sessionId];
    } else if (isInitializeRequest(req.body)) {
      // Treat any initialize request as fresh, even if the client attached a
      // stale mcp-session-id (e.g. remembered from before this process
      // restarted — in-memory sessions don't survive a Render restart/sleep).
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (sid) => { transports[sid] = transport; },
      });
      transport.onclose = () => {
        if (transport.sessionId) delete transports[transport.sessionId];
      };
      const server = createServer();
      await server.connect(transport);
    } else {
      console.error(
        `/mcp POST rejected: method=${method ?? "?"} sessionId=${sessionId ?? "(none)"} ` +
        `knownSession=${sessionId ? Boolean(transports[sessionId]) : "n/a"} — client should re-initialize`
      );
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Bad Request: No valid session ID provided" },
        id: null,
      });
      return;
    }

    await transport.handleRequest(req, res, req.body);
  });

  const handleSessionRequest = async (req: express.Request, res: express.Response) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    if (!sessionId || !transports[sessionId]) {
      console.error(`/mcp ${req.method} rejected: sessionId=${sessionId ?? "(none)"} not found in this process`);
      res.status(400).send("Invalid or missing session ID");
      return;
    }
    await transports[sessionId].handleRequest(req, res);
  };

  if (stateful) {
    app.get("/mcp", bearerAuth, handleSessionRequest);
    app.delete("/mcp", bearerAuth, handleSessionRequest);
  }

  app.listen(config.port, () => {
    console.error(`Fold MCP Server v6.0.0 listening on port ${config.port} (HTTP, /mcp)`);
    console.error(accounts.cliSelfCheck());
  });
}

main().catch(async (error) => {
  console.error("Fatal error:", error);
  // On a host where logs are hard to reach (e.g. a phone), exiting silently just shows "failed to start".
  // Instead, keep a tiny server up on PORT so the reason is readable in a browser at /healthz.
  if (process.env.MCP_TRANSPORT === "http" && process.env.PORT) {
    const { createServer } = await import("http");
    const msg = String((error as Error)?.message ?? error).slice(0, 500);
    createServer((_req, res) => {
      res.statusCode = 500;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end(`Fold MCP failed to start:\n${msg}\n`);
    }).listen(Number(process.env.PORT), () => console.error(`Serving startup error on port ${process.env.PORT}`));
    return;
  }
  process.exit(1);
});
