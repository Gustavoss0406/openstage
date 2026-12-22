<div align="center">

<a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/banner.webp" alt="OpenStage：用 AI 做游戏的开源工作室" width="100%" /></a>

<p><b>用 AI 做游戏的开源工作室。</b></p>

<p>
  <a href="https://github.com/Gustavoss0406/openstage/releases"><img alt="版本" src="https://img.shields.io/github/v/release/Gustavoss0406/openstage?include_prereleases&style=flat-square&label=release" /></a>
  <a href="LICENSE"><img alt="许可证" src="https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square" /></a>
</p>

<p><a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a> | <b>简体中文</b> | <a href="README.ja.md">日本語</a></p>

<p>
  <a href="docs/">文档</a> ·
  <a href="CHANGELOG.md">更新日志</a>
</p>

<p><a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/screenshot-zh.webp" alt="OpenStage：左侧和 Agent 对话，右侧运行它做好的游戏" width="100%" /></a></p>

<p>现在就在浏览器里玩两个用它做的游戏（葡萄牙语）：</p>

<table>
  <tr>
    <td width="50%"><a href="https://briga-de-beco.openstage.space"><img src="docs/assets/play-briga-de-beco.webp" alt="Briga de Beco: 小巷里的打斗" /></a></td>
    <td width="50%"><a href="https://linha-de-mira.openstage.space"><img src="docs/assets/play-linha-de-mira.webp" alt="Linha de Mira: 越过山谷瞄准" /></a></td>
  </tr>
  <tr>
    <td align="center"><b><a href="https://briga-de-beco.openstage.space">▶ Briga de Beco</a></b><br />街头格斗，用<b>免费模型 Big Pickle</b> 制作</td>
    <td align="center"><b><a href="https://linha-de-mira.openstage.space">▶ Linha de Mira</a></b><br />狙击任务，用 <b>Claude Sonnet</b> 制作</td>
  </tr>
</table>

</div>

描述你想做的游戏，Agent 会写设计文档、做美术、写代码，亲自试玩确认能跑通，再发布成一个谁都能打开的链接。设计文档、图片、视频、3D 和音频都和代码放在同一块画布上，不用在五六个工具之间来回切换。

> [!NOTE]
> OpenStage 目前处于 Beta 阶段，难免有粗糙的地方。遇到问题欢迎告诉我们。

## 下载

