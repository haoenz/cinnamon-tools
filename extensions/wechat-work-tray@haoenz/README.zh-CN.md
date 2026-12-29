# 微信工作号图标

[English](README.md) · [GPL-3.0-or-later](../../LICENSE)

![微信个人号和工作号图标示意图](preview.svg)

双开微信时，工作号的托盘和任务栏图标显示为蓝色，个人号保持原色。扩展只改变已有图标的外观，停用后恢复原色。多开和账号配置需要单独处理。

扩展设置中的**工作号标识**默认为 `wechat-work`，匹配区分大小写，留空可关闭两处着色。托盘和任务栏分别匹配。

- **托盘**使用 XApp 状态小程序上报的图标名称。两个账号需要使用不同的名称。
- **任务栏**支持 Cinnamon 内置的**分组窗口列表**和**窗口列表**。扩展匹配独立的窗口类名或实例名。如果两个窗口都使用通用的 `wechat` 类名，扩展会从对应微信进程的 `/proc/<pid>/cmdline` 中取启动名（`argv[0]` 的文件名）来区分账号。工作号启动器可用 `exec -a wechat-work` 指定该名称。

如果两个账号共用一个任务栏按钮，按钮保持原色。在**分组窗口列表**设置中关闭**按应用程序分组窗口**，即可分别显示两个图标。

## 安装

在仓库根目录或解压后的[独立安装包](https://github.com/haoenz/cinnamon-tools/releases)目录中，以普通用户身份运行以下命令。需要 Python 3 和 GNU gettext。

```sh
sh scripts/install.sh wechat-work-tray
```

在**系统设置 → 扩展**中启用**微信工作号图标**。更新或卸载前先停用。运行 `sh scripts/uninstall.sh wechat-work-tray` 可卸载工具并保留个人设置。
