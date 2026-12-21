<div align="center">

<a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/banner.webp" alt="OpenStage — the open-source studio for making games with AI" width="100%" /></a>

<p><b>The open-source studio for making games with AI.</b></p>

<p>
  <a href="https://github.com/Gustavoss0406/openstage/releases"><img alt="Release" src="https://img.shields.io/github/v/release/Gustavoss0406/openstage?include_prereleases&style=flat-square&label=release" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square" /></a>
</p>

<p><b>English</b> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a></p>

<p>
  <a href="docs/">Docs</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p><a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/screenshot.webp" alt="OpenStage: chat with the agent on the left, the game it built running on the right" width="100%" /></a></p>

</div>

Describe a game, and the agent designs it, makes the art, writes the code,
plays it to check it works, and publishes it to a link anyone can open.
Design docs, images, video, 3D, and audio live on one canvas next to the code,
instead of across five different apps.

> [!NOTE]
> OpenStage is in beta. Expect rough edges, and tell us what breaks.

## Download

| Platform                         | Download                                                   |
| -------------------------------- | ---------------------------------------------------------- |
| macOS (Apple silicon and Intel)  | [OpenStage for Mac](https://github.com/Gustavoss0406/openstage/releases/latest)       |
| Windows (x64)                    | [OpenStage for Windows](https://github.com/Gustavoss0406/openstage/releases/latest) |

Older builds and release notes are on [Releases](https://github.com/Gustavoss0406/openstage/releases).
The Windows build isn't code-signed yet, so SmartScreen may warn on first install.

On macOS, open the DMG and drag OpenStage to Applications or a writable APFS
external drive (choose **OpenStage → Install omg Command…** to link `omg` and
`openstage` for your terminal). On Linux—or from a terminal on macOS—you can also
install with the script below (on macOS this puts the app in `~/Applications`;
Linux opens OpenStage in the browser with `omg open`):

```bash
curl -fsSL https://github.com/Gustavoss0406/openstage/releases/latest/download/install.sh | sh
```

On Windows, in PowerShell:
`irm https://github.com/Gustavoss0406/openstage/releases/latest/download/install.ps1 | iex`.
Coming from an earlier OpenStage? Its last update brings your projects and
settings over and leaves its own data as it was; chats stay there, and each can
be copied as text into a new chat.

OpenStage ships without a model. On first launch, connect a provider or a
coding agent you already use: [first run](docs/foundation.md).

## Features

- **Let the agent build the game.** The agent drafts the design doc, writes the
  code, runs the game in a live preview, then plays it and tries a fix when something breaks.
- **One canvas for every asset.** Generate images, video, 3D models, animation,
  voices, sound effects, and music with AI, and keep them organized on one
  canvas, ready to use in your game.
- **Publish to a link.** Anyone can play it in the browser, and it shows up in
  the Community. A multiplayer game's rooms,
  and its players' sign-in, saves, and leaderboards, come with it.
- **Extend it with plugins.** A plugin can teach the agent new skills, give it
  new tools, and add panels, agents, and model providers to the app. Official
  plugins cover Godot, Unity, Unreal Engine, Blender, Aseprite, Tiled, and TapTap Maker:
  add one from **Discover** in **Plugins**, or with `omg plugin add godot`. Or
  [make your own](docs/plugins.md).
- **Add Skills.** A Skill teaches the agent one kind of work, like a pixel
  style or hit feel. Install one from **Discover** in **Skills**, or from
  GitHub, a folder, or a ZIP, for every project or for one project. Save one
  from a conversation that went well, and
  [publish your own](docs/skills.md).
- **Bring your own agent.** Run OpenStage on the built-in Pi agent with
  your own model providers' keys, or on Claude Code, Codex, Antigravity or
  OpenCode. No per-run credits. It works the other way too: use the
  canvas, media generation, and playtesting from your own agent, with
  `omg setup` for Claude Code and Codex or `omg mcp` for any other.
  [Models](docs/foundation.md#providers) ·
  [Agents](docs/engine.md#chats-and-agents)
- **Use it from anywhere.** One local engine runs everything, and the desktop
  app, the browser, the `omg` command line, and a phone on the same Wi-Fi are
  equal ways into it. Whatever you can do, an agent can do too.

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/engine-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/engine-light.svg" />
    <img alt="OpenStage's architecture: one engine on your computer, which the desktop app, the browser, the omg command line, a phone and your own agent all reach, running coding agents, plugins, Skills and the game SDK" src="docs/assets/engine-light.svg" width="100%" />
  </picture>
</p>

## What you can make

Three games our team made with OpenStage:

<table>
  <tr>
    <td width="33%"><img src="docs/assets/showcase/interactive-film.webp" alt="An interactive film made with OpenStage" width="100%" /></td>
    <td width="33%"><img src="docs/assets/showcase/island-builder.webp" alt="An island builder made with OpenStage" width="100%" /></td>
    <td width="33%"><img src="docs/assets/showcase/deckbuilding-roguelike.webp" alt="A deckbuilding roguelike made with OpenStage" width="100%" /></td>
  </tr>
  <tr>
    <td align="center">Interactive film</td>
    <td align="center">Island builder</td>
    <td align="center">Deckbuilding roguelike</td>
  </tr>
</table>

**Web games** (Phaser, Three.js, React Three Fiber) are the best place to
start. **General games** work with any engine or stack.
Web games can be **multiplayer**, from board and card games to realtime arenas,
played online with friends with no server of your own. See
[Multiplayer](sdk/multiplayer.md).

## Documentation

Guides for using OpenStage are at **[docs/](docs/)**:
[install](#download),
[first run](docs/foundation.md),
[models](docs/foundation.md#providers),
[Skills](docs/skills.md), and
[plugins](docs/plugins.md).

Technical references live in this repo under [`docs/`](docs/), such as
[the engine](docs/engine.md) (running, packaging, agents, the protocol),
[decisions](docs/decisions.md), the [game SDK](sdk/README.md), the
[plugin contract](docs/plugins.md), and [Skills](docs/skills.md).

## Build from source

Requires [Bun](https://bun.sh) 1.4.5+, Node.js 22.18+, and Rust.

```bash
git clone https://github.com/Gustavoss0406/openstage.git
cd openstage
bun run build:sdk      # the game SDK, which the engine copies when it installs
bun install --frozen-lockfile
bun run dev            # builds the CLI, starts the engine, opens the app with hot reload
bun run check          # typecheck, lint, and tests
```

Packaging, the desktop app, and releasing are in [the engine](docs/engine.md);
how to work in this repo is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Privacy

Your projects and API keys stay on your machine, and prompts go straight to the
providers you choose. You only need an account to publish. OpenStage sends no usage data or crash
reports; `omg doctor --bundle report.zip` packs a log for a problem report,
with tokens and keys taken out.

## Contributing

Issues and pull requests are welcome. Branch from `dev` and open PRs against
`dev`; `main` holds releases. Read [CONTRIBUTING.md](CONTRIBUTING.md), pick
up a [`good first issue`](https://github.com/Gustavoss0406/openstage/labels/good%20first%20issue)
or [`help wanted`](https://github.com/Gustavoss0406/openstage/labels/help%20wanted)
issue, and report security problems privately through [SECURITY.md](SECURITY.md).

## Community

[Issues](https://github.com/Gustavoss0406/openstage/issues)


## License

[Apache-2.0](LICENSE). The OpenStage name and logo are not covered by the license.

OpenStage is a fork of [OhMyGame](https://github.com/WhiteTowerAI/ohmygame), also Apache-2.0; see [NOTICE](NOTICE).
