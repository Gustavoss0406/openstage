<div align="center">

<a href="https://tibum.app"><img src="docs/assets/banner.webp" alt="OpenStage — the open-source studio for making games with AI" width="100%" /></a>

<p><b>The open-source studio for making games with AI.</b></p>

<p>
  <a href="https://github.com/tibumhq/tibum/releases"><img alt="Release" src="https://img.shields.io/github/v/release/tibumhq/tibum?include_prereleases&style=flat-square&label=release" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square" /></a>
  <a href="https://discord.gg/TkrgvGQ2Zc"><img alt="Discord" src="https://img.shields.io/badge/discord-join-5865F2?style=flat-square&logo=discord&logoColor=white" /></a>
</p>

<p><a href="https://trendshift.io/repositories/291307?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-291307" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/291307" alt="WhiteTowerAI%2Ftibum | Trendshift" width="250" height="55"/></a></p>

<p><b>English</b> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a></p>

<p>
  <a href="https://tibum.app">Website</a> ·
  <a href="https://tibum.app/docs/">Docs</a> ·
  <a href="https://tibum.app/community/">Community games</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p><a href="https://tibum.app"><img src="docs/assets/screenshot.webp" alt="OpenStage: chat with the agent on the left, the game it built running on the right" width="100%" /></a></p>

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
| macOS (Apple silicon and Intel)  | [OpenStage for Mac](https://tibum.app/download/mac)       |
| Windows (x64)                    | [OpenStage for Windows](https://tibum.app/download/windows) |

Older builds and release notes are on [Releases](https://github.com/tibumhq/tibum/releases).
The Windows build isn't code-signed yet, so SmartScreen may warn on first install.

On macOS, open the DMG and drag OpenStage to Applications or a writable APFS
external drive (choose **OpenStage → Install omg Command…** to link `omg` and
`tibum` for your terminal). On Linux—or from a terminal on macOS—you can also
install with the script below (on macOS this puts the app in `~/Applications`;
Linux opens OpenStage in the browser with `omg open`):

```bash
curl -fsSL https://github.com/tibumhq/tibum/releases/latest/download/install.sh | sh
```

On Windows, in PowerShell:
`irm https://github.com/tibumhq/tibum/releases/latest/download/install.ps1 | iex`.
Coming from an earlier OpenStage? Its last update brings your projects and
settings over and leaves its own data as it was; chats stay there, and each can
be copied as text into a new chat.

OpenStage ships without a model. On first launch, connect a provider or a
coding agent you already use: [first run](https://tibum.app/docs/first-run/).

## Features

- **Let the agent build the game.** The agent drafts the design doc, writes the
  code, runs the game in a live preview, then plays it and tries a fix when something breaks.
- **One canvas for every asset.** Generate images, video, 3D models, animation,
  voices, sound effects, and music with AI, and keep them organized on one
  canvas, ready to use in your game.
- **Publish to a link.** Anyone can play it in the browser, and it shows up in
  the [Community](https://tibum.app/community/). A multiplayer game's rooms,
  and its players' sign-in, saves, and leaderboards, come with it.
- **Extend it with plugins.** A plugin can teach the agent new skills, give it
  new tools, and add panels, agents, and model providers to the app. Official
  plugins cover Godot, Unity, Unreal Engine, Blender, Aseprite, Tiled, and TapTap Maker:
  add one from **Discover** in **Plugins**, or with `omg plugin add godot`. Or
  [make your own](https://tibum.app/docs/plugins/make/).
- **Add Skills.** A Skill teaches the agent one kind of work, like a pixel
  style or hit feel. Install one from **Discover** in **Skills**, or from
  GitHub, a folder, or a ZIP, for every project or for one project. Save one
  from a conversation that went well, and
  [publish your own](https://tibum.app/docs/skills/publish/).
- **Bring your own agent.** Run OpenStage on the built-in Pi agent with
  your own model providers' keys, or on Claude Code, Codex, Antigravity or
  OpenCode. No per-run credits. It works the other way too: use the
  canvas, media generation, and playtesting from your own agent, with
  `omg setup` for Claude Code and Codex or `omg mcp` for any other.
  [Models](https://tibum.app/docs/models/) ·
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
[Play what others made](https://tibum.app/community/).

## Documentation

Guides for using OpenStage are at **[tibum.app/docs](https://tibum.app/docs/)**:
[install](https://tibum.app/docs/install/),
[first run](https://tibum.app/docs/first-run/),
[models](https://tibum.app/docs/models/),
[Skills](https://tibum.app/docs/skills/), and
[plugins](https://tibum.app/docs/plugins/).

Technical references live in this repo under [`docs/`](docs/), such as
[the engine](docs/engine.md) (running, packaging, agents, the protocol),
[decisions](docs/decisions.md), the [game SDK](sdk/README.md), the
[plugin contract](docs/plugins.md), and [Skills](docs/skills.md).

## Build from source

Requires [Bun](https://bun.sh) 1.4.5+, Node.js 22.18+, and Rust.

```bash
git clone https://github.com/tibumhq/tibum.git
cd tibum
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
up a [`good first issue`](https://github.com/tibumhq/tibum/labels/good%20first%20issue)
or [`help wanted`](https://github.com/tibumhq/tibum/labels/help%20wanted)
issue, and report security problems privately through [SECURITY.md](SECURITY.md).

## Community

[Discord](https://discord.gg/TkrgvGQ2Zc) ·
[QQ group 460706923](https://qun.qq.com/universal-share/share?ac=1&authKey=65LzSf96ttluVSAPzPKJvrsoQ0NSQHPJnhgJImnnqIik9uK64ljVd%2FzkRWb8Xanz&busi_data=eyJncm91cENvZGUiOiI0NjA3MDY5MjMiLCJ0b2tlbiI6InNUNWR3U05OeVlMZEVCK0YxNUNKckplazliYklGRnV6ZUZGM1NlV29vYVdKNGkrR2g2c28zNG1kdDFFcHllczMiLCJ1aW4iOiIyNDUxMjQwODEifQ%3D%3D&data=CQ5T4W2Ac1NWWg56dH_HQwixT7faVMm5Xq5kZsLgx9TDBGxeqs3mwXNLVUpO83oOUobc1qXBosRKYmWnziWboA&svctype=4&tempid=h5_group_info) ·
[Issues](https://github.com/tibumhq/tibum/issues)

## Star History

<a href="https://www.star-history.com/?repos=whitetowerai%2Ftibum&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=tibumhq/tibum&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=tibumhq/tibum&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=tibumhq/tibum&type=date&legend=top-left" />
  </picture>
</a>

## License

[Apache-2.0](LICENSE). The OpenStage name and logo are not covered by the license.
