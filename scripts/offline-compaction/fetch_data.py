#!/usr/bin/env python3
"""Download external trajectories for the offline compaction analysis (docs/plans/2026-11-30-T24-G-offline-compaction-data.md Task 1).

Downloads at the dataset revisions pinned in data.lock.json and checks each sha256; on mismatch, deletes the file and raises an error. Data lands in the git-ignored
eval/.cache/external/<id with / replaced by __>/<path>; `.zst` files are also decompressed to a `.jsonl` of the same name (requires the zstd command).

  python3 -I scripts/offline-compaction/fetch_data.py --list          # only lists file count and total size, no download
  python3 -I scripts/offline-compaction/fetch_data.py --pin <id>      # entries with a prefix: list, download, verify against the git blob oid, then write sha256 into the lock file
  python3 -I scripts/offline-compaction/fetch_data.py [--only <id>]   # download and verify per the lock file
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
LOCK = Path(__file__).with_name("data.lock.json")
CACHE = REPO / "eval" / ".cache" / "external"
UA = {"User-Agent": "forgepilot-offline-analysis"}


def _open(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120)


def url_for(entry: dict, path: str) -> str:
    return f"https://huggingface.co/datasets/{entry['id']}/resolve/{entry['revision']}/{urllib.parse.quote(path)}"


def dest_dir(entry: dict) -> Path:
    return CACHE / entry["id"].replace("/", "__")


def sha256_of(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def git_blob_sha1(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def _download(url: str, tmp: Path, opener) -> None:
    tmp.parent.mkdir(parents=True, exist_ok=True)
    with opener(url) as r, open(tmp, "wb") as out:
        for chunk in iter(lambda: r.read(1 << 20), b""):
            out.write(chunk)


def fetch(entry: dict, file: dict, dest: Path, opener=_open) -> Path:
    """Download one locked file to dest/<path>; on sha256 mismatch delete it and raise ValueError; if it exists and verifies, do not re-download."""
    target = dest / file["path"]
    if target.exists() and sha256_of(target) == file["sha256"]:
        return target
    tmp = target.with_name(target.name + ".part")
    try:
        _download(url_for(entry, file["path"]), tmp, opener)
        got = sha256_of(tmp)
        if got != file["sha256"]:
            raise ValueError(f"sha256 mismatch for {entry['id']}:{file['path']}: expected {file['sha256']}, got {got}")
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)
    return target


def list_tree(entry: dict) -> list[dict]:
    """List all files under entry['prefix'] via the paginated HF tree API (pinned revision)."""
    url = f"https://huggingface.co/api/datasets/{entry['id']}/tree/{entry['revision']}/{urllib.parse.quote(entry['prefix'])}?recursive=true"
    files = []
    while url:
        with _open(url) as r:
            files += [x for x in json.load(r) if x.get("type") == "file"]
            m = re.search(r'<([^>]+)>;\s*rel="next"', r.headers.get("Link") or "")
            url = m.group(1) if m else None
    return files


def verify_tree_file(x: dict, data: bytes, dest: Path) -> Path:
    """tree API entries are external input: the path must fall inside dest, and the content must match the git blob oid and size (LFS files fail on oid mismatch)."""
    target = (dest / x["path"]).resolve()
    if not target.is_relative_to(dest.resolve()):
        raise ValueError(f"path outside cache: {x['path']}")
    if git_blob_sha1(data) != x["oid"] or len(data) != x["size"]:
        raise ValueError(f"oid/size mismatch for {x['path']}")
    return target


def decompress(zst: Path) -> Path:
    """Always decompress afresh to .part and then rename: a half-written .jsonl left by a kill, or a stale .jsonl after the .zst was updated, is replaced either way."""
    out, part = zst.with_suffix(""), zst.with_suffix(".part")
    try:
        subprocess.run(["zstd", "-q", "-d", "-f", "-o", str(part), str(zst)], check=True)
        part.replace(out)
    finally:
        part.unlink(missing_ok=True)
    return out


def pin(lock: dict, entry: dict) -> None:
    dest = dest_dir(entry)
    pinned = []
    for x in list_tree(entry):
        with _open(url_for(entry, x["path"])) as r:
            data = r.read()  # largest single mercor file is 6.7 MB
        target = verify_tree_file(x, data, dest)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)  # a corrupt write is harmless: fetch re-downloads on sha256 mismatch
        pinned.append({"path": x["path"], "size": x["size"], "sha256": hashlib.sha256(data).hexdigest()})
    entry["files"] = sorted(pinned, key=lambda f: f["path"])
    LOCK.write_text(json.dumps(lock, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"pinned {entry['id']}: {len(pinned)} files, {sum(f['size'] for f in pinned) / 1e6:.1f} MB")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--pin")
    ap.add_argument("--only")
    a = ap.parse_args()
    lock = json.loads(LOCK.read_text(encoding="utf-8"))
    entries = [e for e in lock["datasets"] if (a.pin or a.only) in (None, e["id"])]
    if not entries:
        ap.error(f"unknown dataset id: {a.pin or a.only}")
    if a.pin:
        if "prefix" not in entries[0]:
            ap.error(f"{a.pin} has no prefix to pin; its files are pinned by hand")
        pin(lock, entries[0])
        return 0
    for e in entries:
        if a.list:
            files = e["files"] or list_tree(e)
            print(f"{e['id']}@{e['revision'][:8]}: {len(files)} files, {sum(f['size'] for f in files) / 1e6:.1f} MB, max {max(f['size'] for f in files) / 1e6:.1f} MB")
            continue
        if not e["files"]:
            print(f"{e['id']}: no pinned files; run --pin {e['id']} first", file=sys.stderr)
            return 1
        dest = dest_dir(e)
        for f in e["files"]:
            p = fetch(e, f, dest)
            if p.suffix == ".zst":
                decompress(p)
        print(f"{e['id']}: {len(e['files'])} files verified ({sum(f['size'] for f in e['files']) / 1e6:.1f} MB) -> {dest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
