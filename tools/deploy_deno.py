#!/usr/bin/env python3
"""Build + upload fold-mcp to Deno Deploy via the REST API (the Deno CLI can't be used from the cloud sandbox).

  python3 tools/deploy_deno.py [--production] [--label NAME]

Cross-builds the Go CLI for linux/amd64 into fold-mcp/bin/ (not committed) and ships it with the sources.
Auth: header "Authorization: Bearer <DENO_DEPLOY_TOKEN>" (sandbox proxy injects it when the env var is unset).
Prints the revision id and waits for the build; rollback = POST /api/v2/revisions/<old-id>/promote.
"""
import base64, json, os, subprocess, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = "fold-mcp"
API = "https://console.deno.com/api/v2"
TOKEN = os.environ.get("DENO_DEPLOY_TOKEN", "proxy-injected")


def api(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("Authorization", "Bearer " + TOKEN)
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=300) as r:
        raw = r.read()
        return json.loads(raw) if raw else {}


def main():
    production = "--production" in sys.argv
    label = sys.argv[sys.argv.index("--label") + 1] if "--label" in sys.argv else "manual"
    os.makedirs(os.path.join(ROOT, "fold-mcp", "bin"), exist_ok=True)
    # CGO is REQUIRED: the CLI uses go-sqlite3. A CGO_ENABLED=0 build starts fine but fails every sync.
    # Static + netgo so it runs on Deno Deploy regardless of its glibc. Verified by fold-mcp/test/e2e-sync.mjs.
    env = dict(os.environ, CGO_ENABLED="1", GOOS="linux", GOARCH="amd64")
    subprocess.run(["go", "build", "-trimpath", "-tags", "netgo osusergo", "-ldflags", "-s -w -linkmode external -extldflags -static",
                    "-o", "../fold-mcp/bin/unfold_patched", "."],
                   cwd=os.path.join(ROOT, "unfold_cli"), env=env, check=True)
    # Never ship without the full end-to-end test (real Go CLI + mock Fold + the server).
    subprocess.run(["npm", "run", "test:e2e"], cwd=os.path.join(ROOT, "fold-mcp"), check=True)
    base = os.path.join(ROOT, "fold-mcp")
    assets = {}
    def add(rel, binary=False):
        data = open(os.path.join(base, rel), "rb").read()
        assets[rel] = {"kind": "file", "encoding": "base64", "content": base64.b64encode(data).decode()} if binary \
            else {"kind": "file", "encoding": "utf-8", "content": data.decode()}
    for f in ("package.json", "package-lock.json", "tsconfig.json"):
        add(f)
    for d in ("src", "schema"):
        for r, _, fs in os.walk(os.path.join(base, d)):
            for f in fs:
                add(os.path.relpath(os.path.join(r, f), base))
    add("bin/unfold_patched", binary=True)
    rev = api("POST", f"/apps/{APP}/deploy", {"assets": assets, "production": production, "preview": not production,
                                               "labels": {"custom.change": label}})
    print("revision", rev["id"])
    while rev["status"] == "building":
        time.sleep(3)
        rev = api("GET", f"/revisions/{rev['id']}")
    print("status", rev["status"], rev.get("failure_detail") or "")


if __name__ == "__main__":
    main()
