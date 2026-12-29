# Cinnamon Tools

[简体中文](README.zh-CN.md) · [Downloads](https://github.com/haoenz/cinnamon-tools/releases) · [GPL-3.0-or-later](LICENSE)

Three panel applets and four extensions for the Cinnamon desktop. Each installs separately into your own account. Guides and settings are available in English and Simplified Chinese.

| Tool | What it does | Requirements |
| --- | --- | --- |
| [Calendar Plus](applets/calendar-plus@haoenz/) | Show a two-line clock, lunar dates, solar terms, mainland holidays and system events. | Horizontal panel, Cinnamon 6.8. Calendar in Chinese, Beijing time. |
| [Control Center](applets/control-center@haoenz/) | Arrange quick controls, sliders and a six-column tray grid. | Cinnamon 6.8. The grid needs the XApp Status Applet on the same panel. |
| [System Monitor](applets/system-monitor@haoenz/) | Read CPU load, memory use, network rates, temperature and power in two panel rows. | Horizontal panel. Sensor support depends on the hardware. |
| [Notification Plus](extensions/notification-plus@haoenz/) | Group banners by app and give the built-in notification center matching cards. | Cinnamon 6.8 |
| [Screen Seams](extensions/screen-seams@haoenz/) | Mark where the pointer can cross between displays. | Multiple displays |
| [Vicinae Double Tap](extensions/vicinae-double-tap@haoenz/) | Tap the same Ctrl key twice to toggle Vicinae. | Wayland and Vicinae |
| [WeChat Work Icons](extensions/wechat-work-tray@haoenz/) | Show blue tray and taskbar icons for the work account. | A distinct work identifier and the XApp Status Applet or a built-in window list |

All seven tools were tested on Linux Mint 27 with Cinnamon 6.8.7 under Wayland. Control Center was tested in nested Wayland and isolated X11 sessions. Calendar Plus, Control Center and Notification Plus use sample data in their previews.

## Install a tool

Download one ZIP from [Releases](https://github.com/haoenz/cinnamon-tools/releases) and extract it. Open a terminal inside the extracted folder. The following command installs the tool included in that ZIP.

```sh
sh scripts/install.sh all
```

Run the script as your normal user. It needs Python 3 and GNU gettext (`msgfmt`). On Mint you can install them with `sudo apt install python3 gettext`. The installer replaces the selected tool's code under `~/.local/share/cinnamon/` and installs translations under `~/.local/share/locale/`. Back up local code changes first.

Open **System Settings → Applets** for Calendar Plus, Control Center or System Monitor, or **System Settings → Extensions** for the other tools. Select the tool and click **+**. If Cinnamon has cached an older copy, disable and re-enable the tool or sign out and back in.

## Install from source

```sh
git clone https://github.com/haoenz/cinnamon-tools.git
cd cinnamon-tools
sh scripts/install.sh screen-seams
```

Use `calendar-plus`, `control-center`, `system-monitor`, `notification-plus`, `screen-seams`, `vicinae-double-tap`, or `wechat-work-tray` to choose one. In a full checkout, `all` installs all seven. Enabling each tool is a separate step.

## Update or remove

Disable the tool in System Settings. To update, run the installer again from the new version and re-enable the tool. To remove it, run the command below with its name. Settings under `~/.config/cinnamon/spices/` are preserved.

```sh
sh scripts/uninstall.sh screen-seams
```

See [Contributing](CONTRIBUTING.md) for tests and packaging. When [reporting a problem](https://github.com/haoenz/cinnamon-tools/issues), include the tool name, Cinnamon version, session type and steps to reproduce.
