# Deploying fold-mcp to Google Cloud Run

Uses the repo's root `Dockerfile` (Go CLI with CGO + Node server). Cloud Run sets `PORT`; the app already reads it.

Required env vars: `MCP_TRANSPORT=http` (baked in the image), `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`,
`MCP_SHARED_PASSWORD`, and `PUBLIC_BASE_URL` = the service URL (`https://<service>-<project-number>.<region>.run.app`).
Keep spend at zero: `--max-instances=1 --min-instances=0 --cpu-throttling --memory=512Mi`, request-based billing,
and a budget alert on the billing account.
