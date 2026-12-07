#!/usr/bin/env python3
"""Prepare the standalone Compose bind mounts for their container users."""

import json
import os
from pathlib import Path
import stat
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PRIVATE_STATE = (
    "admin-token", "runtime-games.json", "stats.json", "activity.json",
    "metadata-proposals.json", "image-sources.json",
)


def compose_ids():
    result = subprocess.run(
        ["docker", "compose", "config", "--format", "json"],
        cwd=ROOT, check=True, stdout=subprocess.PIPE,
    )
    services = json.loads(result.stdout)["services"]
    user = services["backend"]["user"]
    if services["metadata"]["user"] != user:
        raise ValueError("backend and metadata must use the same UID:GID")
    uid, gid = (int(value) for value in user.split(":"))
    if not (0 < uid < 2**32 - 1 and 0 < gid < 2**32 - 1):
        raise ValueError("PUID and PGID must be non-zero numeric IDs")
    return uid, gid


def ensure_directory(relative):
    directory = ROOT
    for part in Path(relative).parts:
        directory = directory / part
        try:
            directory.mkdir()
        except FileExistsError:
            pass
        if not stat.S_ISDIR(directory.lstat().st_mode):
            raise ValueError(f"{directory} must be a real directory")
    return directory


def repair(path, info, permissions, owner=None, private=False):
    mode = stat.S_IMODE(info.st_mode)
    desired = 0o600 if private else mode | permissions
    ownership_changed = owner is not None and (info.st_uid, info.st_gid) != owner
    if mode == desired and not ownership_changed:
        return
    if stat.S_ISREG(info.st_mode) and info.st_nlink != 1:
        raise ValueError(f"refusing to alter multiply linked file {path}")
    if private and mode != desired:
        path.chmod(desired, follow_symlinks=False)
    if ownership_changed:
        os.chown(path, *owner, follow_symlinks=False)
    if not private and mode != desired:
        path.chmod(desired, follow_symlinks=False)


def visit_public(path, owner=None):
    info = path.lstat()
    if stat.S_ISDIR(info.st_mode):
        repair(path, info, 0o755, owner)
        for child in path.iterdir():
            visit_public(child, owner)
    elif stat.S_ISREG(info.st_mode):
        repair(path, info, 0o644, owner)


def main():
    owner = compose_ids()
    catalog = ensure_directory("catalog")
    repair(catalog, catalog.lstat(), 0o700, owner)
    for name in PRIVATE_STATE:
        path = catalog / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISREG(info.st_mode):
            raise ValueError(f"{path} must be a regular file")
        repair(path, info, 0, owner, private=True)

    presets = ensure_directory("catalog/presets")
    repair(presets, presets.lstat(), 0o555)

    for name in ("games.json", "presets/curated-classics.json", "nginx.conf"):
        path = ROOT / (name if name == "nginx.conf" else f"catalog/{name}")
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode):
            raise ValueError(f"{path} must be a regular file")
        repair(path, info, 0o444)
    for relative in ("games/roms", "games/bios", "public/covers/library", "public/screenshots/library"):
        visit_public(ensure_directory(relative), owner)
    for relative in ("public", "emulatorjs"):
        visit_public(ensure_directory(relative))
    print("Standalone runtime permissions checked.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"Runtime permission repair failed ({error}). Run as the installation owner or with sudo.", file=sys.stderr)
        sys.exit(1)
