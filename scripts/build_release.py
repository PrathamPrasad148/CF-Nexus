"""Build a clean, installable Chrome extension release ZIP for CF NEXUS."""

from pathlib import Path
import json
import zipfile

ROOT_DIR = Path(__file__).resolve().parent.parent
EXTENSION_DIR = ROOT_DIR / "extension"
DIST_DIR = ROOT_DIR / "dist"
EXCLUDED_NAMES = {".DS_Store", "Thumbs.db", "desktop.ini", "__pycache__"}
EXCLUDED_SUFFIXES = {".pyc", ".map", ".tmp", ".log"}


def read_version() -> str:
    manifest_path = EXTENSION_DIR / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("manifest_version") != 3:
        raise ValueError("manifest.json must specify manifest_version 3")
    return manifest["version"]


def build_zip() -> Path:
    version = read_version()
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    zip_path = DIST_DIR / f"CF-Nexus-v{version}.zip"

    files_added = []
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file_path in sorted(EXTENSION_DIR.rglob("*")):
            if not file_path.is_file():
                continue
            if file_path.name in EXCLUDED_NAMES or file_path.suffix.lower() in EXCLUDED_SUFFIXES:
                continue
            if any(part in EXCLUDED_NAMES for part in file_path.parts):
                continue
            rel = file_path.relative_to(EXTENSION_DIR)
            arcname = Path("CF-Nexus") / rel
            zf.write(file_path, arcname.as_posix())
            files_added.append(arcname.as_posix())

    # Validate ZIP contents
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        if "CF-Nexus/manifest.json" not in names:
            raise RuntimeError("Release ZIP missing CF-Nexus/manifest.json at folder root")
        bad = zf.testzip()
        if bad is not None:
            raise RuntimeError(f"Corrupt ZIP member detected: {bad}")

    print(f"Built {zip_path} ({zip_path.stat().st_size} bytes, {len(files_added)} files):")
    for name in files_added:
        print(f"  - {name}")
    return zip_path


if __name__ == "__main__":
    build_zip()
