#!/usr/bin/env python3
"""Extract Promethee's resources/ tree from a release archive.

    extract-resources.py <package.nupkg|package.zip> <dest>

Both the Windows .nupkg and the macOS .zip are zips. Everything the Linux build
needs (app.asar, the natives beside it, the assets) lives under one of PREFIXES;
the rest is platform binaries. Only that subtree is written, with the prefix stripped, so <dest>
ends up shaped exactly like an installed resources/ directory.
"""

import shutil
import sys
import zipfile
from pathlib import Path

PREFIXES = ("lib/net45/resources/", "Promethee.app/Contents/Resources/")


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__.strip(), file=sys.stderr)
        return 2

    package, dest = Path(sys.argv[1]), Path(sys.argv[2]).resolve()

    with zipfile.ZipFile(package) as archive:
        entries = archive.infolist()
        prefix = next(
            (p for p in PREFIXES if any(e.filename.startswith(p) for e in entries)),
            None,
        )
        if prefix is None:
            print(f"no resources in {package.name}: upstream layout changed", file=sys.stderr)
            return 1
        members = [e for e in entries if e.filename.startswith(prefix) and not e.is_dir()]

        for info in members:
            target = (dest / info.filename[len(prefix):]).resolve()
            # Archive members name their own destination, so confirm each one
            # stays inside dest before anything is written.
            if not target.is_relative_to(dest):
                print(f"refusing path outside dest: {info.filename}", file=sys.stderr)
                return 1

            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info) as src, open(target, "wb") as out:
                shutil.copyfileobj(src, out)

    print(f"extracted {len(members)} files")
    return 0


if __name__ == "__main__":
    sys.exit(main())
