"""Private, deterministic manifest for quiescent rehearsal data (never log it)."""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys

ROOTS = (".env", "catalog", "games", "public/covers", "public/screenshots")


def manifest(root):
    root = Path(root).resolve(strict=True)
    records = []

    def walk(relative):
        p = root / relative
        before = p.lstat()
        item = dict(path=relative, uid=before.st_uid, gid=before.st_gid,
                    mode=stat.S_IMODE(before.st_mode))
        if stat.S_ISDIR(before.st_mode):
            records.append(dict(item, kind="directory"))
            for entry in sorted(p.iterdir()):
                walk(f"{relative}/{entry.name}")
        elif stat.S_ISREG(before.st_mode):
            if before.st_nlink != 1:
                raise ValueError("hard-linked data refused")
            with p.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            records.append(dict(item, kind="file", bytes=before.st_size, sha256=digest))
        else:
            raise ValueError("unsupported data type")
        after = p.lstat()
        if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns,
                before.st_ctime_ns) != (after.st_dev, after.st_ino, after.st_size,
                after.st_mtime_ns, after.st_ctime_ns):
            raise ValueError("data changed during inventory")

    if (root / "public").is_symlink():
        raise ValueError("symlink parent refused")
    for relative in ROOTS:
        walk(relative)
    return records


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: rp02-backup-manifest.py ROOT")
    print(json.dumps(manifest(sys.argv[1]), sort_keys=True, separators=(",", ":")))
