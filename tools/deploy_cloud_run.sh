#!/usr/bin/env bash
# Deploy fold-mcp to Google Cloud Run from Google Cloud Shell (works from a phone browser).
#   1) open https://shell.cloud.google.com   2) paste:
#      git clone -b claude/write-bookmark-dryrun https://github.com/naman0815/unfold-mcp && bash unfold-mcp/tools/deploy_cloud_run.sh
# Secrets are typed at prompts (hidden) and only sent to Google; nothing is written to disk.
set -euo pipefail

SERVICE=${SERVICE:-fold-mcp}
REGION=${REGION:-asia-south1}
PROJECT=$(gcloud config get-value project 2>/dev/null || true)
[ -n "$PROJECT" ] || { echo "No project selected. Pick/create one in Cloud Shell (gcloud config set project <id>) and re-run."; exit 1; }
echo "Project: $PROJECT   Region: $REGION   Service: $SERVICE"

# Cloud Run needs billing on the project (the free allowance is still free; this only attaches a card).
gcloud beta billing projects describe "$PROJECT" --format='value(billingEnabled)' 2>/dev/null | grep -qi true \
  || { echo "Billing is not enabled on $PROJECT. Link a billing account at https://console.cloud.google.com/billing and re-run."; exit 1; }

gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com --project "$PROJECT"

read -r  -p "TURSO_DATABASE_URL (libsql://...): " TURSO_DATABASE_URL
read -rs -p "TURSO_AUTH_TOKEN: " TURSO_AUTH_TOKEN; echo
read -rs -p "MCP_SHARED_PASSWORD (same as on Deno to keep the same login): " MCP_SHARED_PASSWORD; echo

cd "$(dirname "$0")/.."

# Free-tier-safe settings: scale to zero, one instance max, request-based CPU billing, small memory.
# env vars go in a file so secrets with commas/symbols can't break the flag parsing.
ENVFILE=$(mktemp); trap 'rm -f "$ENVFILE"' EXIT
# gcloud's env-vars-file wants YAML; JSON is valid YAML.
export TURSO_DATABASE_URL TURSO_AUTH_TOKEN MCP_SHARED_PASSWORD
python3 - "$ENVFILE" <<PY
import json,sys,os
json.dump({"MCP_TRANSPORT":"http","TURSO_DATABASE_URL":os.environ["TURSO_DATABASE_URL"],
           "TURSO_AUTH_TOKEN":os.environ["TURSO_AUTH_TOKEN"],"MCP_SHARED_PASSWORD":os.environ["MCP_SHARED_PASSWORD"]}, open(sys.argv[1],"w"))
PY
chmod 600 "$ENVFILE"

gcloud run deploy "$SERVICE" --source . --project "$PROJECT" --region "$REGION" --quiet \
  --allow-unauthenticated --env-vars-file "$ENVFILE" \
  --min-instances 0 --max-instances 1 --cpu 1 --memory 512Mi --timeout 300 --concurrency 20 --cpu-throttling

URL=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format='value(status.url)')
# The app needs its own public address for the OAuth login pages.
gcloud run services update "$SERVICE" --project "$PROJECT" --region "$REGION" --quiet --update-env-vars "PUBLIC_BASE_URL=$URL"

echo
echo "Done. Add this as the connector address in Claude:"
echo "  $URL/mcp"
echo "Quick check (should print ok):  curl -s $URL/healthz"
