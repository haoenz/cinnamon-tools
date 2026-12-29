# SPDX-License-Identifier: GPL-3.0-or-later
"""Validate all standalone ZIPs and their user-install lifecycle."""
import gettext
import json
import os
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
tools = sorted(root.glob("*/*@haoenz"))
assert len(tools) == 7
for tool in tools:
    uuid = tool.name
    src = tool / "files" / uuid
    meta = json.loads((src / "metadata.json").read_text())
    assert meta["uuid"] == uuid
    assert json.loads((tool / "info.json").read_text())["author"] == "haoenz"
    assert meta["url"].endswith(str(tool.relative_to(root)))
    previews = list(tool.glob("preview*"))
    assert previews
    for preview in previews:
        if preview.suffix == ".svg":
            ET.parse(preview)
        else:
            assert preview.suffix == ".png" and preview.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
    for js in src.glob("*.js"):
        subprocess.run(["cjs", "-c", "new Function(imports.byteArray.toString(imports.gi.GLib.file_get_contents(ARGV[0])[1]));", js], check=True)
    for py in src.glob("*.py"):
        compile(py.read_text(), str(py), "exec")
    labels = [meta["name"], meta["description"]]
    schema = src / "settings-schema.json"
    if schema.exists():
        for setting in json.loads(schema.read_text()).values():
            labels.extend(setting.get("options", {}))
            for key in ("description", "tooltip", "units"):
                if setting.get(key) and setting[key] != "%":
                    labels.append(setting[key])

    slug = uuid.split("@")[0]
    package = root / "dist" / f"{slug}-{meta['version']}.zip"
    with tempfile.TemporaryDirectory() as tmp:
        home = Path(tmp) / "home"
        env = dict(os.environ, HOME=str(home))
        with ZipFile(package) as archive:
            assert archive.testzip() is None
            assert all(n.startswith(package.stem + "/") and ".." not in Path(n).parts for n in archive.namelist())
            archive.extractall(tmp)
        base = Path(tmp) / package.stem
        assert (base / "LICENSE").read_bytes() == (root / "LICENSE").read_bytes()
        assert list(base.glob("*/*@haoenz")) == [base / tool.relative_to(root)]
        for preview in previews:
            path = preview.relative_to(root)
            assert (base / path).read_bytes() == preview.read_bytes()
            for doc in ("README.md", "README.zh-CN.md"):
                assert f"({path})" in (base / doc).read_text()

        def run(action):
            subprocess.run(["sh", f"scripts/{action}.sh", "all"], cwd=base, env=env,
                           stdout=subprocess.DEVNULL, check=True)

        prefs = home / ".config/cinnamon/spices" / uuid / "test.json"
        prefs.parent.mkdir(parents=True)
        prefs.write_text("preserve me")
        run("install")
        data = home / ".local/share"
        catalog = data / "locale/zh_CN/LC_MESSAGES" / (uuid + ".mo")
        with catalog.open("rb") as previous:
            run("install")
            assert not os.path.samestat(os.fstat(previous.fileno()), catalog.stat())
        installed = data / "cinnamon" / tool.parent.name / uuid
        for f in src.rglob("*"):
            if f.is_file() and "__pycache__" not in f.parts and f.suffix != ".mo":
                assert (installed / f.relative_to(src)).read_bytes() == f.read_bytes()
        translated = gettext.translation(uuid, data / "locale", languages=["zh_CN"])
        for text in labels:
            assert translated.gettext(text) != text, text
        if slug in ("control-center", "notification-plus"):
            folder = installed / "locale" / meta["version"]
            locale = folder / (folder / "current").read_text()
            bundled = locale / "zh_CN/LC_MESSAGES" / catalog.name
            assert bundled.read_bytes() == catalog.read_bytes()
            zh = gettext.translation(uuid, locale, languages=["zh_CN"])
            en = gettext.translation(uuid, locale, languages=["en_US"], fallback=True)
            strings = {
                "control-center": ["Display layouts", "Wi-Fi signal display", "Reconnect to…", "Forget network",
                                   "Battery health", "Playback position", "Networking", "Mobile broadband"],
                "notification-plus": ["Clear group", "Expand conversation", "Collapse conversation",
                                      "Show new notifications", "%d new"],
            }
            for text in strings[slug]:
                assert zh.gettext(text) != text and en.gettext(text) == text, text
            # A translation edit must take effect on hot reload without a version bump.
            po = base / src.relative_to(root) / "po/zh_CN.po"
            with po.open("a") as f:
                f.write('\nmsgid "Reload test"\nmsgstr "重载测试"\n')
            run("install")
            changed = folder / (folder / "current").read_text()
            assert changed != locale and not locale.exists()
            assert gettext.translation(uuid, changed, languages=["zh_CN"]).gettext("Reload test") == "重载测试"
        run("uninstall")
        assert not installed.exists() and not list(data.rglob("*.mo"))
        assert prefs.read_text() == "preserve me"
        print(f"OK  {uuid} metadata, translations, archive, install, upgrade and uninstall")
