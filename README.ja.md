<div align="center">

<a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/banner.webp" alt="OpenStage：AI でゲームを作るためのオープンソーススタジオ" width="100%" /></a>

<p><b>AI でゲームを作るためのオープンソーススタジオ。</b></p>

<p>
  <a href="https://github.com/Gustavoss0406/openstage/releases"><img alt="リリース" src="https://img.shields.io/github/v/release/Gustavoss0406/openstage?include_prereleases&style=flat-square&label=release" /></a>
  <a href="LICENSE"><img alt="ライセンス" src="https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square" /></a>
</p>

<p><a href="README.md">English</a> | <a href="README.pt-BR.md">Português (BR)</a> | <a href="README.zh-CN.md">简体中文</a> | <b>日本語</b></p>

<p>
  <a href="docs/">ドキュメント</a> ·
  <a href="CHANGELOG.md">変更履歴</a>
</p>

<p><a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/screenshot.webp" alt="OpenStage：左側でエージェントとチャットし、右側でエージェントが作ったゲームが動いている" width="100%" /></a></p>

<p>これで作った 2 本のゲームを、今すぐブラウザで遊べます（ポルトガル語）：</p>

<table>
  <tr>
    <td width="50%"><a href="https://briga-de-beco.openstage.space"><img src="docs/assets/play-briga-de-beco.webp" alt="Briga de Beco: 路地での格闘" /></a></td>
    <td width="50%"><a href="https://linha-de-mira.openstage.space"><img src="docs/assets/play-linha-de-mira.webp" alt="Linha de Mira: 谷越しにライフルで狙う" /></a></td>
  </tr>
  <tr>
    <td align="center"><b><a href="https://briga-de-beco.openstage.space">▶ Briga de Beco</a></b><br />路地裏の格闘ゲーム。<b>無料モデル Big Pickle</b> で制作</td>
    <td align="center"><b><a href="https://linha-de-mira.openstage.space">▶ Linha de Mira</a></b><br />スナイパーのミッション。<b>Claude Sonnet</b> で制作</td>
  </tr>
</table>

</div>

作りたいゲームを説明すると、エージェントが企画書を書き、アートを作り、コードを書き、実際にプレイして動作を確かめ、誰でも開けるリンクとして公開します。企画書、画像、動画、3D、音声はコードと並んで 1 つのキャンバスに置かれるので、5 つのアプリを行き来する必要はありません。

> [!NOTE]
> OpenStage は現在ベータ版です。粗い部分もあるので、不具合を見つけたらぜひ教えてください。

## ダウンロード

