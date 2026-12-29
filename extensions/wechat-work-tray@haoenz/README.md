# WeChat Work Icons

[简体中文](README.zh-CN.md) · [GPL-3.0-or-later](../../LICENSE)

![Personal and work WeChat icons](preview.svg)

Show blue tray and taskbar icons for the work account while keeping the personal account's original colors. Disabling the extension restores the original icons. Account setup and launching are handled separately.

The **Work account identifier** defaults to `wechat-work`. Matching is case-sensitive. Leave it empty to disable both tints. The extension checks the tray and taskbar independently.

- The **tray** uses the icon name reported by the **XApp Status Applet**. Each account needs a distinct name.
- The **taskbar** supports Cinnamon's **Grouped window list** and **Window list**. The extension matches a distinct window class or instance name. For generic classes such as `wechat`, it reads the launch name (the basename of `argv[0]`) from the WeChat process's `/proc/<pid>/cmdline`. A work launcher can set this name with `exec -a wechat-work`.

A taskbar button shared by both accounts keeps its original color. To see separate icons, turn off **Group windows by application** in the **Grouped window list** settings.

## Install

From the checkout or the extracted [release ZIP](https://github.com/haoenz/cinnamon-tools/releases), run the following command as your normal user. Python 3 and GNU gettext are required.

```sh
sh scripts/install.sh wechat-work-tray
```

Enable **WeChat Work Icons** in **System Settings → Extensions**. Disable it before updating or removing it. To uninstall the code and keep your preferences, run `sh scripts/uninstall.sh wechat-work-tray`.