| 平台                      | 下载                                                    |
| ------------------------- | ------------------------------------------------------- |
| macOS（Apple 芯片和 Intel） | [下载 Mac 版](https://github.com/Gustavoss0406/openstage/releases/latest)         |
| Windows（x64）            | [下载 Windows 版](https://github.com/Gustavoss0406/openstage/releases/latest) |

历史版本和更新说明见 [Releases](https://github.com/Gustavoss0406/openstage/releases)。Mac 和 Windows 版暂未做代码签名：Windows 首次安装若弹出 SmartScreen 警告，点「更多信息 → 仍要运行」；Mac 首次打开若提示无法验证，到「系统设置 → 隐私与安全性」底部点「仍要打开」，或在终端运行 `xattr -dr com.apple.quarantine /Applications/OpenStage.app`。

Mac 用户可直接打开 DMG 将 OpenStage 拖进「应用程序」或可写 APFS 外置盘（在菜单选择 **OpenStage → 安装 omg 命令…** 即可在终端使用 `omg` 和 `openstage`）。Linux 用户或习惯终端安装的 Mac 用户也可以运行（Mac 上同样会把应用装进 `~/Applications`；Linux 上用 `omg open` 在浏览器里打开 OpenStage）：

```bash
curl -fsSL https://github.com/Gustavoss0406/openstage/releases/latest/download/install.sh | sh
```

Windows 上在 PowerShell 里运行 `irm https://github.com/Gustavoss0406/openstage/releases/latest/download/install.ps1 | iex`。用过旧版 OpenStage？它的最后一次更新会把项目和设置搬过来，旧版的数据原样不动；对话留在旧版，每段都能复制成文字，贴进新的对话。

OpenStage 不内置模型。首次启动时，连接一个模型服务商，或者选择你已经在用的编程 Agent：见[首次运行](docs/foundation.md)。

## 功能

- **让 Agent 来做游戏。** Agent 起草设计文档、编写代码、在实时预览里运行游戏，然后亲自上手玩，发现问题就尝试修复。
- **所有素材在一块画布上。** 用 AI 生成图片、视频、3D 模型、动画、配音、音效和音乐，在同一块画布上整理，直接用进游戏。
- **发布成一个链接。** 任何人都能在浏览器里玩，游戏也会出现在社区里。多人游戏的房间，以及玩家的登录、存档和排行榜，也会一起上线。
- **用插件扩展。** 插件可以教 Agent 新技能、给它新工具，也可以给应用添加面板、Agent 和模型服务商。官方插件覆盖 Godot、Unity、Unreal Engine、Blender、Aseprite、Tiled 和 TapTap Maker，在 **插件** 页的 **发现** 里添加，或者 `omg plugin add godot`。也可以[自己做插件](docs/plugins.md)。
- **添加技能。** 技能教 Agent 做一类事，比如某种像素风格、打击感。可以在 **技能** 页的 **发现** 里安装，也可以从 GitHub、文件夹或 ZIP 添加，给所有项目用或只给一个项目用。还可以把一段顺利的对话存成技能，并[发布自己的技能](docs/skills.md)。
- **自带 Agent。** 用内置的 Pi Agent 配上你自己的模型服务商密钥来驱动 OpenStage，也可以用 Claude Code、Codex、Antigravity 或 OpenCode。不按次收费。反过来也行：在你自己的 Agent 里使用 OpenStage 的画布、媒体生成和试玩能力，Claude Code 和 Codex 用 `omg setup`，其他 Agent 接 `omg mcp`。[模型](docs/foundation.md#providers) · [Agent](docs/engine.md#chats-and-agents)
- **随处都能用。** 所有事都由本机的一个引擎来做，桌面应用、浏览器、`omg` 命令行和同一个 Wi-Fi 下的手机都是平等的入口。你能做的，Agent 也能做。

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/engine-dark.zh-CN.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/engine-light.zh-CN.svg" />
    <img alt="OpenStage 的结构：本机一个引擎，桌面应用、浏览器、omg 命令行、手机和你自己的 Agent 都连到它，由它运行编程 Agent、插件、技能和游戏 SDK" src="docs/assets/engine-light.zh-CN.svg" width="100%" />
  </picture>
</p>

## 你可以做什么

我们团队用 OpenStage 做的三款游戏：

<table>
  <tr>
    <td width="33%"><img src="docs/assets/showcase/interactive-film.webp" alt="用 OpenStage 做的互动电影" width="100%" /></td>
    <td width="33%"><img src="docs/assets/showcase/island-builder.webp" alt="用 OpenStage 做的岛屿建造游戏" width="100%" /></td>
    <td width="33%"><img src="docs/assets/showcase/deckbuilding-roguelike.webp" alt="用 OpenStage 做的卡牌构筑 Roguelike" width="100%" /></td>
  </tr>
  <tr>
    <td align="center">互动电影</td>
    <td align="center">岛屿建造</td>
    <td align="center">卡牌构筑 Roguelike</td>
  </tr>
</table>

**网页游戏**（Phaser、Three.js、React Three Fiber）最适合入门。**General Game** 不限引擎和技术栈。网页游戏可以做成**多人联机**，从棋牌到实时对战，和朋友在线一起玩，不用自己架服务器，详见[多人联机](sdk/multiplayer.md)。去玩玩别人做的游戏。

## 文档

使用指南在 **[docs/](docs/)**：[安装](#download)、[首次运行](docs/foundation.md)、[模型](docs/foundation.md#providers)、[技能](docs/skills.md)和[插件](docs/plugins.md)。

技术文档（英文）在本仓库的 [`docs/`](docs/) 下，比如[引擎](docs/engine.md)（运行、打包、Agent、协议）、[决策记录](docs/decisions.md)、[游戏 SDK](sdk/README.md)、[插件规范](docs/plugins.md)和[技能](docs/skills.md)。

## 从源码构建

需要 [Bun](https://bun.sh) 1.4.5+、Node.js 22.18+ 和 Rust。

```bash
git clone https://github.com/Gustavoss0406/openstage.git
cd openstage
bun run build:sdk      # the game SDK, which the engine copies when it installs
bun install --frozen-lockfile
bun run dev            # 编译命令行、启动引擎、打开热更新的应用
bun run check          # 类型检查、lint 和测试
```

打包、桌面应用和发版见[引擎](docs/engine.md)；在这个仓库里怎么做事见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 隐私

你的项目和 API 密钥都留在本机，提示词直接发给你选择的服务商。只有发布游戏时才需要账号。OpenStage 不发送使用数据和崩溃报告；`omg doctor --bundle report.zip` 打包一份日志用来报告问题，令牌和密钥已去掉。

## 参与贡献

欢迎提 Issue 和 PR。从 `dev` 拉分支，PR 也提到 `dev`；`main` 只用于发版。先读 [CONTRIBUTING.md](CONTRIBUTING.md)，可以从 [`good first issue`](https://github.com/Gustavoss0406/openstage/labels/good%20first%20issue) 或 [`help wanted`](https://github.com/Gustavoss0406/openstage/labels/help%20wanted) 的 Issue 入手。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 社区

[Issues](https://github.com/Gustavoss0406/openstage/issues)


## 许可证

[Apache-2.0](LICENSE)。OpenStage 的名称和标志不在许可证授权范围内。

OpenStage is a fork of [OhMyGame](https://github.com/WhiteTowerAI/ohmygame), also Apache-2.0; see [NOTICE](NOTICE).
