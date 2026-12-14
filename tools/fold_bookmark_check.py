#!/usr/bin/env python3
"""
Phone-friendly live check of the bookmark write: no Go, no Node, no packages.
Runs in a-Shell (iPhone) or anywhere with Python 3.  Standard library only.

  python3 fold_bookmark_check.py

Flow: OTP login -> list 5 recent transactions -> pick one -> PREVIEW (read-only)
-> you type YES -> bookmark -> re-read to verify -> optionally un-bookmark.
Nothing is written without typing YES.  Tokens are kept in memory only.

NOTE: like the Go CLI, logging in may sign the Fold app out on your phone
(Fold doesn't officially support multiple sessions). Just log back in afterwards.
Set UNFOLD_API_BASE to point at a mock server for a dry run.
"""
import json, os, sys, uuid, urllib.request, urllib.error

BASE = os.environ.get("UNFOLD_API_BASE", "https://api.fold.money/api").rstrip("/")
DEVICE_HASH = str(uuid.uuid4())
tokens = {"access": "", "refresh": ""}


def call(method, path, body=None, auth=True):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("User-Agent", "ua/unfold")
    req.add_header("X-Device-Hash", DEVICE_HASH)
    req.add_header("X-Device-Location", "India")
    req.add_header("X-Device-Name", "unfold")
    req.add_header("X-Device-Type", "Android")
    if auth:
        req.add_header("Authorization", "Bearer " + tokens["access"])
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode(errors="replace")
        try:
            msg = json.loads(raw).get("error") or raw
        except ValueError:
            msg = raw
        sys.exit(f"\nFold rejected {method} {path.split('?')[0]}: HTTP {e.code} {msg}")


def refresh():
    d = call("POST", "/v1/auth/tokens/refresh", {"refresh_token": tokens["refresh"]}, auth=False)["data"]
    tokens["access"], tokens["refresh"] = d["access_token"], d["refresh_token"]


def show(t):
    sign = "+" if t.get("type") == "INCOMING" else "-"
    return f"{sign}Rs {t.get('amount')}  {str(t.get('narration'))[:50]}  bookmarked={t.get('is_bookmarked')}"


def main():
    print(f"API: {BASE}\n")
    phone = input("Phone number (10 digits, no +91): ").strip()
    call("POST", "/v1/auth/otp", {"phone": "+91" + phone, "channel": "sms"}, auth=False)
    otp = input("OTP from SMS: ").strip()
    d = call("POST", "/v1/auth/otp/verify", {"phone": "+91" + phone, "otp": otp}, auth=False)["data"]
    tokens["access"], tokens["refresh"] = d["access_token"], d["refresh_token"]
    refresh()
    user = call("GET", "/v2/users/me")["data"]["user"]["uuid"]
    print("Logged in.\n")

    txns = call("GET", f"/v3/users/{user}/transactions")["data"]["transactions"][:5]
    for i, t in enumerate(txns, 1):
        print(f" {i}. {show(t)}")
    pick = txns[int(input("\nPick a number: ")) - 1]
    tid = pick["uuid"]
    path = f"/v3/users/{user}/transactions/{tid}"

    before = call("GET", path)["data"]
    target = not before["is_bookmarked"]
    print(f"\nPREVIEW (nothing changed yet): {show(before)}")
    print(f"Would send: PATCH {path.replace(user, '<you>')}  body {json.dumps({'is_bookmarked': target})}")
    if input("Type YES to do it for real: ").strip() != "YES":
        sys.exit("Cancelled. Nothing was written.")

    call("PATCH", path, {"is_bookmarked": target})
    after = call("GET", path)["data"]
    ok = after["is_bookmarked"] == target
    print(f"\n{'SUCCESS' if ok else 'MISMATCH'}: {show(after)}")
    print("Now open the Fold app and look for the bookmark on that transaction." if ok else "Fold accepted the call but the state did not change.")

    if input("\nUndo it now? (y/n): ").strip().lower() == "y":
        call("PATCH", path, {"is_bookmarked": before["is_bookmarked"]})
        print("Restored:", show(call("GET", path)["data"]))


if __name__ == "__main__":
    main()
