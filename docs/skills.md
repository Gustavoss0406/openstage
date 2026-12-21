# Skills

A Skill is a standard [Agent Skills](https://agentskills.io) folder: a `SKILL.md` file starting with `name` and `description` frontmatter, alongside any supporting files it references. OpenStage delivers active Skills to every agent in a chat (Claude Code, Codex, Pi, and ACP agents). For background and trade-offs from the legacy app, see [the earlier Skills research](https://github.com/WhiteTowerAI/ohmygame/blob/5aaea739/docs/research/skills.zh-CN.md).

## Where Skills live

| Scope | Folder | Notes |
| --- | --- | --- |
| Built-in | `skills/` in the install | OpenStage's own Skills, included in every chat: `tibum` (how to use `omg`) and `find-skills` (when and how to search the market and add a Skill to the project) |
| Plugin | Folder named by a plugin manifest's `skills` | Active in projects where the plugin is starred or open as a panel; see [plugin Skills](plugins.md#skills) |
| Global (all projects) | `skills/<name>/` under `<home>` | Included in chats across every project |
| Project | `<project>/.agents/skills/<name>/` | Checked into Git and included in project exports |

- When names collide, a project's own Skill overrides a global Skill, and a global Skill overrides a plugin's Skill.
- A project can disable a shared (global, active plugin, or built-in) Skill—or enable an unstarred plugin's Skill—in `tibum.json`: `{ "skills": { "hit-feel": false, "tiled-maps": true } }`.
- Skills placed in `<project>/.claude/skills` are read natively by Claude Code only; OpenStage lists them for visibility without forwarding them to other agents.

## Keeping descriptions short

Agents carry every active Skill's `name` and `description` on every turn, while reading the full `SKILL.md` body only when needed (see [decisions](decisions.md), "Skill descriptions cost tokens on every step"). Keep `description` to one or two sentences under 300 characters, put detailed procedures in the `SKILL.md` body and companion files, and install game-specific Skills into that project rather than globally.

## How agents receive Skills

OpenStage stages active Skills when starting an agent process for a chat and removes the staged copy when the process closes:

- **Claude Code**: packaged as a per-chat plugin named `tibum`, appearing in the `/` menu as `/tibum:<name>`.
- **Codex**: copied into a staged directory and registered via `skills/extraRoots/set`; Codex reads `<project>/.agents/skills` natively.
- **Pi**: passed via `--skill <folder>` for each Skill.
- **ACP agents** (Antigravity, OpenCode, etc.): copied into a staged directory, passed via session `additionalDirectories` when supported, and summarized in the opening turn context.

## Commands

- `omg skill list`: lists Skills visible to agents here, including any disabled or shadowed by the project.
- `omg skill add <source> [--project] [--names a,b] [--replace]`: previews what will be installed and where; requires `--yes` to install. `<source>` can be:
  - A local folder or `.zip`, where every folder containing `SKILL.md` counts as a Skill;
  - A marketplace id `publisher/name` (installed together with any sibling Skills it links to);
  - GitHub: `owner/repo[@tag]` (when no marketplace entry matches that id), `github:owner/repo` (latest Release tarball, falling back to the repository's default branch), or `https://github.com/owner/repo/tree/<branch>/<folder>`.
- `omg skill remove <name> [--project]`.
- `omg skill update [name] [--project]`: checks for and applies updates to marketplace-installed Skills, warning in the preview if local files were modified since installation.
- `omg skill enable <name> --enabled/--no-enabled`: enables or disables a shared Skill (global, plugin, or built-in) in the current project's `tibum.json`.
- `omg skill open <name> [--scope …] [--plugin …]`: opens the Skill's folder in the system file manager (local machine only).
- `omg skill market [--refresh] [--query <words>] [--category <id>] [--limit <n>]`: lists Skills and collections from the marketplace and marks installed ones, falling back to the cached index with a notice when offline. `--query` ranks Skills by how many of the words they answer (a word matches the start of one, in the name above a category above the description), ten unless `--limit` says; `--category` keeps one category's.
- `omg skill show <name> [--scope …] [--plugin …] [--file <path>]`: reads the active Skill's `SKILL.md` (or another text or image file inside it) along with its file listing.
- `omg skill move <name> --to global|project [--replace]`: moves a Skill between the current project and all projects, preserving its recorded install source.
- `omg skill publish <name>… [--project] [--repository <repo> --title <title> [--description …] [--cover <image>]]`: publishes to the marketplace; see [Publishing](#publishing) below.
- `omg skill catalog [--query <words>] [--category <id>]`: lists the contextual library (below), searched like the market.
- `omg skill analyze [request] [--agent …] [--model …]`: runs the Context Analyzer on the game now, without a chat turn, and prints the pick as `omg skill context` does. `node scripts/eval-context.ts` uses it to check the analyzer on a real agent against the spec's cases (A–H).
- `omg skill context`: this game's pick: each Skill, its level, who picked it and why; needs no Skill covers; what the person took out.
- `omg skill pick --add <name> [--level required|recommended|optional]` / `--remove <name>`: the person's own change to the pick, kept by later picks (a Skill taken out is never picked again); previews, then `--yes`.
- `omg github login [--background]`, `omg github status`, `omg github logout`: manages the GitHub account used for publishing.

## Skills chosen for the game

Beside the built-in Skills, the install carries a library of contextual Skills in `skills/contextual/<name>/`
(cameras, weapons, melee, movement and parkour, platformers, animation, physics, AI, vehicles, survival, RPG,
building, strategy, horror, multiplayer and other genres). They are not given to every chat: before each turn
OpenStage's Context Analyzer (a session of the chat's own agent and model, like the prompt optimizer) reads the
first request, the spec, the project, the requests since, the request now and the pick before, and picks what
the game needs as `required`, `recommended` or `optional`. The engine adds what they need, removes what only a
dropped Skill needed, settles conflicts, keeps the person's choices, and gives a chat at most 8 Skills
(required and recommended; optional ones are named in the brief, read with `omg skill show`). The pick is kept
in `<project>/.tibum/context.json`; the brief's section "Skills for this game" says which to read now. The
visual inspector judges the frames also against the picked Skills' `## Visual check` lines. Needs no Skill of
the library covers are looked up in the Skills market (its saved index, or a read of a few seconds): the best
Skill answering at least half a need's words, not one the project has, up to four; the brief names them for the
builder to look at and add with `omg skill add <id> --project --yes` if they fit. OpenStage never installs them
itself. Turn it off with
`omg config set chat.skills off` (or `OMG_CHAT_SKILLS=off`).

A contextual Skill's frontmatter adds, under `metadata`, `openstage-category`, and as comma lists
`openstage-requires` (given with it), `openstage-related`, `openstage-conflicts` and `openstage-engines`
(`three`, `phaser`, `canvas`; none for any). Its body has the sections `Use when`, `Build it`, `In this
runtime` (only what OpenStage and the runtime really have), `Common mistakes`, `Playtest check` and `Visual
check`, and stays under 8 KB. `test/skills.test.ts` checks every one. More can be added in `<home>/contextual/`.

## Saving from a chat

The first item in the chat composer's `/` menu is **Save as Skill** (provided by OpenStage regardless of whether the agent supports native slash commands). Selecting it adds a **Save as Skill** chip above the composer where you can describe what to capture—or send it blank, which defaults to `"Save this as a Skill."` OpenStage appends instructions telling the agent to write `<project>/.agents/skills/<name>/SKILL.md` with `name` and `description` frontmatter, omit secrets and machine-specific absolute paths, and update an existing related Skill rather than duplicating it.

When the turn finishes, the engine compares `<project>/.agents/skills/*/SKILL.md` before and after the turn. Any created or updated Skill adds a notice row in the chat ("Saved Skill X" or "Updated Skill X") with **View** (opens it in the Skills page) and **Use in all projects** (`omg skill move X --to global`, also available from a project Skill's menu on the Skills page).

## Skills page

**Skills** sits in the sidebar ahead of **Plugins**, with two tabs (**Discover** opens first when marketplace entries exist):

- **Discover**: category-filtered cover cards—with collections shown as a single card ("N Skills") and animated previews on hover. Clicking a card opens a detail sheet showing its description, **Install** / **Install collection** (choosing all projects or one project), metadata (publisher, size, whether scripts are included, parent collection), and any linked Skills installed alongside it. Name collisions prompt before replacing. When the marketplace is unreachable, the page explains why and notes that Skills can still be added from GitHub or this computer; when disabled, it says so. Cover images load strictly from the marketplace host.
- **Add** (local machine only): accepts a GitHub URL or a local folder/ZIP path, lets you choose all projects or a single project, and previews discovered Skills before installing.
- **Installed**: groups installed Skills on the left under **All projects** and each project, with plugin-provided and OpenStage built-in Skills folded below; the right pane renders the selected Skill's `SKILL.md` and file tree, with a delete action on the local machine. Plugin Skills follow their plugin's lifecycle and are read-only here, with **Open plugin** jumping to the Plugins page.

Symlinks inside Skills are rejected, and a single source archive/folder may not exceed 50 MB or 5,000 files. Install provenance is tracked in `<home>/skills.json` (never overwritten if unreadable).

## Marketplace

OpenStage reads the Skills marketplace (`skills.ohmygame.ai`, configured via `skills.url`, or `off` to disable):

- The pointer file resolves a content-addressed index verified by SHA-256;
- Every Skill Release is signature-verified against the marketplace public key, tarballs must come from the index's own host without redirects, and downloads verify both byte size and SHA-256;
- The verified index is cached in `<home>/skills-market.json` for 30 minutes and reused with a notice when offline.

## Publishing

Matching the legacy app's **Publish to Discover**: Skills you authored (created locally or installed from a local folder or ZIP—not installed from the marketplace or GitHub) publish to a public repository under your own GitHub account and appear in Discover within 30 minutes.

- **Sign-in**: `omg github login` uses GitHub's device flow (sharing the legacy Plugin Publisher OAuth App and requesting only `public_repo`): enter the displayed code on GitHub. The token and login are stored in the engine's secret store (system keychain or owner-only file) and never appear in output. If GitHub rejects the token later, the engine signs out automatically.
- **Single Skill**: publishes to `<login>/<name>` with files at the repository root and marketplace id `<lowercase-login>/<name>`.
- **Collection (multiple Skills)**: publishes to a user-named repository (`--repository`), placing each Skill under `skills/<name>/`, generating a root `README.md` (title, summary, and one line per Skill), and optionally attaching a cover image (PNG, JPEG, or WebP up to 5 MB).
- Adds the `tibum-skill` repository topic and creates a Release tagged by content hash: re-publishing unchanged content is a no-op; removed Skill files are deleted from the repository while unrelated files added by the author (such as `LICENSE` or GitHub workflows) are left intact.
- Validates marketplace rules before pushing: `SKILL.md`'s `name` must match its folder name, `description` is required (up to 1,024 characters), each Skill is at most 20 MB and 5,000 files, and any relative links pointing into a sibling Skill require publishing that sibling in the same collection. An existing repository with the same name that does not belong to this Skill is left untouched.
- Publishing is a `public` action: without `--yes` it previews what will be published and where; when invoked by an agent inside a chat, the chat prompts for confirmation first.
- **Web UI**: own Skills under **Skills › Installed** include **Publish to Discover** in their menu—prompting for GitHub device sign-in first if needed ("Copy code and open GitHub"), then allowing sibling Skills from the same scope to be checked and published together as a collection.

Automated tests run strictly against the fake GitHub server (`OMG_GITHUB_API`, `OMG_GITHUB_LOGIN`), never against real GitHub.
