#!/usr/bin/env python3
"""Sync the ETF觀測 Muse space source to the TWETF GitHub repo package.

Usage:
  twetf-sync.py --check   # report whether source changed since last push
  twetf-sync.py --push    # package, secret-scan, push changed files, record state
"""
import hashlib, json, os, re, shutil, subprocess, sys

HOME = os.path.expanduser("~")
SRC = f"{HOME}/workspace/ts-spaces/etfguan-ce"
DST = f"{HOME}/workspace/TWETF"
STATE = f"{HOME}/workspace/.twetf-sync-state.json"
SYNC_RECORD = f"{HOME}/workspace/TWETF.muse-github-snapshot-sync.json"
OWNER, REPO, BRANCH = "icootc88", "TWETF", "main"
GITHUB = "/opt/hatch/bin/github"

# (source relative path, destination relative path); directories copied recursively
COPY = [
    ("client/src", "client/src"), ("client/index.html", "client/index.html"),
    ("client/build.mjs", "client/build.mjs"), ("client/tsconfig.json", "client/tsconfig.json"),
    ("server/src", "server/src"), ("server/tsconfig.json", "server/tsconfig.json"),
    ("drizzle", "drizzle"), ("package.json", "package.json"), ("bun.lock", "bun.lock"),
    ("bunfig.toml", "bunfig.toml"), ("tsconfig.base.json", "tsconfig.base.json"),
    ("space.json", "space.json"), ("DATA-PLAN.md", "DATA-PLAN.md"),
]
SECRET_RE = re.compile(r"(api[_-]?key|secret|password|passwd|private[_-]?key)\s*[:=]\s*['\"][^'\"]{8,}['\"]", re.I)

def package():
    for s, d in COPY:
        sp, dp = os.path.join(SRC, s), os.path.join(DST, d)
        if os.path.isdir(sp):
            if os.path.exists(dp): shutil.rmtree(dp)
            shutil.copytree(sp, dp)
        elif os.path.exists(sp):
            os.makedirs(os.path.dirname(dp), exist_ok=True); shutil.copy2(sp, dp)
    p = json.load(open(f"{DST}/package.json"))
    p["name"] = "twetf"
    p["description"] = ("Taiwan ETF observation dashboard: quotes, staged buy zones, "
        "Bollinger Bands, Turtle Trading signals and backtests for 0050, 006208, 0056, 00878, 00919, 00713, 00406A.")
    json.dump(p, open(f"{DST}/package.json", "w"), ensure_ascii=False, indent=2)

def manifest():
    out = {}
    for root, dirs, files in os.walk(DST):
        dirs[:] = [d for d in dirs if d not in ("node_modules", "dist", ".git")]
        for f in files:
            if f.endswith((".db", ".db-shm", ".db-wal")) or f == ".env": continue
            path = os.path.join(root, f)
            rel = os.path.relpath(path, DST)
            out[rel] = hashlib.sha256(open(path, "rb").read()).hexdigest()
    return out

def load_state():
    return json.load(open(STATE)) if os.path.exists(STATE) else {}

def changed(cur, prev):
    return sorted([p for p in cur if prev.get(p) != cur[p]]), sorted([p for p in prev if p not in cur])

def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "--check"
    package()
    cur, prev = manifest(), load_state().get("hashes", {})
    ch, deleted = changed(cur, prev)
    if mode == "--check":
        print(json.dumps({"changed": ch, "deleted": deleted, "total": len(cur)}, ensure_ascii=False))
        return 0 if not ch and not deleted else 2
    if not ch and not deleted:
        print("no changes since last push"); return 0
    for rel in ch:
        text = open(os.path.join(DST, rel), encoding="utf-8", errors="ignore").read()
        if SECRET_RE.search(text):
            print(f"ABORT: possible secret in {rel}"); return 1
    paths_file = "/tmp/twetf-sync-paths.bin"
    open(paths_file, "wb").write(b"\0".join(p.encode() for p in ch) + b"\0")
    msg = "Sync ETF觀測 update: " + ", ".join(ch[:6]) + (f" (+{len(ch)-6} more)" if len(ch) > 6 else "")
    r = subprocess.run([GITHUB, "push-files", "--owner", OWNER, "--repo", REPO, "--branch", BRANCH,
                        "--message", msg, "--source-dir", DST, "--paths-file", paths_file],
                       capture_output=True, text=True, timeout=300)
    print(r.stdout); print(r.stderr, file=sys.stderr)
    if r.returncode != 0: return r.returncode
    sha = json.loads(json.loads(r.stdout)["result"]["content"][0]["text"])["object"]["sha"]
    json.dump({"hashes": cur, "commit_sha": sha}, open(STATE, "w"), ensure_ascii=False, indent=2)
    rec = json.load(open(SYNC_RECORD)) if os.path.exists(SYNC_RECORD) else []
    rec.append({"owner": OWNER, "repo": REPO, "branch": BRANCH, "source_dir": DST,
                "commit_sha": sha, "paths": ch})
    tmp = SYNC_RECORD + ".tmp-sync"; json.dump(rec, open(tmp, "w"), ensure_ascii=False, indent=2)
    os.replace(tmp, SYNC_RECORD)
    print(f"pushed {len(ch)} files, commit {sha}" + (f"; WARNING deletions not pushed: {deleted}" if deleted else ""))
    return 0

if __name__ == "__main__":
    sys.exit(main())
