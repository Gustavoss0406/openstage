<div align="center">

<a href="https://github.com/Gustavoss0406/openstage"><img src="docs/assets/banner.webp" alt="OpenStage — o estúdio open source para criar jogos com IA" width="100%" /></a>

<h3>Crie jogos conversando com IA. Open source. Funciona com modelos gratuitos.</h3>

<p>
  <a href="https://github.com/Gustavoss0406/openstage/releases"><img alt="Versão" src="https://img.shields.io/github/v/release/Gustavoss0406/openstage?include_prereleases&style=flat-square&label=versão" /></a>
  <a href="LICENSE"><img alt="Licença" src="https://img.shields.io/badge/licença-Apache%202.0-blue?style=flat-square" /></a>
</p>

<p><a href="README.md">English</a> | <b>Português (BR)</b> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a></p>

<p>
  <a href="docs/">Documentação</a> (em inglês) ·
  <a href="CHANGELOG.md">Novidades</a>
</p>

<p><img src="docs/assets/demo.gif" alt="OpenStage: um pedido digitado no chat, o agente montando um jogo de plataforma 3D e o jogo rodando" width="100%" /></p>

<p>Jogue agora, no navegador, dois jogos feitos com ele:</p>

<table>
  <tr>
    <td width="50%"><a href="https://briga-de-beco.openstage.space"><img src="docs/assets/play-briga-de-beco.webp" alt="Briga de Beco: luta num beco" /></a></td>
    <td width="50%"><a href="https://linha-de-mira.openstage.space"><img src="docs/assets/play-linha-de-mira.webp" alt="Linha de Mira: mira de rifle sobre um vale" /></a></td>
  </tr>
  <tr>
    <td align="center"><b><a href="https://briga-de-beco.openstage.space">▶ Briga de Beco</a></b><br />briga de rua, feito com o <b>Big Pickle, um modelo grátis</b></td>
    <td align="center"><b><a href="https://linha-de-mira.openstage.space">▶ Linha de Mira</a></b><br />missão de atirador, feito com o <b>Claude Sonnet</b></td>
  </tr>
</table>

</div>

Descreva um jogo no chat. O agente escreve o código, encontra os modelos 3D,
joga para conferir se funciona e publica num link que qualquer pessoa abre.
Ele roda no agente de programação que você já usa, ou em modelos gratuitos: o
jogo da animação saiu de um único pedido, feito pelo OpenCode num modelo gratuito.

> [!NOTE]
> O OpenStage está em beta. Espere arestas e conte o que quebrar.

## Experimente em 3 passos