| プラットフォーム               | ダウンロード                                                 |
| ------------------------------ | ------------------------------------------------------------ |
| macOS（Apple シリコンと Intel） | [OpenStage for Mac](https://github.com/Gustavoss0406/openstage/releases/latest)         |
| Windows（x64）                 | [OpenStage for Windows](https://github.com/Gustavoss0406/openstage/releases/latest) |

過去のビルドとリリースノートは [Releases](https://github.com/Gustavoss0406/openstage/releases) にあります。Mac 版と Windows 版はまだコード署名されていません。Windows で SmartScreen の警告が出たら「詳細情報 → 実行」を選びます。Mac で初回に「確認できません」と出たら、「システム設定 → プライバシーとセキュリティ」の下部で「このまま開く」をクリックするか、ターミナルで `xattr -dr com.apple.quarantine /Applications/OpenStage.app` を実行します。

macOS では DMG を開き、OpenStage を「アプリケーション」または書き込み可能な APFS 外付けドライブにドラッグします（ターミナルで使うには **OpenStage → omg コマンドをインストール…** を選びます）。Linux や macOS のターミナルからインストールすることもできます（macOS では `~/Applications` にアプリが入り、Linux では `omg open` でブラウザに OpenStage を開きます）：

```bash
curl -fsSL https://github.com/Gustavoss0406/openstage/releases/latest/download/install.sh | sh
```

Windows では PowerShell で `irm https://github.com/Gustavoss0406/openstage/releases/latest/download/install.ps1 | iex` を実行します。以前の OpenStage を使っていた場合は、その最後のアップデートがプロジェクトと設定を移します。以前のアプリのデータはそのまま残ります。チャットは以前のアプリに残り、それぞれテキストとしてコピーして新しいチャットに貼り付けられます。

OpenStage にはモデルが同梱されていません。初回起動時に、モデルプロバイダーか、すでに使っているコーディングエージェントを接続してください：[初回起動](docs/foundation.md)。

## 機能

- **ゲーム作りはエージェントに任せる。** エージェントが企画書を書き、コードを書き、ライブプレビューでゲームを動かし、実際にプレイして、問題があれば修正を試みます。
- **すべてのアセットを 1 つのキャンバスに。** 画像、動画、3D モデル、アニメーション、ボイス、効果音、音楽を AI で生成し、1 つのキャンバスで整理して、そのままゲームで使えます。
- **リンクとして公開。** 誰でもブラウザでプレイでき、コミュニティにも掲載されます。マルチプレイヤーゲームのルーム、プレイヤーのサインイン、セーブデータ、リーダーボードも一緒に公開されます。
- **プラグインで拡張。** プラグインは、エージェントに新しいスキルやツールを与え、アプリにパネル、エージェント、モデルプロバイダーを追加できます。公式プラグインは Godot、Unity、Unreal Engine、Blender、Aseprite、Tiled、TapTap Maker に対応していて、**Plugins** ページの **Discover** か `omg plugin add godot` で追加できます。[自分で作る](docs/plugins.md)こともできます。
- **Skill を追加。** Skill は、ピクセルアートの画風や打撃感など、エージェントに一種類の仕事を教えます。**Skills** ページの **Discover** から、または GitHub、フォルダー、ZIP から、すべてのプロジェクト用または一つのプロジェクト用にインストールできます。うまくいった会話を Skill として保存し、[自分の Skill を公開](docs/skills.md)することもできます。
- **自分のエージェントを使う。** OpenStage は内蔵の Pi エージェントに自分のモデルプロバイダーのキーを設定して動かすことも、Claude Code、Codex、Antigravity、OpenCode で動かすこともできます。実行ごとのクレジットはかかりません。逆方向にも使えます：自分のエージェントから OpenStage のキャンバス、メディア生成、プレイテストを利用できます。Claude Code と Codex は `omg setup`、ほかのエージェントは `omg mcp` でつなぎます。[モデル](docs/foundation.md#providers) · [エージェント](docs/engine.md#chats-and-agents)
- **どこからでも使える。** すべてはローカルの 1 つのエンジンが動かし、デスクトップアプリ、ブラウザ、`omg` コマンド、同じ Wi-Fi のスマートフォンが対等な入り口になります。あなたにできることは、エージェントにもできます。

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/engine-dark.ja.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/engine-light.ja.svg" />
    <img alt="OpenStage の構成：コンピューター上の 1 つのエンジンに、デスクトップアプリ、ブラウザ、omg コマンド、スマートフォン、自分のエージェントがつながり、エンジンがコーディングエージェント、プラグイン、Skill、ゲーム SDK を動かす" src="docs/assets/engine-light.ja.svg" width="100%" />
  </picture>
</p>

## 作れるもの

私たちのチームが OpenStage で作った 3 つのゲーム：

<table>
  <tr>
    <td width="33%"><img src="docs/assets/showcase/interactive-film.webp" alt="OpenStage で作ったインタラクティブ映画" width="100%" /></td>
    <td width="33%"><img src="docs/assets/showcase/island-builder.webp" alt="OpenStage で作った島づくりゲーム" width="100%" /></td>
    <td width="33%"><img src="docs/assets/showcase/deckbuilding-roguelike.webp" alt="OpenStage で作ったデッキ構築ローグライク" width="100%" /></td>
  </tr>
  <tr>
    <td align="center">インタラクティブ映画</td>
    <td align="center">島づくりゲーム</td>
    <td align="center">デッキ構築ローグライク</td>
  </tr>
</table>

**Web ゲーム**（Phaser、Three.js、React Three Fiber）は最初の一歩に最適です。**汎用ゲーム**はどんなエンジンや技術スタックでも使えます。Web ゲームは**マルチプレイヤー**にもでき、ボードゲームやカードゲームからリアルタイム対戦まで、自前のサーバーなしで友だちとオンラインで遊べます。詳しくは[マルチプレイヤー](sdk/multiplayer.md)を参照してください。ほかの人が作ったゲームを遊ぶ。

## ドキュメント

OpenStage の使い方ガイドは **[docs/](docs/)** にあります：[インストール](#download)、[初回起動](docs/foundation.md)、[モデル](docs/foundation.md#providers)、[Skill](docs/skills.md)、[プラグイン](docs/plugins.md)。

技術リファレンス（英語）はこのリポジトリの [`docs/`](docs/) にあります。たとえば[エンジン](docs/engine.md)（実行、パッケージング、エージェント、プロトコル）、[決定事項](docs/decisions.md)、[ゲーム SDK](sdk/README.md)、[プラグイン仕様](docs/plugins.md)、[Skill](docs/skills.md) などです。

## ソースからビルド

[Bun](https://bun.sh) 1.4.5 以上、Node.js 22.18 以上、Rust が必要です。

```bash
git clone https://github.com/Gustavoss0406/openstage.git
cd openstage
bun run build:sdk      # the game SDK, which the engine copies when it installs
bun install --frozen-lockfile
bun run dev            # CLI をビルドし、エンジンを起動して、ホットリロード付きでアプリを開く
bun run check          # 型チェック、lint、テスト
```

パッケージング、デスクトップアプリ、リリースは[エンジン](docs/engine.md)を、このリポジトリでの作業方法は [CONTRIBUTING.md](CONTRIBUTING.md) を参照してください。

## プライバシー

プロジェクトと API キーは手元のマシンに残り、プロンプトは選択したプロバイダーへ直接送られます。アカウントが必要なのは公開するときだけです。OpenStage は利用データやクラッシュレポートを送信しません。`omg doctor --bundle report.zip` は、トークンとキーを除いたログを問題報告用にまとめます。

## コントリビュート

Issue とプルリクエストを歓迎します。`dev` からブランチを切り、PR も `dev` に向けてください。`main` はリリース用です。[CONTRIBUTING.md](CONTRIBUTING.md) を読み、[`good first issue`](https://github.com/Gustavoss0406/openstage/labels/good%20first%20issue) や [`help wanted`](https://github.com/Gustavoss0406/openstage/labels/help%20wanted) の Issue から始めてみてください。セキュリティ上の問題は [SECURITY.md](SECURITY.md) に従って非公開で報告してください。

## コミュニティ

[Issues](https://github.com/Gustavoss0406/openstage/issues)


## ライセンス

[Apache-2.0](LICENSE)。OpenStage の名称とロゴはライセンスの対象外です。

OpenStage is a fork of [OhMyGame](https://github.com/WhiteTowerAI/ohmygame), also Apache-2.0; see [NOTICE](NOTICE).
