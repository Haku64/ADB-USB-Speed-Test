# Release Notes

> 本文件为每次发布（GitHub Release）的说明模板与 v1.0.0 示例。发布时请将对应版本的内容粘贴到 Release 的说明框中，并上传构建产物。

## 撰写说明

每次发布建议包含以下内容：

1. **版本号与日期**：遵循语义化版本（如 `v1.0.0`）。
2. **新增 / 变更 / 修复**：简要列出本版本的关键改动。
3. **下载资源**：列出 `.exe`（安装程序）与 `.zip`（绿色版）两个资产，并说明区别。
4. **系统要求**：Windows 10/11 x64、Android 设备开启 USB 调试、ADB（Platform Tools）。
5. **校验信息**（可选）：为每个资产附上 SHA-256 校验值。

---

## v1.0.0（2026-12-27）

ADB USB 测速工具首个正式版本。

### 简介

一款轻量、易用的桌面工具，用于测量 Android 设备与 VR 头显通过 ADB / USB 连接时的实际传输速度。支持「最大稳定速率」和「固定带宽」两种测试模式，并实时显示平均速率、传输数据量、用时及剩余时间等指标。

### 功能亮点

- 实时检测 ADB 与已连接设备（型号、序列号、USB/无线、Android 版本）。
- 两种测速模式：最大稳定速率（自动降速重试）、固定带宽（目标速率校验）。
- 实时指标：当前速率、平均速率、峰值速率、已传输数据量、用时与剩余时间。
- 结果摘要与本地历史记录。
- 可配置 ADB 路径、默认参数，持久化保存。
- Material Design 3（Material You）暖色极简界面，全中文。

### 下载

| 文件 | 说明 | 适用人群 |
| --- | --- | --- |
| `ADB-USB-Speed-Test-1.0.0-setup.exe` | 标准安装程序，自动创建开始菜单项与卸载程序 | 大多数用户（推荐） |
| `ADB-USB-Speed-Test-1.0.0-x64-portable.zip` | 绿色压缩包，解压即用，含可执行文件与全部依赖 | 免安装用户 |

### 系统要求

- Windows 10 / 11（x64）
- Android 设备或 VR 头显，已开启「USB 调试」
- [Android SDK Platform Tools](https://developer.android.com/tools/releases/platform-tools)（提供 `adb.exe`；未安装时应用内可引导下载或手动选择）

### 校验值

```
ADB-USB-Speed-Test-1.0.0-setup.exe
  SHA-256: 6517a34626ad2d89a54ad9ad7eb3e98ca3a175d380ce990afc512694fa980b9f

ADB-USB-Speed-Test-1.0.0-x64-portable.zip
  SHA-256: 67390f9445195bc281c04f473b5cedcfa7888ff6d6b53b8cead20b50953a480f
```
