#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Install a Cinnamon tool per user or build standalone source archives."""
import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
SHARE = Path.home() / ".local/share"
TOOLS = {p.name.split("@")[0]: p for kind in ("applets", "extensions")
         for p in sorted((ROOT / kind).glob("*@haoenz")) if p.is_dir()}


def metadata(tool):
    src = tool / "files" / tool.name
    meta = json.loads((src / "metadata.json").read_text())
    if meta["uuid"] != tool.name or src.is_symlink():
        raise ValueError(f"Unexpected UUID or symlink in {tool}")
    return src, meta


def entries(src):
    for path in sorted(src.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Refusing to package a symlink: {path}")
        if path.is_file() and path.suffix in {".js", ".json", ".py", ".png", ".svg", ".css", ".txt", ".po", ".pot"}:
            yield path


def install(tool):
    src, meta = metadata(tool)
    dest = SHARE / "cinnamon" / tool.parent.name / tool.name
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_symlink() or (dest.exists() and not owned(dest, tool)):
        raise ValueError(f"Unexpected existing installation at {dest}")
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage = Path(tmp) / tool.name
        for path in entries(src):
            target = stage / path.relative_to(src)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, target)
        sources = sorted((src / "po").glob("*.po"))
        if meta.get("versioned-locale") and sources:
            version = meta["version"]
            if not version or Path(version).name != version or version == "..":
                raise ValueError(f"Invalid locale version: {version}")
            # gettext caches by directory even across same-version applet reloads.
            digest = hashlib.sha256()
            for po in sources:
                digest.update(po.name.encode() + b"\0" + po.read_bytes())
            bundled = stage / "locale" / version
            bundled.mkdir(parents=True, exist_ok=True)
            revision = digest.hexdigest()[:16]
            (bundled / "current").write_text(revision)
        for po in sources:
            locale_dir = SHARE / "locale" / po.stem / "LC_MESSAGES"
            locale_dir.mkdir(parents=True, exist_ok=True)
            mo = locale_dir / (tool.name + ".mo")
            with tempfile.TemporaryDirectory(dir=locale_dir) as catalog_dir:
                catalog = Path(catalog_dir) / mo.name
                subprocess.run(["msgfmt", "--check", "-o", catalog, po], check=True)
                # Cinnamon Settings still uses the shared UUID catalog.
                if meta.get("versioned-locale"):
                    local = bundled / revision / po.stem / "LC_MESSAGES" / mo.name
                    local.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(catalog, local)
                # Cinnamon may still have the old gettext catalog memory-mapped.
                if mo.is_symlink():
                    raise ValueError(f"Unexpected catalog symlink: {mo}")
                catalog.replace(mo)
        old = Path(tmp) / "previous"
        if dest.exists():
            dest.rename(old)
        try:
            stage.rename(dest)
        except OSError:
            if old.exists():
                old.rename(dest)
            raise
    print(f"Installed {dest}")


def owned(dest, tool):
    meta = dest / "metadata.json"
    return meta.is_file() and json.loads(meta.read_text()).get("uuid") == tool.name


def uninstall(tool):
    dest = SHARE / "cinnamon" / tool.parent.name / tool.name
    if dest.is_symlink() or (dest.exists() and not owned(dest, tool)):
        raise ValueError(f"Unexpected installation at {dest}")
    if dest.exists():
        shutil.rmtree(dest)
    for mo in (SHARE / "locale").glob("*/LC_MESSAGES/" + tool.name + ".mo"):
        mo.unlink()
    print(f"Removed {tool.name}. Cinnamon preferences are preserved.")


def package(tool):
    src, meta = metadata(tool)
    name = tool.name.split("@")[0]
    base = f"{name}-{meta['version']}"
    out = ROOT / "dist" / (base + ".zip")
    out.parent.mkdir(exist_ok=True)
    previews = [tool / name for name in ("preview.svg", "preview.png", "preview-clock.png",
                                         "preview-center.png", "preview-displays.png", "preview-wifi.png",
                                         "preview-wifi-details.png", "preview-media.png",
                                         "preview-network.png", "preview-power.png")
                if (tool / name).is_file() and not (tool / name).is_symlink()]
    files = [ROOT / "LICENSE", ROOT / "scripts/tools.py", ROOT / "scripts/install.sh",
             ROOT / "scripts/uninstall.sh", tool / "info.json", tool / "README.md",
             tool / "README.zh-CN.md", *previews, *entries(src)]
    with ZipFile(out, "w") as archive:
        for path in files:
            info = ZipInfo(f"{base}/{path.relative_to(ROOT).as_posix()}")
            info.create_system = 3
            info.external_attr = (0o100755 if path.suffix == ".sh" else 0o100644) << 16
            archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
        for doc in ("README.md", "README.zh-CN.md"):
            text = (tool / doc).read_text().replace("(../../LICENSE)", "(LICENSE)")
            for preview in previews:
                text = text.replace(f"({preview.name})", f"({preview.relative_to(ROOT)})")
            archive.writestr(ZipInfo(f"{base}/{doc}"), text, compress_type=ZIP_DEFLATED)
    print(out.relative_to(ROOT))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["install", "uninstall", "package"])
    parser.add_argument("tool", choices=[*TOOLS, "all"])
    args = parser.parse_args()
    action = {"install": install, "uninstall": uninstall, "package": package}[args.action]
    for name, tool in TOOLS.items():
        if args.tool in (name, "all"):
            action(tool)


if __name__ == "__main__":
    main()
