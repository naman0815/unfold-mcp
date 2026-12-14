/**
 * Native (pure TypeScript) client for Fold's private API — used for WRITE tools so they
 * don't depend on the Go CLI binary (which some hosts can't run). Mirrors what the Go
 * client in unfold_cli/api does, using only `fetch`.
 *
 * Fold rotates the refresh token on every refresh, so whenever we refresh we MUST persist
 * the new pair through the TokenStore before using it, or the account gets logged out.
 * To limit rotation we only refresh when the stored access token is rejected (401),
 * and refreshes for one account are serialised with an in-process lock.
 */

export interface FoldCredentials {
  access: string;
  refresh: string;
  deviceHash: string;
  userUuid: string;
}

export interface TokenStore {
  load(): Promise<FoldCredentials>;
  /** Must durably persist the rotated tokens before resolving. */
  saveTokens(access: string, refresh: string): Promise<void>;
}

export interface TransactionState {
  uuid: string;
  amount: number;
  type: string;
  narration: string;
  notes: string | null;
  is_bookmarked: boolean;
  excluded_from_cash_flow: boolean;
}

export function apiBase(): string {
  return (process.env.UNFOLD_API_BASE || "https://api.fold.money/api").replace(/\/$/, "");
}

export class FoldApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertUuid(id: string): void {
  if (!UUID_RE.test(id)) {
    throw new Error("transactionId must be a Fold transaction UUID (the [ID: …] shown in transaction listings).");
  }
}

// One refresh at a time per store, so two concurrent tool calls can't both rotate the token.
const refreshLocks = new WeakMap<TokenStore, Promise<void>>();

export class FoldClient {
  private creds: FoldCredentials | null = null;
  constructor(private store: TokenStore) {}

  private headers(): Record<string, string> {
    const c = this.creds!;
    return {
      "Authorization": `Bearer ${c.access}`,
      "Content-Type": "application/json",
      "User-Agent": "ua/unfold",
      "X-Device-Hash": c.deviceHash,
      "X-Device-Location": "India",
      "X-Device-Name": "unfold",
      "X-Device-Type": "Android",
    };
  }

  private async refreshTokens(): Promise<void> {
    const prior = refreshLocks.get(this.store);
    if (prior) { await prior; this.creds = await this.store.load(); return; }

    const run = (async () => {
      // Re-load: another process (e.g. the Go sync) may have rotated tokens since we read.
      const fresh = await this.store.load();
      this.creds = fresh;
      const res = await fetch(`${apiBase()}/v1/auth/tokens/refresh`, {
        method: "POST", headers: this.headers(),
        body: JSON.stringify({ refresh_token: fresh.refresh }),
      });
      if (!res.ok) throw new FoldApiError(res.status, `Fold token refresh failed (HTTP ${res.status}). The account may need to be re-linked.`);
      const d = (await res.json() as any)?.data;
      if (!d?.access_token || !d?.refresh_token) throw new Error("Fold token refresh returned no tokens.");
      await this.store.saveTokens(d.access_token, d.refresh_token); // persist BEFORE use
      this.creds = { ...fresh, access: d.access_token, refresh: d.refresh_token };
    })();
    refreshLocks.set(this.store, run);
    try { await run; } finally { refreshLocks.delete(this.store); }
  }

  private async request(method: string, path: string, body?: unknown, retried = false): Promise<any> {
    if (!this.creds) this.creds = await this.store.load();
    const res = await fetch(`${apiBase()}${path}`, {
      method, headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 && !retried) {
      await this.refreshTokens();
      return this.request(method, path, body, true);
    }
    const text = await res.text();
    let json: any = {};
    try { json = text ? JSON.parse(text) : {}; } catch { /* non-JSON error body */ }
    if (!res.ok) {
      const msg = json?.error?.message ?? (text.slice(0, 200) || res.statusText);
      throw new FoldApiError(res.status, `Fold rejected ${method} ${path.split("?")[0].replace(/\/[0-9a-f-]{36}/gi, "/{id}")}: HTTP ${res.status} ${msg}`);
    }
    return json;
  }

  private txnPath(): Promise<string> {
    return (async () => { if (!this.creds) this.creds = await this.store.load(); return `/v3/users/${this.creds.userUuid}/transactions`; })();
  }

  private static toState(d: any): TransactionState {
    return {
      uuid: d.uuid, amount: d.amount, type: d.type, narration: d.narration ?? "",
      notes: d.notes ?? null,
      is_bookmarked: Boolean(d.is_bookmarked),
      excluded_from_cash_flow: Boolean(d.excluded_from_cash_flow),
    };
  }

  async getTransaction(id: string): Promise<TransactionState> {
    assertUuid(id);
    return FoldClient.toState((await this.request("GET", `${await this.txnPath()}/${id}`)).data);
  }

  /**
   * PATCH a transaction. Body shapes are copied from requests captured from the Fold app:
   *   {"is_bookmarked": bool} | {"notes": string} | {"excluded_from_cash_flow": bool}
   */
  async patchTransaction(id: string, fields: Partial<Pick<TransactionState, "is_bookmarked" | "notes" | "excluded_from_cash_flow">>): Promise<TransactionState> {
    assertUuid(id);
    return FoldClient.toState((await this.request("PATCH", `${await this.txnPath()}/${id}`, fields)).data);
  }
}
