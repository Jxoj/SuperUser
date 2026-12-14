"""Build the Cas plugin archive with a complete static SuperUser browser bundle."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent
PLUGIN_SOURCE = ROOT / "cas-plugin"
BROWSER_SOURCE = ROOT / "singlefile"
OUTPUT = ROOT / "superuser-browser.casplugin"
PLUGIN_FILES = ("manifest.json", "api.js", "main.js", "client.js", "icon.svg", "README.md")


def main() -> None:
    subprocess.run([sys.executable, str(ROOT / "build_singlefile.py")], check=True)
    with ZipFile(OUTPUT, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for filename in PLUGIN_FILES:
            path = PLUGIN_SOURCE / filename
            archive.write(path, filename)
        archive.write(ROOT / "LICENSE", "browser/LICENSE")
        for path in sorted(BROWSER_SOURCE.rglob("*")):
            if path.is_file():
                relative = PurePosixPath("browser") / path.relative_to(BROWSER_SOURCE).as_posix()
                archive.write(path, str(relative))
    print(f"Built {OUTPUT}")


if __name__ == "__main__":
    main()