1. **Baixe** o OpenStage para [Mac](https://github.com/Gustavoss0406/openstage/releases/latest)
   ou [Windows](https://github.com/Gustavoss0406/openstage/releases/latest) e abra.
2. **Escolha um agente.** Grátis: o [OpenCode](https://opencode.ai) com os
   modelos gratuitos dele, ou um modelo local pelo [Ollama](https://ollama.com)
   ou LM Studio. Ou use o que você já assina: Claude Code, Codex, Gemini CLI e
   outros.
3. **Descreva seu jogo** no chat e veja ele ser montado e jogado.

No Linux, ou pelo terminal no macOS:

```bash
curl -fsSL https://github.com/Gustavoss0406/openstage/releases/latest/download/install.sh | sh
```

No Windows, no PowerShell:
`irm https://github.com/Gustavoss0406/openstage/releases/latest/download/install.ps1 | iex`.

Os apps de Mac e Windows ainda não têm assinatura de código, então a primeira
abertura tem um passo a mais:

- **Mac:** arraste o OpenStage para Aplicativos e abra. Quando o macOS disser
  que não consegue verificá-lo, abra **Ajustes do Sistema → Privacidade e
  Segurança**, role até o fim e clique em **Abrir Mesmo Assim**. Ou, no
  Terminal: `xattr -dr com.apple.quarantine /Applications/OpenStage.app`
- **Windows:** se o SmartScreen avisar, clique em **Mais informações →
  Executar assim mesmo**.

Mais sobre o primeiro uso: [first run](docs/foundation.md).

## O que ele faz

- **O agente constrói o jogo.** Ele escreve o documento de design e o código,
  roda o jogo numa prévia ao vivo, joga e tenta corrigir quando algo quebra.
- **Modelos 3D e sons abertos.** O agente busca em bibliotecas abertas (Poly
  Haven, KayKit, Poly Pizza, Sketchfab e outras) e guarda a licença e o
  crédito de cada arquivo: veja [licenças dos assets](docs/asset-licenses.md).
  Ou gere imagens, 3D, vozes e música com seus próprios provedores, numa
  mesma tela.
- **Publique num link.** Qualquer pessoa joga no navegador, e o jogo aparece na
  Comunidade. Jogos multiplayer levam junto as salas, o login dos jogadores,
  os saves e os rankings.
- **Plugins.** Um plugin ensina novas habilidades ao agente, dá novas
  ferramentas e acrescenta painéis, agentes e provedores de modelos. Há
  plugins oficiais para Godot, Unity, Unreal Engine, Blender, Aseprite, Tiled e
  TapTap Maker: adicione em **Discover**, dentro de **Plugins**, ou com
  `omg plugin add godot`. Ou [faça o seu](docs/plugins.md).
- **Skills.** Uma Skill ensina ao agente um tipo de trabalho, como um estilo de
  pixel art ou a sensação de impacto de um golpe. Instale em **Discover**,
  dentro de **Skills**, ou do GitHub, de uma pasta ou de um ZIP. Salve uma a
  partir de uma conversa que deu certo e [publique a sua](docs/skills.md).
- **Modelos gratuitos ou o seu agente.** Use o OpenStage com os modelos
  gratuitos do OpenCode, com um modelo local (Ollama, LM Studio), com o agente
  Pi embutido e as chaves dos seus provedores, ou com Claude Code, Codex,
  Gemini CLI, Kilo e outros. Sem créditos por uso e sem assinatura do
  OpenStage.
- **Use de qualquer lugar.** Um único engine local roda tudo: o app desktop, o
  navegador, a linha de comando `omg` e um celular na mesma rede Wi-Fi são
  entradas iguais. O que você faz, um agente também faz.

## O que dá para fazer

**Jogos web** (Phaser, Three.js, React Three Fiber) são o melhor ponto de
partida. **Outros jogos** funcionam com qualquer engine ou stack. Jogos web
podem ser **multiplayer**, de jogos de tabuleiro e cartas a arenas em tempo
real, jogados online com amigos sem servidor próprio. Veja
[Multiplayer](sdk/multiplayer.md).

## Compilar do código-fonte

Requer [Bun](https://bun.sh) 1.4.5+, Node.js 22.18+ e Rust.

```bash
git clone https://github.com/Gustavoss0406/openstage.git
cd openstage
bun run build:sdk      # o SDK de jogos, que o engine copia ao instalar
bun install --frozen-lockfile
bun run dev            # compila a CLI, sobe o engine e abre o app com hot reload
bun run check          # typecheck, lint e testes
```

Como contribuir está em [CONTRIBUTING.md](CONTRIBUTING.md) (em inglês).

## Privacidade

Seus projetos e chaves de API ficam no seu computador, e os pedidos vão direto
para os provedores que você escolher. A conta só é necessária para publicar. O
OpenStage não envia dados de uso nem relatórios de erro;
`omg doctor --bundle report.zip` junta um log para relatar um problema, sem
tokens nem chaves.

## Contribuir

Issues e pull requests são bem-vindos, em inglês ou português. Crie a branch a
partir de `dev` e abra o PR contra `dev`. Leia o
[CONTRIBUTING.md](CONTRIBUTING.md), pegue uma issue
[`good first issue`](https://github.com/Gustavoss0406/openstage/labels/good%20first%20issue)
e relate falhas de segurança em particular pelo [SECURITY.md](SECURITY.md).

## Licença

[Apache-2.0](LICENSE). O nome e o logo OpenStage não estão cobertos pela
licença.

O OpenStage é um fork do [OhMyGame](https://github.com/WhiteTowerAI/ohmygame),
também Apache-2.0; veja o [NOTICE](NOTICE).
