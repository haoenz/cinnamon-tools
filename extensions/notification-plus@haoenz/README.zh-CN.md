# 通知增强

[English](README.md) · [下载](https://github.com/haoenz/cinnamon-tools/releases) · [GPL-3.0-or-later](../../LICENSE)

将 Cinnamon 的通知弹窗按应用分组。短标题和应用名并排显示，长标题单独占一行。无需安装或配置 Blur Cinnamon。

![日历、文件和消息三张通知卡片，使用示例数据实机截图](preview.png)

## 使用

- 同时显示最多三个应用。第四个应用的普通通知会排队。有通知中心时，紧急通知可以优先显示。
- 点击 `1/2` 可循环查看同一应用的其他消息。鼠标停在卡片上时暂停倒计时，显示关闭按钮。点击 **×** 只关闭当前这条。移开鼠标后继续倒计时。
- 点击卡片执行应用的默认操作，也可以使用应用提供的按钮。正文最多预览三行纯文本。弹窗超时后，系统通知小程序按原有设置保留各条通知，可在其中查看完整内容和图片。
- 在 **系统设置 → 通知** 中选择显示器、弹出位置、显示时长和全屏行为。点击 **预览通知** 可查看效果。
- 各屏幕使用相同的毛玻璃效果，只模糊卡片背后的区域。切换窗口时，如果背景只刷新了一部分，卡片会沿用上一帧完整的背景并请求一次重绘。图形后端不支持模糊时，卡片仍以深色半透明背景显示。

## 安装与卸载

从下载的 `notification-plus` 压缩包解压目录或仓库根目录，以普通用户身份运行以下命令。需要 Python 3 和 GNU gettext 提供的 `msgfmt`。

```sh
sh scripts/install.sh notification-plus
```

打开 **系统设置 → 扩展**，启用 **通知增强**。停用扩展即可恢复原生弹窗。如需卸载，停用后运行以下命令。

```sh
sh scripts/uninstall.sh notification-plus
```

适用于 Cinnamon 6.8，已在 Linux Mint 27、Cinnamon 6.8.7 的 Wayland 会话下验证。扩展用到了 Cinnamon 内部的 `MessageTray._showNotification` 接口，升级 Cinnamon 后需重新验证。
