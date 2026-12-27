# Vicinae Double Tap

[简体中文](README.zh-CN.md) · [GPL-3.0-or-later](../../LICENSE)

![Vicinae Double Tap illustrated example](preview.svg)

In a Cinnamon 6.8 Wayland session, tap **left Ctrl twice** or **right Ctrl twice** within 350 ms. The extension calls `vicinae toggle`. Alternating sides or pressing an ordinary Ctrl chord does not count as a double tap. The extension skips key registration on X11.

Install Vicinae separately and check that `vicinae toggle` works in the session. The extension checks `~/.local/bin/vicinae` first, then Cinnamon's PATH. If one side does not respond, check for other shortcuts that reserve that Ctrl key.

## Install

From the checkout or the extracted [release ZIP](https://github.com/haoenz/cinnamon-tools/releases), run the following command as your normal user. Python 3 and GNU gettext are required.

```sh
sh scripts/install.sh vicinae-double-tap
```

Enable **Vicinae Double Tap** in **System Settings → Extensions**. Disable it before updating or removing it. To uninstall the code and keep your preferences, run `sh scripts/uninstall.sh vicinae-double-tap`.
