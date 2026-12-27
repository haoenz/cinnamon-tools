# 系统监视

[English](README.md) · [GPL-3.0-or-later](../../LICENSE)

![系统监视功能示意图](preview.svg)

每秒刷新一次。悬停可查看各 CPU 核心的利用率、内存和交换空间、当前网卡及累计流量。

| 行 | 左侧 | 中间 | 右侧 |
| --- | --- | --- | --- |
| 上 | CPU 使用率 | ↑ 上传速率 | CPU 温度 |
| 下 | 内存使用率 | ↓ 下载速率 | 电池或显卡功率 |

优先选择具有默认路由且已连接的物理网卡。K、M、G 按 1024 进位。缺少传感器或尚未取得两次采样时，相关位置显示短横线。

温度读取 AMD k10temp 的 Tctl。电池充放电时显示带方向箭头的电池功率。插电且电池已充满或暂停充电时，可显示 AMDGPU 驱动报告的 PPT 功率。该值不能用于估算整机插座功耗。

双击会依次查找 Superlight、GNOME 系统监视器、Mission Center 和 MATE 系统监视器，打开首个可用程序。没有安装这些程序时仍可查看面板读数。

## 安装

在仓库根目录或解压后的[独立安装包](https://github.com/haoenz/cinnamon-tools/releases)目录中，以普通用户身份运行以下命令。需要 Python 3 和 GNU gettext。

```sh
sh scripts/install.sh system-monitor
```

在**系统设置 → 小程序** 中启用**系统监视**。更新或卸载前先停用。运行 `sh scripts/uninstall.sh system-monitor` 可卸载工具并保留个人设置。
