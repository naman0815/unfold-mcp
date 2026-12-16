import "dotenv/config";

/**
 * Centralized, fail-fast environment configuration.
 *
 * Local/stdio mode (Claude Desktop, `npm run start` with no env vars set)
 * keeps working with everything except MCP_SHARED_PASSWORD optional — the
 * HTTP/OAuth phases require the full set and will refuse to boot without it.
 */

function optional(name: string): string | undefined {
  // Trim: values typed or pasted into a hosting console on a phone often carry a stray space or newline,
  // which silently breaks passwords, tokens and URLs.
  const v = process.env[name]?.trim();
  return v && v.length > 0 ? v : undefined;
}

function required(name: string): string {
  const v = optional(name);
  if (!v) {
    throw new Error(
      `Missing required environment variable: ${name}. Set it in fold-mcp/.env or the host's environment.`
    );
  }
  return v;
}

/**
 * Deno Deploy sets DENO_DEPLOY_APP_SLUG / DENO_DEPLOY_ORG_SLUG / DENO_DEPLOY_BUILD_ID /
 * DENO_TIMELINE at runtime. Production lives at https://<app>.<org>.deno.net and each
 * preview revision at https://<app>-<buildId>.<org>.deno.net, so no manual URL setting is needed.
 */
function denoDeployUrl(): string | undefined {
  if (process.env.DENO_DEPLOY !== "true") return undefined;
  const app = optional("DENO_DEPLOY_APP_SLUG");
  const org = optional("DENO_DEPLOY_ORG_SLUG");
  if (!app || !org) return undefined;
  const build = optional("DENO_DEPLOY_BUILD_ID");
  const isPreview = (optional("DENO_TIMELINE") ?? "").startsWith("preview/");
  const host = isPreview && build ? `${app}-${build}.${org}.deno.net` : `${app}.${org}.deno.net`;
  return `https://${host}`;
}

export const config = {
  /** HTTP port for the remote (StreamableHTTP) transport. Render sets this automatically. */
  port: Number(optional("PORT") ?? 3000),

  /** Single shared password gating the OAuth /authorize page (Phase 4+). */
  get mcpSharedPassword(): string {
    return required("MCP_SHARED_PASSWORD");
  },

  /** Turso (libSQL) connection — required once the server is Turso-backed (Phase 2+). */
  get tursoUrl(): string {
    return required("TURSO_DATABASE_URL");
  },
  get tursoAuthToken(): string {
    return required("TURSO_AUTH_TOKEN");
  },

  /**
   * Public HTTPS URL of the deployed server, used as the OAuth issuer + redirect
   * validation (Phase 4+). Falls back to RENDER_EXTERNAL_URL, which Render sets
   * automatically on every web service — so a Render deploy needs no manual
   * PUBLIC_BASE_URL config at all. Also auto-detected on Deno Deploy. Only required explicitly for local HTTP testing
   * or other hosts.
   */
  get publicBaseUrl(): string {
    return optional("PUBLIC_BASE_URL") ?? optional("RENDER_EXTERNAL_URL") ?? denoDeployUrl() ?? required("PUBLIC_BASE_URL");
  },
} as const;
