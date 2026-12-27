<p align="center">
  <img src="build/icon.png" width="120" alt="ADB USB 测速工具图标" />
</p>

<h1 align="center">ADB USB 测速工具</h1>

<p align="center">
  一款轻量、易用的桌面工具，用于测量 Android 设备与 VR 头显通过 ADB / USB 连接时的实际传输速度。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="平台" />
  <img src="https://img.shields.io/badge/license-MIT-green" alt="许可证" />
  <img src="https://img.shields.io/badge/Electron-31-blue" alt="Electron" />
</p>

---

## 简介

「ADB USB 测速工具」参考 [ADB-USB-Speed-Test](https://github.com/urscaviezel/ADB-USB-Speed-Test/releases) 的功能定位，是一款基于 Electron 的开源桌面软件。它面向 Android 开发者、测试工程师与 VR 内容创作者，帮助快速评估设备经 ADB / USB 链路的真实传输性能。界面采用 **Material Design 3（Material You）** 暖色极简卡片风格，全中文，轻量友好。

## 界面预览

<p align="center">
  <img src="screenshots/device.png" alt="设备页" width="48%" />
  <img src="screenshots/test.png" alt="测速页" width="48%" />
</p>

<p align="center"><sub>左：「设备」页 · 右：「测速」页（测试配置 + 实时结果）</sub></p>

## 功能特性

- 📱 **设备检测**：实时检测 ADB（版本、路径）并列出已连接设备，展示型号、序列号、USB/无线、Android 版本。
- ⚡ **两种测速模式**
  - **最大稳定速率**：不限带宽，测量链路可达到的最大稳定速率，连接中断时自动降速重试。
  - **固定带宽**：以目标 MB/s 节奏推送，校验链路能否在该速率下稳定运行。
- 📊 **实时指标**：当前速率、平均速率、峰值速率、已传输数据量、用时与剩余时间。
- 🗂️ **结果与历史**：最近一次测试摘要 + 本地历史记录。
- ⚙️ **灵活设置**：ADB 路径、默认时长、默认模式、固定带宽目标、自动降速重试，持久化保存。
- 🎨 **Material You 界面**：暖色粉彩主题，圆角卡片，全中文提示。

## 安装步骤

### 方式一：标准安装程序（推荐）

1. 前往 [Releases](https://github.com/Haku64/ADB-USB-Speed-Test/releases) 下载 `ADB-USB-Speed-Test-1.0.0-setup.exe`。
2. 双击运行，按向导完成安装（可选择安装目录）。
3. 安装完成后，通过「开始菜单」或桌面快捷方式启动。

> 安装程序会自动创建开始菜单项与卸载程序；可通过 Windows「设置 → 应用」或开始菜单中的卸载入口卸载。

### 方式二：绿色压缩包（免安装）

1. 下载 `ADB-USB-Speed-Test-1.0.0-x64-portable.zip`。
2. 解压到任意目录（压缩包内含可执行文件及全部依赖资源）。
3. 双击解压目录中的 `ADB USB 测速工具.exe` 即可运行，无需安装。

## 使用说明

1. **准备设备**：用 USB 线连接 Android 设备，并在设备「开发者选项」中开启「USB 调试」。
2. **配置 ADB**：首次启动若提示未找到 ADB，可在「设置」页选择 `adb.exe` 所在文件夹，或点击「下载 Platform Tools」获取官方工具。
3. **选择设备**：在「设备」页点选目标设备。
4. **开始测速**：进入「测速」页，选择测试模式、设置时长，点击「开始测试」。
5. **查看结果**：实时速率在右侧卡片展示，完成后可在「结果」页查看摘要与历史。

> 说明：本工具测量的结果反映的是 ADB/TCP 传输路径的实际吞吐，并非 USB 链路的理论物理速率。

## 系统要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10 / 11（x64）；macOS、Linux 可自行构建 |
| 运行时 | 绿色版与安装版均已自带，无需额外安装 Node.js |
| 设备 | Android 设备或 VR 头显，已开启「USB 调试」 |
| ADB | [Android SDK Platform Tools](https://developer.android.com/tools/releases/platform-tools)（应用内可引导下载） |

## 从源码构建 / 开发

```bash
# 环境要求：Node.js 18+
git clone https://github.com/Haku64/ADB-USB-Speed-Test.git
cd ADB-USB-Speed-Test
npm install

# 本地运行
npm start

# 打包（产出 dist/ 下的 .exe 安装程序与 .zip 绿色版）
npm run dist
```

## 项目结构

```
├── main.js          # Electron 主进程：窗口、ADB 调用、测速引擎、设置持久化
├── preload.js       # 安全 IPC 桥接（contextBridge）
├── src/             # 渲染层（index.html / styles.css / app.js）
├── build/           # 构建资源（icon.png）
├── dist/            # 打包产物（构建后生成，已 gitignore）
├── LICENSE          # MIT 许可证
├── CHANGELOG.md     # 版本变更历史
└── RELEASE_NOTES.md # 发布说明模板
```

## 许可证

本项目基于 [MIT License](LICENSE) 开源。使用的第三方项目及其许可信息详见应用内「关于」页面：

- [ADB-USB-Speed-Test](https://github.com/urscaviezel/ADB-USB-Speed-Test/releases)（功能定位参考）
- [Android SDK Platform Tools](https://developer.android.com/tools/releases/platform-tools)
- [Electron](https://www.electronjs.org/)
- [Material Design 3](https://m3.material.io/)
- [Material Symbols](https://fonts.google.com/icons)
- [Impeccable](https://github.com/pbakaus/impeccable)

## 致谢

感谢上述开源项目的作者与维护者。本工具为独立作品，与上述项目均无隶属关系。
