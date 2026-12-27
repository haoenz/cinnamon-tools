# 双击 Ctrl 打开 Vicinae

[English](README.md) · [GPL-3.0-or-later](../../LICENSE)

![双击 Ctrl 打开 Vicinae功能示意图](preview.svg)

在 Cinnamon 6.8 的 Wayland 会话中，350 毫秒内连续轻按两次**左 Ctrl** 或两次**右 Ctrl**，即可执行 `vicinae toggle`。左右交替或普通 Ctrl 组合键不会触发双击。X11 会话中不会注册快捷键。

请先单独安装 Vicinae 并验证当前会话可执行 `vicinae toggle`。扩展优先使用 `~/.local/bin/vicinae`，其次查找 Cinnamon 的 PATH。若只有一侧能触发，请检查另一侧 Ctrl 是否已被其他快捷键占用。

## 安装

在仓库根目录或解压后的[独立安装包](https://github.com/haoenz/cinnamon-tools/releases)目录中，以普通用户身份运行以下命令。需要 Python 3 和 GNU gettext。

```sh
sh scripts/install.sh vicinae-double-tap
```

在**系统设置 → 扩展** 中启用**双击 Ctrl 打开 Vicinae**。更新或卸载前先停用。运行 `sh scripts/uninstall.sh vicinae-double-tap` 可卸载工具并保留个人设置。
