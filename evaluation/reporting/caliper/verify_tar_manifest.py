"""Verify every review-manifest.json entry against the archive stream (logs included).
Accepts .tar.gz and plain .tar (e.g. a .tar.gz that a browser already decompressed).
Usage: python3 -I -B verify_tar_manifest.py ARCHIVE.tar[.gz] [...]  -> JSON per archive."""
import hashlib, json, sys, tarfile

def check(path):
    hashes, manifest = {}, None
    with tarfile.open(path, "r:*") as tf:
        for m in tf:
            if not m.isfile():
                continue
            data = tf.extractfile(m).read()
            name = m.name[2:] if m.name.startswith("./") else m.name
            hashes[name] = (len(data), hashlib.sha256(data).hexdigest())
            if name.endswith("review-manifest.json") and name.count("/") <= 1:
                manifest = (name, json.loads(data))
    mname, man = manifest
    prefix = mname[: -len("review-manifest.json")]
    ok, bad, missing = 0, [], []
    listed = set()
    for e in man["files"]:
        p = e["path"]
        cand = p if p in hashes else prefix + p
        listed.add(cand)
        if cand not in hashes:
            missing.append(p)
            continue
        if hashes[cand] == (e["bytes"], e["sha256"]):
            ok += 1
        else:
            bad.append(p)
    unlisted = sorted(set(hashes) - listed - {mname})
    return {"archive": path.rsplit("/", 1)[-1], "manifest": mname, "entries": len(man["files"]),
            "ok": ok, "mismatch": len(bad), "missing": len(missing),
            "filesInArchive": len(hashes), "unlisted": unlisted[:10],
            "problems": (bad + missing)[:10]}

out = [check(a) for a in sys.argv[1:]]
print(json.dumps(out, indent=1))
