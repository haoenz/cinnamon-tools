# System Monitor

[简体中文](README.zh-CN.md) · [GPL-3.0-or-later](../../LICENSE)

![System Monitor illustrated example](preview.svg)

The two rows update once a second. Hover for per-core CPU usage, memory and swap details, the active interface and byte totals.

| Row | Left | Middle | Right |
| --- | --- | --- | --- |
| Top | CPU busy | ↑ upload | CPU temperature |
| Bottom | Used memory | ↓ download | Battery or GPU power |

The applet favors a connected physical interface with a default route. K, M and G use powers of 1024. A dash marks an unavailable reading or a rate awaiting its second sample.

Temperature requires AMD k10temp Tctl. While charging or discharging, the power column shows battery watts with a direction arrow. On mains with a full or idle battery it can show AMDGPU PPT. This reading covers the GPU power reported by the driver. It does not measure wall power.

Double-click to open the first available monitor on PATH, in order of preference from Superlight, GNOME System Monitor, Mission Center and MATE System Monitor. The panel display works independently.

## Install

From the checkout or the extracted [release ZIP](https://github.com/haoenz/cinnamon-tools/releases), run the following command as your normal user. Python 3 and GNU gettext are required.

```sh
sh scripts/install.sh system-monitor
```

Enable **System Monitor** in **System Settings → Applets**. Disable it before updating or removing it. To uninstall the code and keep your preferences, run `sh scripts/uninstall.sh system-monitor`.
