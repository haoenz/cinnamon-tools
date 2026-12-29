# Cinnamon Tools

[English](README.md) · [下载](https://github.com/haoenz/cinnamon-tools/releases) · [GPL-3.0-or-later](LICENSE)

三款 Cinnamon 面板小程序和四款扩展，可单独安装，仅影响当前用户。使用说明和设置支持简体中文和英文。

| 工具 | 功能 | 使用条件 |
| --- | --- | --- |
| [日历增强](applets/calendar-plus@haoenz/README.zh-CN.md) | 双行时钟、农历、节气、中国大陆放假调休和系统日程 | 横向面板，Cinnamon 6.8，中文日历，北京时间 |
| [控制中心](applets/control-center@haoenz/README.zh-CN.md) | 排列快捷开关、滑块和六列托盘网格 | Cinnamon 6.8，托盘需要同一面板上的 XApp 状态小程序 |
| [系统监视](applets/system-monitor@haoenz/README.zh-CN.md) | 在面板上分两行显示 CPU、内存、网速、温度和功率 | 横向面板，传感器读数取决于硬件 |
| [通知增强](extensions/notification-plus@haoenz/README.zh-CN.md) | 按应用分组显示弹窗，让系统通知中心使用同款卡片 | Cinnamon 6.8 |
| [跨屏边界指示](extensions/screen-seams@haoenz/README.zh-CN.md) | 标出鼠标能从哪里移动到另一块屏幕 | 多显示器 |
| [双击 Ctrl 打开 Vicinae](extensions/vicinae-double-tap@haoenz/README.zh-CN.md) | 连按两次同侧 Ctrl 键，显示或隐藏启动器 | Wayland 会话和 Vicinae |
| [微信工作号图标](extensions/wechat-work-tray@haoenz/README.zh-CN.md) | 将工作号的托盘和任务栏图标显示为蓝色 | 独立的工作号标识，XApp 状态小程序或内置窗口列表 |

七款工具均在 Linux Mint 27、Cinnamon 6.8.7 的 Wayland 会话中验证过。控制中心使用嵌套 Wayland 和独立 X11 会话测试。日历增强、控制中心和通知增强的预览图使用示例数据。

## 从独立安装包安装

从 [Releases](https://github.com/haoenz/cinnamon-tools/releases) 下载所需工具的 ZIP 文件，解压后进入对应目录，在终端执行以下命令。独立压缩包里只包含一款工具。

```sh
sh scripts/install.sh all
```

安装脚本需要 Python 3 和 GNU gettext 提供的 `msgfmt`。Mint 用户缺少依赖时可运行 `sudo apt install python3 gettext`。请以普通用户身份执行安装脚本。脚本会替换 `~/.local/share/cinnamon/` 下所选工具的代码，将翻译安装到 `~/.local/share/locale/`。如有自行修改，请提前备份。

在 **系统设置 → 小程序** 中添加日历增强、控制中心或系统监视，其余工具在 **系统设置 → 扩展** 中启用。若 Cinnamon 仍在使用缓存的旧版，请重新启用该工具，或注销后重新登录。

## 从源码安装

```sh
git clone https://github.com/haoenz/cinnamon-tools.git
cd cinnamon-tools
sh scripts/install.sh screen-seams
```

可选名称为 `calendar-plus`、`control-center`、`system-monitor`、`notification-plus`、`screen-seams`、`vicinae-double-tap` 和 `wechat-work-tray`。在完整仓库中使用 `all` 会安装全部七款工具。安装后按需启用。

## 更新和卸载

先在系统设置中停用对应工具。更新时从新版本目录再次安装并启用。卸载时将以下命令中的名称换成目标工具。个人设置会保留在 `~/.config/cinnamon/spices/`。

```sh
sh scripts/uninstall.sh screen-seams
```

测试和打包方法见[贡献指南](CONTRIBUTING.md)。[反馈问题](https://github.com/haoenz/cinnamon-tools/issues)时，请注明工具名称、Cinnamon 版本、会话类型和复现步骤。
