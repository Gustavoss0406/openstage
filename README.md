<div align="center">

<a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/banner.webp" alt="OpenStage — the open-source studio for making games with AI" width="100%" /></a>

<h3>Build games by chatting with AI. Open source. Works with free models.</h3>

<p>
  <a href="https://github.com/Gustavoss0406/openstage/releases"><img alt="Release" src="https://img.shields.io/github/v/release/Gustavoss0406/openstage?include_prereleases&style=flat-square&label=release" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square" /></a>
</p>

<p><b>English</b> | <a href="README.pt-BR.md">Português (BR)</a> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a></p>

<p>
  <a href="docs/">Docs</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p><img src="docs/assets/demo.gif" alt="OpenStage: a prompt typed in the chat, the agent building a 3D platformer, and the game running" width="100%" /></p>

<p>Play two games made with it, right in your browser (their text is in Portuguese):</p>

<table>
  <tr>
    <td width="50%"><a href="https://briga-de-beco.openstage.space"><img src="docs/assets/play-briga-de-beco.webp" alt="Briga de Beco: fighting in an alley" /></a></td>
    <td width="50%"><a href="https://linha-de-mira.openstage.space"><img src="docs/assets/play-linha-de-mira.webp" alt="Linha de Mira: aiming a rifle across a valley" /></a></td>
  </tr>
  <tr>
    <td align="center"><b><a href="https://briga-de-beco.openstage.space">▶ Briga de Beco</a></b><br />a street brawler, made with <b>Big Pickle, a free model</b></td>
    <td align="center"><b><a href="https://linha-de-mira.openstage.space">▶ Linha de Mira</a></b><br />a sniper mission, made with <b>Claude Sonnet</b></td>
  </tr>
</table>

</div>

Describe a game in the chat. The agent writes the code, finds the 3D models,
plays the game to check it works, and publishes it to a link anyone can open.
It runs on the coding agent you already use, or on free models: the game
in the animation was made from one prompt by OpenCode on a free model.

> [!NOTE]
> OpenStage is in beta. Expect rough edges, and tell us what breaks.

## Try it in 3 steps

1. **Download** OpenStage for [Mac](https://github.com/Gustavoss0406/openstage/releases/latest)
   or [Windows](https://github.com/Gustavoss0406/openstage/releases/latest), and open it.
2. **Pick an agent.** Free: [OpenCode](https://opencode.ai) with its free
   models, or a local model through [Ollama](https://ollama.com) or LM Studio.
   Or use what you already pay for: Claude Code, Codex, Gemini CLI, and more.
3. **Describe your game** in the chat, and watch it build and play.

On Linux, or from a terminal on macOS:

```bash
curl -fsSL https://github.com/Gustavoss0406/openstage/releases/latest/download/install.sh | sh
```

On Windows, in PowerShell:
`irm https://github.com/Gustavoss0406/openstage/releases/latest/download/install.ps1 | iex`.

The Mac and Windows builds aren't code-signed yet, so the first open takes one
more step:

- **Mac:** drag OpenStage to Applications and open it. When macOS says it can't
  check it, open **System Settings → Privacy & Security**, scroll down and click
  **Open Anyway**. Or, in Terminal:
  `xattr -dr com.apple.quarantine /Applications/OpenStage.app`
- **Windows:** if SmartScreen warns, click **More info → Run anyway**.

More on the first run: [first run](docs/foundation.md).

## Features

- **Let the agent build the game.** The agent drafts the design doc, writes the
  code, runs the game in a live preview, then plays it and tries a fix when something breaks.
- **Open 3D models and sounds.** The agent searches open libraries (Poly
  Haven, KayKit, Poly Pizza, Sketchfab and more) and keeps each file's license
  and credit: see [asset licenses](docs/asset-licenses.md). Or generate
  images, 3D, voices and music with your own providers, on one canvas.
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
- **Free models, or your own agent.** Run OpenStage on OpenCode's free
  models, on a local model (Ollama, LM Studio), on the built-in Pi agent with
  your own providers' keys, or on Claude Code, Codex, Gemini CLI, Kilo and
  more. No per-run credits, no OpenStage subscription. It works the other way too: use the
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

**Web games** (Phaser, Three.js, React Three Fiber) are the best place to
start. **General games** work with any engine or stack.
Web games can be **multiplayer**, from board and card games to realtime arenas,
played online with friends with no server of your own. See
[Multiplayer](sdk/multiplayer.md).

## Documentation

Guides for using OpenStage are at **[docs/](docs/)**:
[install](#try-it-in-3-steps),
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
