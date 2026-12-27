# WeChat Work Tray

[简体中文](README.zh-CN.md) · [GPL-3.0-or-later](../../LICENSE)

![WeChat Work Tray illustrated example](preview.svg)

Show a blue tint on the work account icon in Cinnamon's **XApp Status Applet**. The extension changes the appearance of an existing tray icon. Account setup and launching are handled separately.

Set **Work account status icon name** to the exact XApp proxy name used by the work instance. The default is `wechat-work`. This is the status icon name, which can differ from the window title and desktop file name. An empty value disables the tint.

If the two accounts publish the same name, this tool cannot distinguish them. If no matching icon exists, the tray stays unchanged. Disabling the extension removes the tint.

## Install

From the checkout or the extracted [release ZIP](https://github.com/haoenz/cinnamon-tools/releases), run the following command as your normal user. Python 3 and GNU gettext are required.

```sh
sh scripts/install.sh wechat-work-tray
```

Enable **WeChat Work Tray** in **System Settings → Extensions**. Disable it before updating or removing it. To uninstall the code and keep your preferences, run `sh scripts/uninstall.sh wechat-work-tray`.
