# 微信工作号托盘图标

[English](README.md) · [GPL-3.0-or-later](../../LICENSE)

![微信工作号托盘图标功能示意图](preview.svg)

在 Cinnamon 的 **XApp 状态小程序** 中给工作号图标加上蓝色。扩展只修改已有图标的外观，账号配置和多开需要单独处理。

在扩展设置中将**工作号状态图标名称**设为工作实例使用的 XApp 代理名称，默认值为 `wechat-work`。匹配区分大小写。状态图标名称可能与窗口标题或桌面文件名不同。留空可以暂停着色。

两个账号上报相同名称时无法区分。如果找不到匹配图标，托盘保持原样。停用扩展后会移除着色效果。

## 安装

在仓库根目录或解压后的[独立安装包](https://github.com/haoenz/cinnamon-tools/releases)目录中，以普通用户身份运行以下命令。需要 Python 3 和 GNU gettext。

```sh
sh scripts/install.sh wechat-work-tray
```

在**系统设置 → 扩展** 中启用**微信工作号托盘图标**。更新或卸载前先停用。运行 `sh scripts/uninstall.sh wechat-work-tray` 可卸载工具并保留个人设置。
