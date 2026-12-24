# Decisions

Why OpenStage is built the way it is. Grouped by area: each heading states the decision itself, followed by the date it was made or last updated in parentheses, the rationale, and what we intentionally do not do.

- Keep only decisions that hold today. When a decision changes, update the entry in place with the new date; when overturned, delete it—Git history keeps the record.
- One decision per entry; detailed usage belongs in the corresponding guide, linked from here.
- Plans, retrospectives, research, and experiments from the Next rewrite live in merge commit [`5aaea739`](https://github.com/WhiteTowerAI/ohmygame/tree/5aaea739). "Legacy" refers to the earlier Electron app.

Contents: [Overall](#overall) · [Engine core](#engine-core) · [Chat and agents](#chat-and-agents) · [Generation and models](#generation-and-models) · [Projects and sharing](#projects-and-sharing) · [Canvas](#canvas) · [Plugins and Skills](#plugins-and-skills) · [Web UI](#web-ui) · [Desktop and mobile](#desktop-and-mobile) · [Releasing and updating](#releasing-and-updating) · [Documentation and tests](#documentation-and-tests)

## Overall

### OpenStage is a fork of OhMyGame: rebrand what people see, keep the internal `omg` names (2026-12-14)

OpenStage forks [WhiteTowerAI/ohmygame](https://github.com/WhiteTowerAI/ohmygame) at `dev` (Apache-2.0). The OhMyGame name and logo are not licensed, so every user-facing name, domain, bundle identifier, package scope and data folder says OpenStage. The internal `omg` prefix (CLI binary, `OMG_` environment variables, `omg-*` CSS classes and elements, `omg-plugin.json`) stays: it is not the trademark, and renaming it would break existing plugins and scripts for no gain. Root `NOTICE` credits the upstream project and the per-asset `NOTICE.md` files are kept as they are. The engine takes `@tibum/game-sdk` from `sdk/game-sdk` (`file:`), built locally, until OpenStage publishes it to npm: the published `@ohmygame/game-sdk` names itself inside its files, so an alias of it can't stand in. A fresh clone runs `bun run setup`, which builds the SDK before installing. Decisions below dated before 2026-12-14 were made by the upstream maintainers; links to `tibumhq/tibum` history before that date point to upstream commits.

### Brazilian Portuguese is a first-class UI language (2026-12-14)

`pt-BR` sits beside `en` and `zh-CN` in the web UI, the plugin UI kit, the native menus and the built-in templates, and a browser or system set to any `pt` tag gets it. Text from the engine and for agents stays English, as before.

### The engine is the product; CLI, web UI, desktop shell, and MCP are equal frontends of one command catalog (2026-12-04)

The engine exposes a single public command catalog, and every frontend goes through it on equal terms. A frontend-private route is a bug, except for shell-only OS capabilities (windows, native dialogs, opening a terminal) and the web UI's own display state (`/v1/ui`). Adding a capability to the engine makes it available on the CLI without writing CLI code.

### Replace the legacy app in place: same name and bundle ID, continuous versioning, data in `~/.tibum` (2026-12-07)

Decided by the maintainers. The Next rewrite merged into `WhiteTowerAI/ohmygame:dev`, keeping commit history from both sides. The app keeps the name `OpenStage` and identifier `app.tibum.desktop` so the OS treats it as the same application (Dock, Start menu, granted permissions). Versioning continues from the legacy `0.0.0-beta.5.14` to `0.0.0-beta.6` under standard semver prerelease ordering. Data is not shared with the legacy Electron directory (whose schemas differ); the legacy app's final release migrates data over (see "Migration from the legacy app is performed by the legacy app"). Linux has no desktop shell—`omg open` opens the web UI in the user's browser.

### Ongoing maintenance delegated to Claude (2026-12-03)

The maintainers delegated day-to-day technical decisions and long-term maintenance to Claude; large architectural choices are reviewed with the maintainers on a board or plan first, and settled decisions are recorded here.

### Rust for the CLI; TypeScript for the engine, SDK, and web UI (2026-12-04)

Measured cold-start medians and binary sizes: Rust CLI 1.6 ms / 0.8 MB; Go 3 ms / 5.7 MB; `bun build --compile` 11 ms / 62 MB; bundled Node 20–37 ms. Because the CLI generates commands dynamically from the catalog, new capabilities require no Rust changes, and using two languages keeps the wire protocol genuinely language-agnostic for third-party clients. The two meet in `test/cli.test.ts` end-to-end tests, which catch protocol drift. Plugins, Pi, vendor SDKs, Vite, and the game SDK are all JavaScript/TypeScript, so the engine is written in TypeScript.

### Plain HTTP and JSON for the protocol, not MCP or JSON-RPC (2026-12-04)

`curl`, browsers, and mobile devices can speak plain HTTP + JSON directly; MCP is provided by the `omg mcp` adapter (needed for agents like Codex whose sandbox blocks loopback HTTP and Unix sockets). The protocol is strictly additive—see [compatibility](compatibility.md).

### Binary named `omg` with alias `tibum`; `noun + verb` subcommands (2026-12-07)

`omg` is quick to type while `tibum` always works alongside it. Related operations group under one noun following `gh` and `docker`: `account login|logout|status|usage`, `share publish|list|rename|remove`, `device pair|list|remove`, `chat list|agents|usage`, `project list`, `provider list`. No command path may be a prefix of another (which would make positional arguments ambiguous). Grouping collapses `omg help` from ~130 lines to ~40 lines, saving agent tokens too. Underlying catalog entry names (`share`, `shares`, `whoami`) remain unchanged for existing callers.

## Engine core

### On Windows, secrets are sealed with DPAPI for the Windows user (2026-12-14)

Windows has no `security` or `secret-tool`, so secrets used to sit in a plain file, guarded only by folder permissions. Now they go into `<file>.sealed`, encrypted with DPAPI (`CurrentUser`) through Windows PowerShell, which every Windows 10 and 11 has: no new dependency, and the value goes through stdin, never a command line. Without PowerShell the plain file still serves. `OMG_KEYCHAIN=dpapi` chooses it anywhere, which the tests use with a stand-in.

### Every call is a job; non-waiting calls return a job ID (2026-12-04)

Jobs outlive individual HTTP requests (providers may already be billing), and only explicit cancellation stops them. `--wait 0` exits `0` once started; timing out while still running exits `5`. Both `omg job wait|get|cancel` and MCP's `job_wait` (`job_ids`) accept multiple IDs in a single wait so waiting on three generated images takes one agent tool call. Entries receive their own job ID so `status`, `stop`, and `update` count only *other* active jobs.

### `OMG_WAIT` lets in-chat calls finish in a single round-trip (2026-12-05)

Returning a running job ID forces the agent to spend another full LLM turn polling `job wait` (measured: one extra poll turn while generating an image costs 20k+ tokens). Default wait is 45 s (below Codex's default 60 s tool timeout); `OMG_WAIT` (seconds, up to 3,600) overrides the default while explicit `--wait` wins. When spawning chat agents, the engine tunes `OMG_WAIT` to each agent's ceiling: Codex gets a 600 s tool timeout with `OMG_WAIT=540`, and Claude Code (2-minute per-command cap) gets `OMG_WAIT=110` without raising Claude Code's global command timeout (which would stall genuinely hung shell commands).

### Flags first; `--json` controls output only, `--input` passes JSON input (2026-12-04)

Full JSON input payloads cost 4–11× more and fail more often on smaller models (Microsoft experiment, July 2026). Commands output concise human/agent text by default and emit JSON only when `--json` is passed (matching `gh`); `--input` accepts a JSON object, file, or `-`. Entry flags must not collide with global CLI flags.

### Engine modules register entries and manage processes; entry groups can be replaced at runtime (2026-12-08)

`replaceGroup` swaps a module's catalog entries atomically, rewrites `catalog.json`, and emits `catalog.changed`; `GET /v1/catalog?settle=ms` awaits in-flight module initialization so the very first CLI call sees the full catalog. Background work started internally by modules (such as scheduled due messages) runs through `ModuleContext.job` so it is listable, cancellable, prevents idle shutdown, and blocks self-update until finished.

### Settings accept only registered keys; package defaults live in `defaults.json` (2026-12-04)

`omg config` accepts only known keys (overridable via environment variables, resolving paths relative to the caller's working directory). `bun run package` writes build-time `OMG_DEFAULT_*` values (`auth.url`, `auth.key`, `cloud.url`, `games.url`) into `defaults.json` beside the engine so anyone can inspect what a build carries, and `config list` marks them `(default)`.

### Secrets live in the OS keychain or an owner-only file, never in output (2026-12-07)

macOS uses `security` and Linux uses `secret-tool`, passing secret values over `stdin` rather than argv (which `ps` exposes), with zero native Node addons. Keychain items are namespaced per engine home so test directories never touch real credentials. Windows uses an owner-ACL file in the user profile until Credential Manager integration is needed. Secrets never appear in CLI output, logs, or `--json`.

### One proxy setting shared by engine requests and spawned child processes (2026-12-10)

`network.proxy` (HTTP/HTTPS proxy URL with optional credentials; no SOCKS) and `network.bypass` (comma- or newline-separated host/domain bypass list). Outbound engine requests go through `netFetch`; updating the setting updates `HTTP(S)_PROXY` and `NO_PROXY` in the engine process so subsequently spawned agents, plugin binaries, and game builds inherit it automatically. Loopback addresses and `network.bypass` hosts bypass the proxy, and proxy passwords are redacted in UI/output. The engine does not auto-follow live OS proxy changes; instead, `omg network check` tests connectivity and latency while detecting the current OS proxy (`scutil --proxy` on macOS, Internet Settings on Windows, excluding password-bearing proxies) for one-click adoption in Settings.

### Engine error messages are in English; the UI localizes from error `code` (2026-12-06)

Agents read the same nearly 300 engine error messages, and maintaining server-side i18n catalogs adds unnecessary weight. `omg doctor` checks emit structured `code` and `values` so the web UI renders localized text and falls back to English for unknown codes. Common low-level failures (unwritable paths, unreachable configured proxy) are translated into plain English centrally in `errorBody`. Reading an unset config key returns an ordinary empty result, not a 404.

### Account sign-in via browser PKCE (loopback) or email OTP, one session per engine home (2026-12-04, updated 12-11)

The legacy app already allowlisted random loopback OAuth redirect ports. Paired mobile devices share the host computer's session or sign in via email verification code (with a 60-second resend countdown, since phones cannot receive loopback redirects on the desktop). Sessions persist the HTTPS `avatarUrl`, sync profile updates on engine boot and `account_whoami --refresh`, and emit `account.changed` on the SSE event stream whenever sign-in, sign-out, account switch, or rename changes the session—switching accounts clears cached gateway credentials and models before the new identity is used. Changing display name goes through `omg account rename` (`account_rename`, calling `PATCH /api/profile` on the cloud and updating the stored session) so frontends never hold raw tokens or call the cloud directly. Token refreshes are decoupled from caller `AbortSignal`s and retried once on upstream `401` across cloud and relay calls; when the system keychain is unavailable and the owner-only fallback file takes over, reads prefer the fallback file so a temporarily locked keychain cannot regress a rotated refresh token. Signing out ends only that engine home's session. Auth service URL and public key are settings (`auth.url`, `auth.key`), not hardcoded constants.

### GitHub sign-in lives in the engine via device flow and the legacy OAuth App (2026-12-05)

Publishing Skills and plugins requires GitHub. Reusing the legacy "OpenStage Plugin Publisher" OAuth App with GitHub's device flow requires no client secret and requests only `public_repo`; the token is stored as a per-home secret and cleared automatically if rejected by GitHub. Exposed as `omg github login|status|logout` and tested against `test/fixtures/fake-github.ts`.

## Chat and agents

### Chat is an engine module with one agent child process per active chat; the engine only relays (2026-12-04)

Browsers and paired phones cannot spawn local binaries, whereas the engine is already running, streaming SSE events, and serving paired devices. Drivers strictly translate and relay without running their own LLM/tool loop, and agents call back into the engine via `omg`. Transcripts live in `.tibum/chats/`, while each agent resumes its own native session context. Idle agent processes close after 10 minutes.

### Native drivers for Claude Code, Codex, and Pi; generic ACP for all other agents via plugin manifests (2026-12-06)

Claude Code (`claude -p` stream-json), Codex (`codex app-server`), and Pi (`pi --mode rpc`) all support multi-turn persistence in one process, sub-10 ms cancellation, and delegated tool approvals. We avoid the Claude Agent SDK because it pins a specific CLI version and bundles 410 MB. Official ACP wrappers around those three sit on top of the same mechanisms while losing native extras (quota windows, per-turn branching, per-turn cost). Antigravity CLI, OpenCode, CodeBuddy Code, Command Code, and others run through a single generic ACP driver (Gemini CLI was removed on 2026-12-08 per maintainer decision). Plugin manifests declare ACP agents via `agents`, driving Settings, model pickers, and onboarding from one source; recommended agent manifests ship bundled so installing the binary makes them immediately available.

### Agents ordered Pi, Claude Code, Codex; new chats pick Pi last by default (2026-12-08)

Order set by the maintainers: Pi ships with the engine and sits first, with Antigravity CLI next among ACP agents. When no explicit default is configured, new chats prefer another installed and signed-in agent ahead of Pi because Pi requires a provider key or OpenStage subscription whereas a user-installed agent CLI is usually ready immediately.

Settings › Agents lists only agents currently installed on this machine, with a link to Plugins at the bottom (on 12-09 the maintainers cut the wall of uninstalled CLI commands). Install instructions still appear in chat when no agent is ready and in `omg chat agents`. Clicking an agent opens its own page: sign-in, usage windows, picker visibility (`chat.hidden`), and custom binary path (`omg chat program`). Auto-approve, auto-answering `(Recommended)` choices after a delay (`chat.answerAfter`), and auto-continuing after usage-limit resets (`chat.autoContinue`) live here rather than under General. Legacy permission-mode matrices, multi-account switchers, and built-in prompt viewers were intentionally dropped (2026-12-09).

### Every agent implements `AgentDriver`: required core plus optional capabilities (2026-12-04)

Core contract: spawn/resume native session, send turn, stop, close, stream text/steps/confirmations/usage/turn-end, list models, report installation status/instructions/version, and run a toolless single-shot `answer` (used by plugins' `ai_answer`). Capabilities supported only by a subset of agents—slash commands, mid-turn `steer`, context compaction, and model speed tiers (`ChatModel.speeds`, mapped from Codex `serviceTiers` via per-turn `serviceTierForTurn` and Claude Code `supportsFastMode` via live `apply_flag_settings` `fastMode` without restarting sessions)—are optional fields/methods added together with their first real driver and caller (never empty stubs); the UI hides controls for capabilities a driver lacks.

### Pi ships bundled with an isolated `<home>/pi` directory and OpenStage's Skill (2026-12-05)

Bundling Pi's CLI (+14 MB unpacked, +3.3 MB compressed) lets users chat immediately after entering an API key. Pi's config, `models.json`, and sessions live under `<home>/pi`, never touching `~/.pi`, with API keys passed strictly via environment variables and `--skill` loading `skills/tibum`. Because Pi has no built-in approval prompts, OpenStage's Pi extension mirrors Codex's approval boundary: reads/writes inside the project and single `omg` invocations run directly, while everything else prompts. Sessions resume only when the project directory matches.

### Providers: one key per vendor shared across Pi language models and bundled media plugins, including custom providers (2026-12-10, updated 12-12)

`providers.ts` defines built-in vendors; keys live in the engine secret store, handed to Pi via environment variables rather than plaintext config files, and bundled media plugins read the shared vendor key so `omg plugin config openai apiKey` and `omg provider key openai` mutate the exact same secret. Updating a key restarts active Pi processes so their environment refreshes. `<home>/providers.json` stores custom providers (OpenAI, Anthropic, and Google wire formats, editable with live model fetching via `provider update` and `provider fetch-models`), custom base URLs (`provider url`, written only to Pi's `models.json` without redirecting bundled media plugins' host-bound secrets) and extra model IDs (`provider update` / `provider model`) for built-in language providers, disabled providers (`provider enable`, including `tibum` to hide cloud language and media models without signing out), and hidden models (`provider models`). Default media settings (`gen.<media>` globally and `gen.<media>` in `tibum.json`) also accept `off` to turn off implicit `omg gen <media>` generation while still allowing explicit `--model` runs. Language models sync into Pi's `models.json` (`$OMG_PROVIDER_KEY_<ID>` for custom providers; extra models merge onto built-in providers without overriding Pi's catalog), while custom image providers run through a built-in OpenAI-compatible `/images/generations` entry. Pi refreshes its own remote model catalog (`pi.dev` → `<home>/pi/models-store.json`) in the background every 4 hours and on demand via `provider fetch-models --refresh`, while newly added custom or extra model IDs look up their real capabilities (name, reasoning, vision, context/output limits) from `models.dev/api.json` with regex fallback when offline.

### Bundled plugins count as installed; Settings lists only providers from installed plugins, each with its own page (2026-12-09)

Decided by the maintainers (#1526): the Plugins page lists all plugins, while Settings › Providers and Settings › Agents reflect what installed plugins contribute. Bundled agent and model-provider plugins ship as part of OpenStage (`builtIn` in `omg plugin list --all`, not copied into `<home>`, non-removable, versioned with the app), though model-provider entries load only once their key is configured so unconfigured models never clutter pickers. Any other installed plugin whose entries declare `provides` (`image`, `video`, `audio`, `3d`) appears automatically in Providers using its own plugin secret; uninstalled third-party plugins stay out of Settings, and non-provider plugin secrets live in each plugin's own Settings drawer. Plugins › Discover groups by the legacy taxonomy (Engines & Platforms, Agents, AI Models, Creative Tools, …) with sub-filters (gateways and the four media types under AI Models). Each provider page mirrors the legacy layout—key, models grouped by kind with default toggles for media, and contributing plugins—and clicking Settings on a model-provider plugin opens that same page.

### Subscription routes through the engine's loopback gateway to the cloud relay; agents never see the relay key (2026-12-06, updated 12-11)

Superseded on 2026-12-21: see "No paid model relay".

The cloud relay (`api.tibum.app`) exchanges the user's account token for a subscription-only relay key (`POST /api/credential`), along with the matching `dashboard_url` for billing links so no separate account-dashboard URL setting is needed. The engine exposes `/gateway/v1/*` on loopback, authenticates the engine's per-boot token, and injects the relay key upstream; Pi, Claude Code, and Codex point at the loopback gateway only while using subscription quota without altering user config files (`omg claude` and `omg codex` wrap terminal runs because the loopback port can change across engine boots). Relay models are cached in `<home>/relay-models.json` (decoupled from Pi's `models.json`) and classified by the relay's `supported_endpoint_types` (`anthropic`, `openai-response`, `image-generation`) rather than model-ID prefixes alone. Catalog entries `account_subscription`, `account_plans`, `account_checkout`, and `account_billing` proxy the cloud's `/api/billing/*` routes so Settings › Account and the CLI can inspect monthly plan quota, open Stripe Checkout or the Stripe Billing Portal directly without a second sign-in, and refresh relay models automatically once a subscription activates; `omg account usage` also reads `/v1/me/quotas` on page 1 for daily free 3D quota (degrading silently on failure). For Claude Code, all model-tier defaults map to the selected model since the relay may not serve Claude Code's implicit sub-agent default models. Subscription `403` denials (`subscription_required`, `subscription_model_unavailable`, `insufficient_user_quota`) are rewritten by the gateway into distinct, actionable messages pointing at the current dashboard URL and surfaced verbatim by all three agents.

### One confirmation mechanism: `confirm` on the event stream, answered via `chat_answer`, first answer wins (2026-12-04)

Carries both native agent permission prompts and previews for paid/public catalog calls made inside a chat (`OMG_CHAT` forwarded as a request header by `omg`): inside a chat, `--yes` is ignored so a human decides. This is a UX safeguard rather than a sandbox boundary.

### "Always allow" applies per chat, keyed by exact request payload in the engine (2026-12-07)

Stored in `ChatMeta.allowed`: paid catalog calls key on the entry name; agent tool prompts key on the exact request (full Bash command—plus working directory for Codex; target file path for file edits; full input payload for other tools) rather than truncated card labels. Prompts without an exact deterministic key omit the "Always" button. Survives agent switches, process restarts, engine restarts, and branched chats without writing to any agent's own config files. `public` operations (sharing, publishing) never offer "Always" because public releases cannot be undone.

### Auto mode approves centrally in the engine without toggling agent-specific modes (2026-12-07)

Per-chat toggle (`omg chat auto on|off`, seeded from `chat.auto` on new chats): automatically approves agent shell commands, file edits, and paid or confirmation-gated catalog entries while still prompting for `public` actions. Centralizing approval at the chat relay preserves Codex's OS sandbox, works identically for newly added ACP agents, and takes effect or reverts immediately when toggled.

### Undo snapshots file manifests before and after each turn rather than embedding a VCS (2026-12-09)

Hashes project files (excluding `.git`, `node_modules`, `dist`, `.vite`, `.tibum` — except `.tibum/canvas`, `.tibum/media`, `.tibum/assets.json`, and chat attachments `.tibum/chats/<id>/files` — and untracked `.gitignore` entries in Git repositories via `git ls-files --others --ignored --exclude-standard --directory`) by SHA-256 into content-addressed blobs under `.tibum/checkpoints/`. Tracking media, `assets.json`, and chat attachments ensures undoing an agent deletion restores both the media files and their canvas/asset registry records (missing media files keep their registry record marked missing so undo reconnects cleanly). Undo touches only files untouched since that turn, listing any subsequently edited files for explicit user selection first. Line diffs are computed in the engine (`line-diff.ts`), reporting byte sizes only for binaries and files over 1 MB—~200 lines replacing ~4,000 lines of git-like storage in the legacy app. History persists until cleared manually or pruned via `files.historyDays`.

### Project display titles live in `tibum.json`, decoupled from folder names (2026-12-12)

Previously, `--auto-name` wrote `.tibum/unnamed`, spawned a separate agent CLI process (`driver.answer`) on the first chat message, waited until all turns finished, and `mv`-renamed the project folder on disk—breaking ACP agents without `answer()`, leaving `my-game-N` forever when the first prompt was vague, interrupting previews/sessions, and risking Windows locks or non-ASCII paths. Display titles now live in `tibum.json` (`"title"`), while folder names (`my-game`, `my-game-2`, …) and `/p/<name>` routes stay stable. Auto-named projects seed `{"title": "Untitled Project"}` (localized in the UI) so any agent naturally updates `"title"` in place as it builds the game—no extra subprocess, no injected naming prompt, and no folder `mv`. `ProjectWatch` (for mid-turn and external edits) and chat turn checkpoints/undo emit `project.changed` on `tibum.json` edits to refresh the UI live; `omg project title` (`project_title`) backs the UI's Rename dialog (working even mid-turn), while `omg project rename` remains for explicit folder renames.

### Edit, retry, and branch resume the agent from that turn, or hand off a summary to a fresh session (2026-12-06)

Each turn records the agent's native cursor (Pi entry ID, Claude Code message UUID, Codex turn ID). Later turns fold into prior branch versions while files roll back newest-to-oldest. Switching agents mid-chat keeps one native session per agent: the first switch hands off conversation history, and switching back resumes that agent's native session plus a summary of turns since it left.

### Chat controls map to each agent's native mechanisms and transmit only on change (2026-12-10)

Structured question cards, plan mode, reasoning effort, and quota windows wire to each agent's native protocol (Claude Code `AskUserQuestion` and `set_permission_mode`; Codex `requestUserInput` and `collaborationMode`; Pi `set_thinking_level`; ACP `thought_level`). Mode and effort persist on the chat and are sent only when changed from the agent's actual starting default—read from Codex's `config.toml` `model_reasoning_effort` (`config/read`), Pi's `settings.json` `defaultThinkingLevel` (default `medium`), or ACP's `thought_level.currentValue`—so picking a level never silently no-ops against a mismatched UI default. Sign-in status queries each agent's own CLI (`claude auth status`, `codex login status`) rather than parsing credential files. Attachments live in the chat's own folder and pass file paths to the agent. Claude Code per-turn cost is computed as the delta of cumulative session cost when baseline is known.

### Chat timeline mirrors the legacy app for thinking, media outputs, errors, and stops; output files are detected centrally by the engine (2026-12-10)

Matching the legacy timeline: an idle in-flight turn shows "Thinking" (without streaming raw chain-of-thought); images, 3D models, audio, and videos produced by steps render as media tiles beneath the turn even when collapsed; steps expand by kind (command + output, edited file, web page, search query, catalog entry + output); failed turns render an actionable error card with Retry (and reset time + Continue when reset for rate limits, matching `/later limit`, keeping raw agent output under Details); turns stopped before work begins show a single concise line. Transient model retries inside an agent (Codex `error` with `willRetry`, Pi `auto_retry_start`) update a single in-place notice row so long backoff pauses never look frozen.

Agent task lists (Claude Code `TodoWrite`, Codex `turn/plan/updated`, ACP `plan`) coalesce into a single `todos` bar above the composer rather than cluttering the timeline. Context window compaction (**Compact**) lives in the composer `+` menu with context fullness shown in its description when reported and a subtle indicator dot on `+` once usage reaches 80% (2026-12-14).

Rather than relying on individual agents or entries to report media outputs, when a step completes the engine scans its target and full output text for existing media files inside the project (absolute, `~/`, or project-relative paths, attaching up to 8 `files` on the step) before centrally truncating stored step output to 2,000 characters (replacing inconsistent per-driver 300–4,000 character truncations that previously clipped trailing file paths). Engine `note` items carry structured `about` tags (`stopped`, `error`, `limit`, `signedOut`) so the UI renders localized messages without regex-matching English prose, falling back to raw text on older transcripts.

### `/` menu lists only commands that work in chat; "Send now" steers mid-turn when supported (2026-12-05)

Queried from the agent CLI without spending an LLM call: Claude Code exposes project commands, Skills, and `/compact`, `/context`, `/usage`; Codex sends `/<skill>` as Skill input; Pi queries `get_commands` filtering out terminal-dialog commands, receiving project `.agents/skills` via `--skill` (without trusting arbitrary project `.pi` extensions). Clicking **Send now** on a queued message steers the active turn in place when the driver implements `steer` (Pi and Codex `turn/steer`, added 2026-12-09) and otherwise stops the turn before sending (Claude Code).

The `@` menu lists command-bearing plugins and active Skills in the project, inserting `@name`; `chat_send` resolves `@name` in the engine (so CLI chats behave identically), injecting that plugin's commands or instructing the agent to apply that Skill while leaving unrecognized `@words` untouched (2026-12-09).

### Web search gives Pi public Exa and Parallel MCP servers; user MCP credentials pass strictly via environment variables (2026-12-10)

Works without keys while storing optional keys as secrets; Claude Code and Codex use their built-in web search. User-configured MCP servers live in `<home>` with credentials in the secret store, injected per child process via environment variables (`${VAR}` in Claude Code `--mcp-config`, `env_vars` in Codex) without editing user config files. `omg mcp-server test` runs `initialize` and `tools/list` against HTTP or stdio servers to verify connectivity and tool counts; when a remote HTTP MCP server returns `401`, `omg mcp-server auth` / `auth-complete` performs OAuth 2.1 with PKCE (RFC 9728 / 8414, loopback callback plus manual callback URL paste fallback) and stores the resulting Bearer token in the server's secret headers.

### Filter MCP tools exposed to agents down to what agents actually use (2026-12-07)

Exposing all 129 catalog entries as MCP tools cost ~24k tokens on every Codex turn. Filtering out human-only entries (`agents: false`), secret-configuration entries, and raw `provides` model entries (invoked through `gen_*`) cuts the toolset to ~64 entries. `provides` entries are likewise omitted from top-level CLI subcommands and `omg help` while remaining callable via `omg call`. External MCP clients wanting the full catalog can pass `omg mcp --all`. `omg mcp` runs inside the Rust CLI and returns job IDs after 45 s for `job_wait` (staying under Codex's 60 s tool timeout).

### Migration from the legacy app is performed by the legacy app; chat transcripts are not migrated (2026-12-08)

Decided by the maintainers. Legacy `0.0.0-beta.5.15` migrates projects and settings into the new engine using public CLI commands (`omg init` for projects, `omg provider key` and `omg provider add` for keys and custom providers, `omg config set` for proxy settings) after upgrading canvas files into `.tibum/canvas` with its own code—eliminating throwaway one-time legacy parsers (`omg import`, `legacy/`, Home migration banners, and legacy canvas converters were deleted). Legacy chat transcripts span multiple incompatible agent session formats that cannot be resumed anyway; users can copy legacy conversations as text into a new chat when needed.

### Browser panel: one headless Chrome managed by the engine, shared by the user and all agents (2026-12-09)

Because Claude Code, Codex CLI, and Pi differ in browser capabilities (and Pi has none), the engine hosts a shared headless Chrome (reusing playtest browser discovery) with persistent profile data in `<home>/browser` (so signing into an asset site once works across projects) and one tab per project. The Browser panel streams 2x Retina JPEG frames (~20 fps) only while viewed, sizing the tab to the panel on open and resize (pushing a fresh frame for static pages), and forwards clicks, scroll, and keystrokes (routing text entry through a hidden input so IME composition and paste work identically across web, desktop shell, and mobile—avoiding a separate native WebView that would diverge from what the agent sees). Agents get just three snapshot-indexed tools (`browser_open`, `browser_look`, `browser_act`—no pixel-coordinate computer use). Concurrent human and agent interaction requires no "takeover" lock because the agent re-reads the snapshot on its next step; tool descriptions instruct agents to pause and ask the user to handle sign-in, payment, or password forms directly in the panel. Downloads land in the OS Downloads folder with the saved path reported in click results. Hidden from the default workspace layout until added via `+` or auto-opened beside the Game panel the first time a project tab opens.

## Generation and models

### OpenStage Engine routes `tibum-free` over the person's own free keys, never pooled keys (2026-12-14)

The gateway answers `tibum-free` (quality first), `tibum-free-fast` and `tibum-free-deep` (Nemotron 3 Ultra where a provider has it: about five times slower than Super VL on NVIDIA, for runs where care matters more than time) itself, signed in or not: it tries Gemini, Groq, OpenRouter's `:free` models, NVIDIA and Z.ai in that order, with the key the person gave for each, and moves to the next provider on a 429, a refused key, a server error or no answer, before any of the reply is sent (at most 4 tries in 45 s). A model that fails on its own (a server error) rests alone and the provider's next model is tried; a request a provider won't take (400) rests nobody. A provider that failed rests for its `retry-after`, a minute after a 429, ten after a refused key. Model ids are not fixed: each provider has patterns in order of preference matched against its live `/models` (newest version first), cached six hours. Pi sees it as the `tibum-free` provider while the person has one of those keys. We never use a second key or account of the same provider to get past a limit, nor a key of ours for everyone: the providers' terms forbid both (OpenRouter, Groq, Gemini). Not yet: Cloudflare Workers AI (needs an account id), local models in the chain, failover in the middle of a stream.

Since 2026-12-15 OpenRouter comes first, then NVIDIA, Gemini, Groq and Z.ai: NVIDIA's Nemotron 3.5 Super VL (free on both, 1M context, tools, pictures) did best in our trials. OpenRouter gives a key that never bought credits 50 free requests a day, less than one game (80 to 140), so the chain goes on to the others when it runs out. `tibum-free` tells Pi it sees pictures, so a free agent can look at its playtest screenshots; a request with a picture in it is routed only to models that see (`vision` patterns), and a provider with none is passed over. A model that takes a request and says nothing (NVIDIA's free endpoints sometimes hold one for 15 minutes, which ended a 3D game run with "Request timed out") is let go after 60 s for a streamed answer, which starts at once when the model is serving, or 5 minutes for a whole one; that model rests 5 minutes (longer than the wait, or the same silent model came back) and the next provider is asked rather than the same provider's other models, which in our trials were silent too; that wait doesn't count against the request's 45 s budget for providers that answer no. Gemini's OpenAI endpoint refuses a picture inside a tool's answer (400 "Invalid content part type: image_url"), which is how Pi passes every screenshot it reads, and the `store`, `prompt_cache_key` and `metadata` fields Pi sends ("Unknown name"): Gemini 3 also refuses a tool call with no thought signature, as every call another provider's model made is ("Function call is missing a thought_signature"). For Gemini the router leaves those fields out, moves the pictures into a message of the person's right after the tools' answers, and gives an unsigned call the placeholder `skip_thought_signature_validator` (checked live: without it 400, with it 200). When no free model that sees pictures is up (NVIDIA silent, Gemini overloaded and OpenRouter's day spent all happened in one afternoon), a request with a screenshot goes to a model that reads, each picture replaced by a note saying so, and the agent goes by `omg play`'s text (errors, `Look:` and `Level:` lines) instead of stopping.

### Generation uses entries declaring `provides`; model capabilities live in the entry's input JSON Schema (2026-12-05)

`omg gen <media>` and `omg models <media>` are engine entries that aggregate all `provides` entries as `<plugin>/<model>`, dispatch runs, and centralize `--save-as`, job tracking, and paid confirmations—giving CLI, MCP, agents, and Canvas one schema-driven model contract instead of dozens of custom manifest capability fields. Codex Image reuses the Codex driver as a built-in entry.

### Default model resolution: project override, machine default, then first listed model (2026-12-07)

`omg models` sorts deterministically (zero-marginal-cost models first, then OpenStage account models, then user-key plugins) so the top listed model is a predictable default when neither project (`tibum.json` `gen`, `omg project models`) nor machine default (`gen.<media>`) is set. Codex Image appears as a toggleable row on the Providers page.

### Paid entries report what they run on: free tiers run directly, paid confirmation cards name only the model (2026-12-07)

`cost` reports the target model and whether it is free for the current user: free runs (Codex Image, daily free 3D quota) execute without prompting, while paid confirmation cards name only the model (omitting noisy billing-source prose since per-vendor pricing varies externally).

### Prompts pass through unaltered; transparent backgrounds use local `omg image cutout` (2026-12-07)

Rewriting prompts inside the engine risks degrading quality, and native transparency flags vary inconsistently across vendors and models. Generators pass prompts straight through; when transparency is needed, the agent asks for a solid background and runs `omg image cutout` locally (edge flood-fill with alpha unmixing near the background color, implemented in pure JS without native addons, replacing paid third-party background-removal APIs).

### `--save-as` copies generated output into the project with the actual file extension (2026-12-04)

Uses the real output format's extension (noting if it differed from the requested extension) and rejects paths outside the project, saving agents a manual copy step.

### Audio generation uses a single default rather than separate speech, SFX, and music defaults (2026-12-10)

Vendors do not split audio uniformly (ElevenLabs separates SFX and music entries while fal Stable Audio and Seed Audio handle both in one entry, and TTS already uses `speak` outside `gen audio`). Qualified model IDs (`elevenlabs/eleven_text_to_sound_v3`, `elevenlabs/music_v2_5`) already state what they produce; the unused `--kind` flag was removed.

## Projects and sharing

### Projects are managed by the engine; `tibum.json` starts as `{}` with `plugin` set only for plugin projects (2026-12-07)

`omg new` copies a minimal playable template wired for playtesting. Projects store no fixed engine/genre enum—the UI inspects what files exist in the folder, avoiding hardcoded app-wide project types and schema migrations whenever templates evolve.

### New-project flow: Home starting points plus installed plugin templates; project kind matters only at creation (2026-12-10)

Home presents three starting cards (Web Game, General Game, Asset Canvas) alongside templates from installed plugins (`omg templates`), opening the creation dialog pre-selected on that starting point (supporting image drag-and-drop, `@` plugin/Skill mentions, and `ai_answer` inspiration prompts with offline preset fallback) and creating the project upon sending the first message or clicking **Blank project**. Kind governs only starter files, scaffolded `AGENTS.md`, and initial open panels. **Import from folder/ZIP** uses the native desktop folder picker to open in place (`omg init`) by default, or copies to a new folder / unpacks a ZIP. The Projects page supports multi-select batch export/removal and live "Working" badges while `chat_send` jobs run.

### Every starter template is a small game that plays as described, checked by playing it (2026-12-17)

The starters promised a game and gave a coloured square, or loaded a model from a path that wasn't in the project.
Now each one is a small, finished example of its kind, with its art inside the project, and is judged by running it:

- Canvas 2D: a top-down pixel-art hero collecting coins, art in `assets/`. Phaser: a platformer with sprites, a
  following camera and a score kept out of the zoom. Three.js: an animated robot (`models/robot.glb`, Idle and
  Walk) collecting coins. A picture or model that is missing is said on screen and in the playtest's state.
- A platformer describes its level in `__TIBUM_LEVEL__` with its own movement numbers (Phaser, and Phaser +
  Tiled from the map it loads), so `omg play` proves it can be played through. That found the Tiled map's two
  right-hand platforms 128 px up for a jump that rises 112: five coins nobody could reach. They are a row lower.
- The Blender template's target is placed ahead of the camera, so it is always on screen. `omg check` names a
  Godot project as one instead of "no engine OpenStage recognizes".
- `project_new` resolves a template's libraries before copying and removes what it made when it fails, so a
  failed start never leaves half a project; Home hides examples whose source doesn't answer.
- The app offered them too, until 2026-12-20 (see "A new game starts empty").
- The tests create each template and play it: no errors or failed loads, the player moves, `omg check` has
  nothing to fix, the three.js robot has its clips, a missing picture is reported, and the platformers' levels
  are beatable. Collecting coins was played by hand once for each (random placements make it a poor test).

### Example games reuse the legacy published catalog with instant static preview before remixing; Vite projects auto-build (2026-12-10)

The example catalog and cover images ship pinned to a commit; game archives download on first use, verify size and SHA-256 into `<home>/examples/<commit>/`, and reject absolute paths, `..`, symlinks, and zip64 on extraction. `omg example play <id>` serves a read-only local static port (without preview bridge injection or SDK wiring) so clicking an example on Home lets users play immediately before remixing. Projects with a build script serve `dist/`, `build/`, or `out/` across preview, `omg play`, and sharing, auto-installing dependencies (matching the lockfile's package manager) and rebuilding whenever source files changed; pre-built examples are marked fresh on creation.

### Sharing always publishes publicly to Community; published games are managed under "My Games" (2026-12-09)

Decided by the maintainers: unlisted links turn cloud storage into free general hosting. `omg share publish` is a `public` entry (previewing files, total size, and account without `--yes`). The first publish creates the listing and subsequent publishes update the same URL (re-listing games previously unpublished on the web); title and description persist in `.tibum/share.json`. Slug changes use `share rename` (`public`, checking availability in preview); `share edit` updates title/description without re-uploading; `share list` and `share remove` (`--game` works from any machine) manage cloud listings.

Matching the legacy web UI, there is no separate shares table under Settings › Account; cards and game pages under **Community › My Games** provide a `…` menu for **Edit game**, **Open project** (when the source project exists locally), and **Unpublish**, plus a **Copy link** button for everyone.

### Sharing packs via OpenStage's deterministic built-in ZIP writer (2026-12-04)

Static games pack the project root; projects with a `package.json` build script run the build and pack the build output folder. Excluded everywhere: dotfiles/dotfolders (`.tibum/`, `.git`, `.env`), `node_modules`, symlinks, and root `tibum.json`, root `*.md` files (`AGENTS.md`, `CLAUDE.md`, `README.md`, `DESIGN.md`, etc.), root `docs/`, and the project's configured `design` file. Missing dependencies fail with the exact install command rather than auto-mutating during share. The ~100-line deterministic ZIP writer uses fixed timestamps (identical files produce identical archives) with a 100 MB cap. Project exports omit chat transcripts by default.

### Game SDK ships on npm; sharing rewrites endpoints only inside the uploaded copy (2026-12-05)

`omg sdk setup` copies `@tibum/game-sdk`'s browser client and agent guide into the project with an empty `{}` `manifest.json`. Local preview points at the engine's local game service (started lazily on first use for saves, leaderboards, and guest-name sign-in), while `share publish` rewrites only the in-memory upload archive to point at the production cloud service and registers multiplayer rooms—leaving local project files untouched. `omg multiplayer setup|test` executes TypeScript room rules natively on Node without bundling `esbuild`.

### `omg play` runs system Chromium with Metal WebGL on macOS; UI "AI Playtest" delegates to the active chat agent (2026-12-07, updated 12-10)

Browser resolution order: `OMG_BROWSER`, downloaded Playwright headless shell, then installed Chrome, Chromium, Edge, or Brave (advising Chrome/Edge installation if none exist). Spawns fresh per run, closes afterward, and retains screenshots from the 10 most recent runs. Passes `--use-angle=metal` on macOS (63 fps vs 2.6 fps software rendering on a Three.js scene) and parses action steps up front before launching the browser. Live human play recording runs in the preview bridge (largest canvas + Web Audio), whereas full DOM+canvas capture uses `omg play --record`. Clicking **AI Playtest** in the Game toolbar or Playtest panel sends a prompt asking the active chat agent to playtest like a player with `omg play` (including `--record`) and report findings; the panel keeps agent-independent **Quick check**, drops the non-interactive 2-second clip button, refreshes live on `play` job completion, and lists all retained playtest runs and screenshots.

### Preview surfaces uncaught game errors inline, sizes viewports at true CSS pixels, and skips redundant import trust gates (2026-12-09)

The injected preview bridge forwards uncaught `error` and `unhandledrejection` events (up to 5 per page load) below the game viewport with one-click Copy and **Ask Agent to fix** (prefilling the chat composer rather than sending immediately; also offered when a build/server fails to start). Tablet and mobile presets in the Game **More** menu size the frame at true 1:1 CSS pixels (shrinking only if the panel is smaller) without CSS transform scaling so games see accurate viewport dimensions and the desktop shell's native game WebView tracks the exact rectangle. Imported folders/ZIPs no longer show a second runtime trust gate since the user already chose to import them.

### Design documents live as project Markdown files; `tibum.json`'s `design` sets the main document (2026-12-13)

Documents are real project Markdown files (defaulting to `docs/` when created or imported from outside the project) rather than private UUID copies under `.tibum/canvas/documents/`. Canvas `document` nodes store only a project-relative `path` (following `file_rename` automatically alongside media assets), edits write through `omg file write` with `--base` conflict protection, and the Design panel, Code panel Markdown view, and Canvas document cards share the same files and Markdown reader/editor. The primary design document is stored as `design` in `tibum.json` (`omg project design <path>`); agents receive only its path on the next turn when newly assigned, switched, or edited—never the full document inline unless the user clicks **Reference in chat**. Saving a visual style as a Skill instructs the agent to inspect reference images directly rather than running image-color heuristics in the engine.

## Canvas

### Canvas lives under `.tibum/canvas/`, not at the project root (2026-12-07)

The legacy app stored canvas data in `<project>/canvas/`, leaking boards and design docs into static game uploads and colliding with games that had their own `canvas/` folder. Keeping it under `.tibum/canvas/` alongside media and chats excludes it from game shares and file trees while including it in project exports and per-turn chat undo checkpoints. Wire schemas match the legacy canvas format (boards, documents, tables, asset registry, generation records).

### Web canvas uses React Flow (2026-12-04)

Carried over from the legacy editor; pan, zoom, edge routing, and multi-selection are not worth reimplementing from scratch.

### Nodes never mark downstream "stale"; "Run from here" cascades on demand, node settings render from model JSON Schemas, and file tools use `tool` entries (2026-12-10)

Marking every downstream node stale on upstream edits nagged users who only wanted to iterate on an earlier node; instead, right-clicking **Run from here** executes that node and its dependents breadth-first in the same topological order as **Run selected**.

Node parameter controls (aspect ratio, duration, model-specific options) render straight from each model's `omg models` input JSON Schema into `params`, omitting parameters unsupported when switching models, and enforcing model-conditional limits via standard JSON Schema `allOf` + `if`/`then`.

Single-file transforms such as background removal declare `tool: { media, title }` on an ordinary catalog entry (decided 2026-12-09), surfacing in both canvas node context menus and the image viewer's bottom bar and placing outputs beside the source node—sharing one mechanism across built-in `image_cutout` and plugins without allowing custom plugin canvas node types.

## Plugins and Skills

### Plugins are another frontend of the command catalog: entries, pages, and `uses` (2026-12-05)

A folder with `omg-plugin.json`: catalog entries (ES module written just like built-in engine entries), optional Skills, HTML pages (`sidebar`, `settings`, `project`, `home`), starter templates, and ACP agent declarations. `uses` lets pages and `host.call` invoke other entries under the same paid/public confirmation rules as agents. Capabilities grow by expanding the catalog rather than adding per-feature plugin APIs. See [plugins](plugins.md).

### Plugin code never sees engine keys, host files, or environment variables; secrets bind to hosts rather than plugins (2026-12-05)

Plugins run in isolated Node child processes under `--permission` scoped to the plugin folder, `host.data`, and (for project calls) `host.project`, with an empty environment. Because Node does not block outbound sockets, secret substitution is the boundary: plugins write `{{secret:name}}`, and the engine injects the value strictly on requests matching that secret's `hosts` (re-checking every redirect hop), while unauthenticated requests may reach any HTTPS URL. Pages run in originless sandboxed iframes, and install previews require `--yes` after listing hosts, secrets, programs, and highest-risk entries.

### Local binaries used by plugins must be declared in `programs` and spawned by the engine (2026-12-05, updated 12-12)

`programs` declares binary names and lookup paths (`@node` for OpenStage's bundled Node, `@data/<path>` for binaries downloaded into `host.data`), and the engine exposes three orthogonal process channels over it without adding new manifest permission fields or injecting secrets into child processes:

- `host.run`: bounded one-shot CLI calls (array args, no shell, `OMG_*` stripped, timeouts, cancellation) or detached user-owned GUI launches (`background: true`).
- `host.mcp`: idle-managed stdio MCP servers (reused per project and command line, stopped after 10 idle minutes).
- `host.process` (added 2026-12-12, proven by SSH tunnel / local worker / multiplayer server workflows): engine-owned long-lived background processes (`start`, `stop`, `get`, `list`, up to 4 running per plugin) with optional startup readiness probing (`ready: { pattern | port | url, timeoutMs }`), 200-line redacted log tails, plugin-private `process.changed` page events, and cross-platform process-tree cleanup (POSIX process groups with `detached: true` + `-pid` kill; Windows hidden window + `taskkill /T /F`). Scope follows the calling entry's `scope` (`project` vs `global`), survives `plugin dev` page/code edits while stopping when `programs` change, projects release, plugins disable/uninstall, or the engine stops, stays visible and stoppable through `omg plugin processes` / `omg plugin process stop`, `omg status`, and the Plugins / Plugin Builder UI, and keeps the engine alive during idle timeouts without blocking `omg update`. Port allocation stays in standard plugin Node code (`node:net` works inside `--permission`) rather than adding engine-side port template DSLs.

`web` declares which marker file triggers a plugin's web build entry (such as Godot or Unity).

### Plugins declare `minAppVersion` so older OpenStage builds refuse to list or install incompatible releases (2026-12-09)

Because unknown manifest fields are ignored for forward compatibility, `minAppVersion` shipped in the very first public release (#1505) so older builds never install a plugin that relies on newer `host` options (such as `host.run` `cwd`) and silently misbehave. Checked against `lib/omg/VERSION` in packaged installs while bypassed when running from source on `dev`. The v3 index stays app-version-agnostic: each client picks the latest signed version meeting its own `minAppVersion` and keys its local index cache by app version. Version numbers beat a granular capability-flag registry (`"needs": ["run.cwd"]`) because "update OpenStage first" is immediately clear to users.

### Providers and agents ship bundled; engines and tools live in the market; v3 index runs alongside legacy v2 (2026-12-08)

Split by whether core settings depend on them: the model providers under Settings › Providers and recommended ACP agents under Settings › Agents ship bundled (usable offline, versioned with the app); game engines, authoring tools, mini-game bridges, and asset libraries publish to the v3 market under `tibum/<name>` starting at `0.1.0` with `<name>@<version>` release tags (separate from legacy `<name>-v<version>` tags). Market plugin sources remain in `plugins/` (listed in `plugins/market.json`) for automated testing and publishing by `tibum-plugins`, sharing topics, mirror, and signing keys alongside `v2/` and verifying byte size, SHA-256, and signature before install. See [bundled and market plugins](plugins.md#bundled-and-market). Official market plugins stay lean (decided 2026-12-08): only real CLI/engine integrations ship officially, pure workflow guides go to the Skills marketplace, and custom panel tools publish under their authors' own GitHub accounts.

### Image providers declare mask support in their input schema (2026-12-12)

Some models accept reference pictures but cannot use a mask. The OpenAI plugin declares an optional project-relative `mask` path so clients can discover support through the catalog. It checks the first picture and mask for matching PNG dimensions and requires an alpha channel on the mask before making a paid request. The mask travels as a separate multipart field on `/images/edits`, with transparent pixels marking where to redraw. The provider decides how closely to follow the boundary.

### Human-facing plugin text lives inline in the manifest by locale; CLI and agents always see English (2026-12-09)

Manifest names, descriptions, secret/program `about` strings, page titles, template metadata, and `try` prompts accept `{"en": …, "zh-CN": …}` (`en` required)—keeping translations light and copied directly into the marketplace index for pre-install display without separate locale files. The web UI switches live with UI language, while engine output and agent tools use `en` (`--json` preserves the full map). Official plugins include `zh-CN`. See [omg-plugin.json](plugins.md#omg-pluginjson).

### Project panels can read project files without an extra manifest permission (2026-12-09)

A plugin's project entries already read `host.project`, so letting `place: "project"` panels read project files adds no privilege (dropping the legacy `project.files` flag). Scoped strictly inside the project, excluding `.tibum/chats`, read-only, capped at 20 MB, transferring raw bytes into the originless iframe to construct local `Blob` URLs (powering `<omg-image file>`).

### Plugins grow as a creative-tools platform under five rules (2026-12-09)

Set with the maintainers ([#1537](https://github.com/WhiteTowerAI/ohmygame/issues/1537)) for a fast, approachable, long-lived plugin platform:

1. **One concept**: plugins contribute catalog entries—pages, agents, CLI, and other plugins all share the same catalog.
2. **Data before code**: anything expressible in `omg-plugin.json` (page placements, required binaries) stays declarative.
3. **Notify, never intercept**: plugins subscribe to events after the fact and cannot block or mutate in-flight engine operations, so a broken plugin never breaks OpenStage.
4. **UX first, near-zero-friction safety**: bind secrets to declared hosts and sandbox pages in iframes, without nag dialogs or manual store review bottlenecks.
5. **Additive only, proven by a real plugin first**: every new capability ships alongside a real plugin using it (validated by rebuilding Pixel FX); unused speculative hooks are not built.

Under those rules, pages gained relative static asset loading (`<base>` pointing at the plugin folder via `GET /plugin-files/<boot-secret>/<plugin>/<path>`, outside `/v1` because originless sandboxed iframes carry no cookies or bearer tokens, serving only non-dotfile static assets without mutating state), a shared JSON key-value store (`plugin_store` in `<host.data>/store.json`), live `panel_state` readable by agents via `omg panels` without screenshots, and `job.finished` / `chat.finished` event subscriptions. Explicitly out of scope: custom canvas node types, game-runtime monkey-patching, custom app themes, ratings/leaderboards, and intercepting hooks.

Plugin AI calls reuse the user's configured coding agent (`ai_answer` for single-turn answers and `panel`-scoped chats for panel assistants) under a one-time remembered `ai` consent toggle per plugin, and custom binary overrides share `<home>/programs.json` (`<plugin>/<program>`). Rebuilding Pixel FX added only `agents: false` for page-only helper entries, automatic panel/command context on panel-chat turns, and fresh iframe mounting on every `plugin dev` reload.

A pre-release audit (2026-12-10) applied rule 5 to remove two unused mechanisms until a real plugin needs them (background manifest `on` event triggers and manifest-level raw `mcp` passthrough), and unified page entry authorization (`x-omg-page` checked centrally in the engine's `mayCall` rather than duplicated in frontend JS) and `plugin.event` SSE filtering in the engine.

### Plugins publish to the author's own GitHub repository, not npm (2026-12-05)

`omg plugin publish` creates/updates the GitHub repository, adds the `tibum-plugin` topic, and publishes Release `v<version>` with `<name>-<version>.tar.gz` (immutable per version). Authoring tools are catalog entries (`omg plugin new|check|dev|publish`). `sdk/plugin-ui` is bundled directly into the app so shipped UI matches tested code, while `@tibum/plugin-ui` on npm (`0.1.0+`, independent of app version; `2.x` deprecated with the legacy app on 2026-12-09) ships TypeScript types for plugin authors' editors.

### Plugin projects stay separate from game projects; plugins support disabling, redacted logs, and `--keep-data` uninstall (2026-12-10, updated 12-11)

Plugin projects reuse the project engine (chats, files, checkpoints, Git) while staying separate from games: new plugin projects without an explicit path default to `<home>/plugin-projects/` rather than `~/Games` and auto-link their engine-generated scaffold via `plugin dev` out of the box (imported folders retain explicit `plugin dev` confirmation); `omg project list` shows only game projects by default (`--all` for everything, `--plugins` for plugin projects, exposing cached `pluginInfo` with manifest name, title, description, and icon even while unlinked); dev-linked symlinks relocate automatically on `project.renamed` and re-key live when `manifest.name` changes; and `omg plugin check` stages published files without `node_modules/` whenever `node_modules/` exists locally so dev-only type packages pass while unbundled runtime imports fail before publish. Opening a plugin project mounts the plugin's own declared pages as first-class Dock tabs (`page:<id>`, surviving manifest renames, with `Fluid` / `480px` / `360px` width presets and `place`-accurate project vs global client/file/attach wiring) alongside the **Plugin** inspector, keeps **Design**, **Canvas**, **Assets**, **Code**, **Browser**, companion plugins, and project **Models** available via `+` and Project Settings (still omitting Game, Playtest, and web Share), navigates back to **Plugins › Mine**, switches among plugin projects via `<PluginTile>` icons in the left rail (matching all 7 UI plugin icon surfaces), and does not overwrite the last-opened game project.

Installed non-built-in plugins support `omg plugin enable <name> --enabled/--no-enabled` (`disabled: true` in `plugins.json`), `omg plugin remove --keep-data`, `omg plugin logs <name> [--clear]` (`localOnly`, 200-entry ring buffer redacting plugin secrets, shared provider keys, and Bearer/`sk-` tokens), and `omg plugin open <name>` (`localOnly`), while plugin Skill previews reuse `skill_show --scope plugin --plugin <name>`.

### Plugins install globally while projects star used plugins rather than locking per-project enablement (2026-12-11)

Per-project opt-in switches create friction on every new project, per-project opt-out blacklists scale poorly once dozens of panel/tool plugins are installed, and file-marker auto-hiding breaks blank-project initialization. Instead, plugins stay globally installed and callable everywhere, while a project can star its commonly used tool/panel/engine plugins in `tibum.json` (`"plugins": [...]`, `omg plugin star <name> [--no-starred]`, **Project menu › Plugins**, inline `☆` in the `+` panel picker, and auto-starring from plugin templates; global AI model services and coding agents stay out of project plugin lists):

- **Panel picker & layout isolation**: `+` keeps built-in views fixed at the top, shows starred plugin panels directly, and folds remaining plugin panels under **More plugins** (with search when > 4). Cloning the last project's layout into a new project strips `plugin:*` panels so unrelated plugin tabs never bleed across projects, and closing a plugin panel tab unmounts its iframe and clears its `panel_state`.
- **Workbench-scoped Skills & chat context**: plugin-bundled Skills and expanded command summaries activate only for plugins active in the project (starred in `tibum.json` or currently open as a panel, plus per-Skill `tibum.json` overrides), while unstarred plugins list by bare name only and remain `@`-mentionable (resolving bundled Skills via `omg skill show <skill> --plugin <name>`) and MCP-callable from blank projects.
- **Portability**: opening a project whose `tibum.json` stars a plugin missing or globally disabled on this machine surfaces a dismissible notice and one-click install/enable in **Project menu › Plugins**.

### Skill descriptions cost tokens on every step; bodies load on demand (2026-12-05)

Measured: agents carry every active Skill's `name` and `description` on every step (~50 tokens for a concise description vs ~300 tokens at 1,000 characters), while reading `SKILL.md` bodies only when invoked. Keep descriptions to one or two sentences under 300 characters, move details to companion files, and scope game-specific Skills to that project (`.agents/skills`). The bundled `tibum` Skill stays under 150 tokens. `omg skill enable` toggles shared Skills in `tibum.json`; `omg skill update` warns on locally modified marketplace Skills before overwriting; `omg skill open` (`localOnly`) opens the folder; `skill_show --file` returns inline base64 previews for images up to 5 MB without a private route; name collisions prompt to replace rather than auto-renaming folders out of sync with `SKILL.md`'s `name`. See [Skills](skills.md).

## Web UI

### Text is selectable by default; only interactive controls disable selection (2026-12-08)

Across browsers and the desktop shell alike, buttons, tabs, menus, options, draggable handles, and app navigation cards disable text selection so double-clicking never highlights labels, while all readable content (chat messages, errors, file paths, descriptions, code, message links) remains selectable and copyable by default without per-element opt-in lists.

### Web UI carries over the legacy design tokens, components, and flat surface aesthetic (2026-12-07)

`apps/web/src/ui/`, icons, fonts, and shared page classes (`apps/web/src/tibum.css`) carry over from the legacy app (dropping dead indirection), with web-specific rules in `apps/web/src/app.css` and localized copy through `t()`. Flat surfaces without soft drop shadows, outlined inputs, and motion used only where it clarifies state transitions.

### Empty states use a single clear heading, keeping legacy illustrations where established (2026-12-09)

Eliminates redundant instructional sub-captions beneath empty-state headings when the primary action button already states what to do—keeping secondary text strictly for error explanations or required prerequisites (such as an unsigned-in agent), and retaining the gamepad and book illustrations on Projects, Game, and Design Doc empty states.

### One-time code exchange sets an HttpOnly session cookie; open pages reconnect across engine restarts (2026-12-04)

`omg open` launches `/login#<code>`, which exchanges the one-time code for a 30-day `HttpOnly`, `SameSite=Strict` cookie (only its SHA-256 hash and preferred port are stored in `<home>/web.json`). `~/.tibum` defaults to port `4399` on first boot (picking and remembering any free port if busy, and falling back ephemerally without overwriting `web.json` if busy on a later boot; dev/test homes always pick an ephemeral port). The SSE stream reconnects automatically from the last seen event ID or performs a full state refresh if the engine rebooted or evicted old events. Project media loads through read-only `GET /v1/files` restricted to registered projects.

### Four-zone project workspace without a floating chat overlay; per-project panel layouts (2026-12-05, updated 12-10)

Left, center, right, and bottom panel zones stored as plain layout data (falling back cleanly to defaults if unreadable) and moved across zones via `moveBefore` without reloading the running game. The legacy floating chat bar over maximized panels was removed (2026-12-10) so maximizing Game or Canvas gives an unobstructed view; when the Chat panel is hidden while an agent is working or waiting for input, a compact status pill appears in the top bar to jump straight back to Chat. New game projects clone the most recent game layout once on first open into their own independent record (2026-12-09) so rearranging one project never mutates others.

### UI preferences persist in `<home>/ui.json` via `/v1/ui` across local windows and browsers (2026-12-09)

Appearance (system/light/dark), accent color, language, chat font, Settings › General toggles, sidebar width/collapse/quick-access, project sort/view mode, per-project panel layouts and active design docs, recent models, and last new-project kind persist in `<home>/ui.json` via `GET`/`PUT /v1/ui` on the loopback listener only, broadcasting `ui.changed` so every open local window stays in sync (preventing preference loss across port changes, browser cache clears, or switching between browser and desktop shell). `localStorage` remains a synchronous first-paint cache before the engine responds; the first connecting browser seeds `ui.json` once (`omg.choicesMoved`), while paired phones keep independent device-local preferences and volatile caches (such as agent model lists) stay in `localStorage`. Sidebar item ordering/visibility remains in `ui.sidebar`. Interface scaling uses zoom only (no separate font-size slider), suppressing CSS transitions for one frame during theme switches.

### External asset sources use standard entries and project panels rather than a special `sources` manifest field (2026-12-10)

Following "one concept", manifest `sources`, `omg assets sources|search|add`, and external source tabs inside the Assets panel were removed: the Assets panel manages the project's own assets exclusively, while external libraries (`pixel-sprites`, `sketchfab`) provide standard catalog entries and `place: "project"` panels like any other tool. Attribution consolidated into the optional `credit` option on `host.save` / `host.write` (recording `.tibum/assets.json` and appending `CREDITS.md` for non-CC0 licenses). Importing external files from the media picker copies them into `.tibum/media/imported/`. Video trimming runs client-side via `mediabunny` (WebCodecs) without bundling `ffmpeg`, producing a new file. Token/cost usage aggregates directly from chat records without a separate database.

Agent plugin discovery was completed alongside this: `omg plugin list` includes each plugin's one-line summary, the `tibum` Skill documents `omg plugin list` / `omg <plugin>` / `omg panels`, standard chats inject a one-line summary when external command plugins are installed, and `omg mcp` emits `notifications/tools/list_changed` whenever plugins change.

### Assets panel refreshes live via `project.changed`, supports drag-and-drop import, and reads canvas metadata directly (2026-12-10, updated 12-11)

`project_assets` enriches each asset from existing canvas generation records and job metadata (source, prompt, model) for details and prompt search without duplicating storage. `ProjectWatch` watches project files, `.tibum/media/`, `.tibum/assets.json`, and `.tibum/jobs/` to emit `project.changed` independently of `preview.changed` (so media imports, recordings, plugin saves, and external edits refresh Assets live without reloading the game preview or waiting for agent turns to finish). Dropping or uploading supported media into the Assets panel copies files into `.tibum/media/imported/` via `PUT /v1/uploads` and `file_new --free` (recording `origin: "uploaded"` in `.tibum/assets.json`). Files under `.tibum/media` can be renamed (updating `assets.json` references so canvas nodes stay linked), deleted, and restored, while the rest of `.tibum/` stays protected. `MediaTile` stretches preview and text explicitly (avoiding WebKit's `<button>` `align-items: flex-start` collapse), frames images and 3D stills on a theme-aware transparency grid with `object-fit: contain`, and shares the `PIXEL_ART` (`<= 256 px`) crisp-pixel rule with the image viewer.

### Community games play in-app; cards show likes only (2026-12-08, updated 12-10)

Clicking a community card opens `/community/<id>` (`omg community <id>`) to play directly inside the app, supporting `F` fullscreen or popping out into a dedicated domain-locked window (or browser tab, pausing the inline instance first). Card hearts toggle likes directly (`omg like`, prompting sign-in when needed); view counts appear on game and creator pages (refreshing silently after play load) and remain available as a sort order without crowding cards. Full listings render incrementally to stay smooth and refresh silently on window refocus after staleness.

Comments (`omg comment list|add|remove`), share dialogs (short link, copy, QR code, OS share sheet), related games, and creator profiles (`omg creator <id>`, marking your own profile and linking straight to **Publish update** when the local source project exists) all run in-app; the publish dialog shows a 100 MB capacity bar with per-file/folder size breakdowns and a **View in Community** jump after publish. Previously visited lists, profiles, game pages, Skills, Plugins, and Home templates render instantaneously from per-account in-memory SWR cache (`kept.ts`) while refreshing in the background, using card-shaped skeletons rather than spinners on first load.

### Diagnostics fold into Settings › About; Home banners warn only when chat agents are blocked (2026-12-08, updated 12-10)

`omg doctor` checks and diagnostic bundle export live under Settings › About below the version header (collapsed to a one-line summary when healthy, auto-expanded with failures sorted first otherwise, with **Download bundle** and **Open logs** always accessible). Home and Project top banners surface calm onboarding guidance strictly when no chat agent is usable (missing binary, unsigned in, or missing key)—plugin load errors stay scoped to **Plugins › Installed**, and a missing headless playtest browser reports as `warn` rather than alarming the user on Home.

### New chats start from that agent's last chosen model using browser-cached model lists (2026-12-09)

New chats (both inside projects and in the new-game dialog) start with the configured default agent and its last chosen model (picking another agent's model applies to that chat only without mutating global settings). Because listing models spawns the agent CLI, model lists cache in `localStorage` so the picker displays the model name immediately on open, refreshes asynchronously when the menu opens, and queries on page load only if never cached before.

### Tooltips appear on controls only, or when text truncates (2026-12-09)

The tooltip layer renders `title` tooltips strictly for interactive controls (buttons, links, tabs), showing `title` on static text only when ellipsized (`data-tooltip` opts in explicitly, as on usage heatmap cells). Panel tab tooltips render above the bar so the desktop shell's native game WebView below never occludes them.

### Two-step first-run onboarding (`/welcome`), keeping the interactive pixel shiba on Welcome and About (2026-12-10)

First local launch opens `/welcome`: Step 1 picks language, theme, and accent color; Step 2 connects AI (OpenStage account sign-in, detected local agent CLI, or provider API key for bundled Pi), skippable anytime and persisted as `omg.onboarding: "done"` in `/v1/ui` (`ui.json`) without fragile returning-user heuristics. Replayable from Settings › About (`/welcome?replay=1`), preserving the interactive pixel shiba atop both the Welcome and About cards.

### Dialog inputs avoid `autoFocus` so focus restores cleanly on close (2026-12-06)

The dialog container focuses its first interactive field programmatically so closing restores focus to the trigger element reliably.

## Desktop and mobile

### Custom-drawn UI controls on macOS WebKit; game DOM stays untouched (2026-12-09, updated 12-10)

macOS WebKit styles unstyled form controls with native Aqua widgets (select menus, search clear buttons, number steppers) unlike Chromium/Electron. Both `apps/web/src/ui/` and `sdk/plugin-ui/` draw custom controls (`<omg-select>` uses a button + custom `popover` listbox matching `<omg-combobox>` / `<omg-menu>` without relying on Chromium-only `appearance: base-select`; search inputs hide native clear icons; number inputs hide native steppers while keeping arrow-key stepping; focus rings follow `:focus-visible` keyboard navigation only). Controls inside games belong to the game itself—matching what Safari/iOS players see—so the shell injects no CSS into games.

### Desktop shell talks to the engine strictly via `omg` and holds only OS-native capabilities (2026-12-04, updated 12-10)

The Tauri shell runs `omg open --no-browser` to obtain an authenticated loopback URL and displays it in a few hundred lines of Rust containing zero engine logic. Closing the window hides to tray/Dock; quitting leaves the engine running for active agents or paired phones until idle shutdown. Outbound links open in the default browser. Out of 98 legacy Electron preload methods, only true desktop-only OS primitives remain in the shell: window management, native menus, tray, folder pickers, opening a terminal, notifications/badges/window activation, zoom, and clipboard file reads (verified same-origin with the engine via `require_page`). Initial window bounds center on the primary work area and persist in `<home>/desktop-window.json` (validated on-screen before restore), setting window background color from saved appearance before creation to prevent white flashes, localizing tray menus (English/Chinese), and restoring on left-click on Windows.

Tauri's native file-drop interceptor is disabled (`disable_drag_drop_handler`, 2026-12-09) because it swallowed all DOM drag events on macOS (breaking sidebar reorder, panel dragging, and Finder file drops into the web page).

### Tauri with system WebViews and a dedicated native child WebView for games; evaluate Tauri 3 CEF later, never Electron (2026-12-06)

Agreed with the maintainers. Because WebKit throttles un-interacted cross-origin iframes to 30 fps, desktop games render in a dedicated child WebView (`game_view.rs`) positioned over the panel (browsers continue using an `<iframe>`), matching Electron's startup and memory footprint while saving ~125 MB in download size. Upstream WebView quirks get targeted patches and upstream bug reports rather than forks, keeping the `game_view` boundary ready if Tauri 3's CEF backend matures for macOS/Linux later.

### Community games also render in the dedicated native game WebView; Tauri 3 CEF tested and deferred (2026-12-09)

Rendering community games in `game_view.rs` lifts macOS frame rates from 20–30 fps (throttled iframe) to a locked 60 fps even while the host page is busy. The child view stays transparent (rather than hidden, since WebKit pauses rendering on hidden views and causes a black flash after game loaders finish) until load completes (`omg-game-loaded`). Fullscreen uses window-level fullscreen filling the viewport (`game_fullscreen`, exiting via `Esc`, window button, or menu) because WebKit element fullscreen moves the DOM into a separate window that leaves child WebViews behind. Community views omit the local preview bridge.

Prototyping Tauri 3 CEF (#1532) fixed iframe throttling but forced Alloy window mode on macOS (breaking pointer lock entirely), raised memory from ~225 MB to ~575 MB, added 138 MB to the download, and remains alpha—deferred until Chrome-style macOS windows or Alloy pointer lock land upstream.

### macOS shell implements WebKit pointer lock, `alert`/`confirm`/`prompt`, and coalesced mouse movement (2026-12-09)

`WKWebView` delegates pointer lock and JS dialogs to `WKUIDelegate`, which `wry` leaves unimplemented (silently denying pointer lock, dropping `alert`, returning `false` from `confirm`, and `null` from `prompt`). `webkit.rs` implements these on every view's `UIDelegate` (honoring user-gesture pointer lock with `Esc` exit and native `NSAlert` dialogs). In addition, because WebKit coalesces per-frame `mousemove` events without summing coalesced deltas onto outer `movementX`/`movementY` (dropping most camera rotation under pointer lock), `webkit.rs` injects `webkit-movement.js` across macOS frames to reconstruct total delta from `pointermove.getCoalescedEvents()` until fixed upstream in `wry`/WebKit.

### Per-view capability scoping: game views get `game_tell` only, lock main-frame origin, and allow iframes and sized OAuth popups (2026-12-09)

Authorizing Tauri commands per WebView rather than per window restricts `game-*` views strictly to `game_tell` on `127.0.0.1` (`capabilities/game.json`) while `main` / `page-*` retain shell commands. Game main frames stay locked to the game's origin (opening external main-frame links in the system browser, distinguishing main frame vs subframes in `webkit.rs` just like WebView2 and legacy Electron), while embedded iframes may load any `http(s)` URL and sized `window.open` popups (used by OAuth sign-in flows) open inside the shell with `opener` preserved and `webViewDidClose:` wired so `window.close()` closes only popup windows. Standalone community game windows follow the exact same policy.

### macOS game WebViews enable WebGPU and `requestIdleCallback`, keeping `CanvasFiltersEnabled` off (2026-12-10)

Benchmarking all 342 community games across macOS WebKit and Chromium confirmed staying on WebKit as a first-class compatibility target (matching iOS/Safari players). Embedded `WKWebView` disables `WebGPUEnabled` and `RequestIdleCallbackEnabled` by default, so both are enabled explicitly on project and community game views; `CanvasFiltersEnabled` remains Preview-stage in WebKit and caused sprite alpha bleed, 60 → 40 fps drops, and ~1 s stalls in 2D games, so it stays off.

### `omg play` defaults to Chromium with opt-in `--engine webkit` for Safari/macOS diagnostics (2026-12-10)

Defaulting `omg play` to system Chromium covers ~80% of players with zero extra download or agent token overhead; passing `--engine webkit` runs Playwright WebKit on demand when diagnosing Safari, iPhone, or macOS desktop issues and enriches the report with FPS, frame stalls, missing WebGL extensions, unsupported media types, and 2D canvas hotspots (`--record` relies on Chromium screencast CDP and is mutually exclusive with `--engine webkit`).

### Windows: `.tar.gz` archives, `/` relative paths, custom frameless title bar, and Start menu shortcut (2026-12-08)

Windows 10+ ships `System32\tar.exe`, which `install.ps1` and `omg update` invoke explicitly (Git's bundled `tar` misinterprets `C:` as a remote host). Project-relative paths always use `/` across platforms. Matching the legacy app, Windows uses a frameless window whose top bar provides drag region and custom minimize/maximize/close controls with hidden menu bar and active accelerators. Child CLI processes spawned on Windows set `windowsHide: true` unless `detached`. `install.ps1` creates the `OpenStage` Start menu shortcut taking over the legacy app's identity, verified continuously on Windows GitHub Actions runners.

### Windows refreshes registry `PATH` asynchronously off the hot path (2026-12-10)

Because Windows processes inherit a static launch-time `PATH`, the engine warms up user/machine registry `PATH` entries asynchronously at startup and refreshes on demand (coalescing concurrent reads with a 15-second TTL, awaiting only during agent/doctor discovery or binary lookup misses so normal execution paths pay zero cost, and retaining the last good snapshot on failure). Newly installed agent CLIs or plugin tools become available without restarting the engine.

### macOS Edit › Undo/Redo asks the active page before falling back to text inputs (2026-12-09)

Custom shell menu items for Edit › Undo / Redo (`⌘Z` / `⇧⌘Z`) dispatch `omg-edit` to the page first so Canvas undoes board edits (native OS undo items would swallow `⌘Z` before the page sees it), falling back to focused text-input undo when unhandled and forwarding into focused sandboxed plugin iframes.

### Canvas undo/redo payloads are computed atomically by the engine (2026-12-09)

`canvas edit` diffs the board before and after mutation under the same lock and returns an exact inverse `restore` operation (`data.undo`: full prior nodes, added node IDs to remove, node ordering, edges, and affected tables by ID) applied verbatim without re-running `add`/`update` defaults or side effects; executing that undo returns the corresponding redo payload, shared identically across Web UI, CLI, and agents per board.

### Windows file watchers filter read-only NTFS metadata notifications (2026-12-09)

Because NTFS emits `change` events on access-time updates, preview, plugins, and canvas share a metadata check comparing file identity, byte size, and timestamps (handling clock rollbacks while preserving rename events; non-Windows platforms use native events directly).

### Mobile devices pair over trusted LAN only; mobile authoring UI receives no further investment (2026-12-08)

`omg device pair` opens a private-LAN listener with a QR code and 5-minute 8-digit one-time code, issuing a long-lived `HttpOnly` device cookie (SHA-256 stored in the engine, rejecting bearer tokens and foreign `Host` headers against DNS rebinding, and suppressing idle engine shutdown while paired). QR game playtesting stays; future mobile experience will be a dedicated native player app rather than a phone authoring UI.

## Releasing and updating

### Ship bundled Node plus packaged JS rather than a single-file executable (2026-12-04)

All three packaging options cold-started under 0.2 s at 29–41 MB compressed. Node SEA added CommonJS bundling, `postject`, and re-signing complexity; `bun build --compile` ran production on Bun while the entire test suite runs on Node. Resolving `bin/omg` → `lib/omg/` via `realpath` lets `~/.local/bin/omg` symlinks find the bundled Node and engine directly with zero external Node dependency.

### Per-user installation that never mutates files it did not create (2026-12-04)

POSIX `install.sh` installs into `~/.local/share/omg` and symlinks `~/.local/bin` without `sudo`, prints `PATH` instructions instead of editing shell dotfiles, refuses to overwrite a foreign `omg` binary, verifies SHA-256 before unpacking, and preserves `~/.tibum` on `--uninstall` (user settings and sign-ins belong to the user, not the binary). `install.ps1` mirrors the exact same contract on Windows.

### Windows installer uses Tauri v2's built-in NSIS bundler with minimal hooks (2026-12-11)

Windows releases also ship `OpenStage-<version>-win-x64-setup.exe`, produced by `scripts/setup.ts` via Tauri v2's built-in NSIS bundler and `apps/desktop/nsis/hooks.nsh` instead of a custom GUI or PE-appended installer. It installs per user into `%LOCALAPPDATA%\OpenStage` (no UAC, compatible with silent self-updates and Authenticode signing), bundles `tibum-desktop.exe` alongside `bin\omg.exe`, `bin\tibum.cmd`, and `lib\omg\`, and uses `hooks.nsh` to stop running processes (`omg stop --no-start`), update the user `PATH` without truncating or expanding `%VAR%`, clean up any `install.ps1` copy at `%LOCALAPPDATA%\omg` (while legacy Electron migration and uninstall remain in `0.0.0-beta.5.15`), and restart either the desktop app or the engine after silent updates. `install.ps1` remains alongside it for PowerShell and CLI installs.

### Release pipeline: organization signing secrets, R2 primary mirror, GitHub Releases fallback (2026-12-07)

Reuses the organization's Apple Developer ID and `notarytool` credentials (`OMG_NOTARY_PROFILE`). Pushing a `v<version>` tag uploads artifacts to R2 `desktop/omg/v<version>/` and creates a draft GitHub Release; publishing the Release promotes that version to `latest/` on R2 (uploading archives before `.version`). `install.sh`, `install.ps1`, and `omg update` try the R2 mirror first and fall back to GitHub Releases for reliable access in mainland China (`0.0.0-beta.6` is marked `latest` on GitHub because GitHub's `latest` endpoint skips prereleases). Full runbook in [maintaining](maintaining.md).

### macOS bundles the desktop app and engine together and updates in place through the engine (2026-12-10)

macOS users drag a self-contained `Tibum.app` (containing `Contents/MacOS/{tibum-desktop,omg,node}` and `Contents/Resources/omg/`) from the DMG to Applications or a writable APFS external drive, or use `install.sh` to install into `~/Applications/Tibum.app` (also supporting `--uninstall` and migration from `~/.local/share/omg`). The desktop shell respects `OMG_BIN` first, then the bundled `omg`, comparing the canonicalized running engine path and version on startup to avoid attaching to a different instance. CLI links (`omg` and `tibum`) can be installed in `~/.local/bin` via **OpenStage → Install omg Command…**, replacing only OpenStage's own symlinks without touching foreign tools. Updates still go exclusively through the engine's `update` entry (R2 mirror first, GitHub Releases fallback; verifying Ed25519 minisign signature and signed version when `OMG_MAC_UPDATE_PUBKEY` is configured, plus `codesign --verify --deep --strict` before swapping), sharing one flow across the sidebar pill, **Settings › About**, Auto-update, `omg update`, and the macOS **Check for Updates…** menu item. After the engine swaps the bundle on its own volume and restarts, the macOS shell relaunches the updated `.app` from its original path.

### Self-update swaps the install directory atomically and surfaces the sidebar update pill (2026-12-10)

`omg update` downloads only when newer than `lib/omg/VERSION`, verifies SHA-256, extracts beside the install directory, and swaps via two atomic renames (leaving the existing install untouched on failure and leaving `~/.tibum` and projects untouched; source checkouts only report availability). Installed engines check daily (`update.changed`), optionally staging updates in the background for apply-on-exit when `update.auto` is enabled (off by default). Local web UIs show an accent dot beside Account: clicking downloads in the background (`--download` with live percentage) and turns into **Restart**, which waits for active chats, generations, and due scheduled jobs to finish, stops accepting new work, spawns the new `omg serve` with the same home, port, and idle settings, and auto-reloads open pages when the new version comes up. Staged downloads survive engine restarts for offline installation. No delta patches or built-in rollback—packages are only a few dozen MB.

### Final legacy release (`0.0.0-beta.5.15`) guides users over without deleting the legacy install (2026-12-08)

Prepared on `chore/beta-5-15-move-over` to ship after the new release goes live: prompts on launch with a single button that runs the new installer, migrates projects and settings over public `omg` commands, and launches the new app (`open -n` before quitting on macOS; opens the website on Linux).

## Documentation and tests

### Dev launcher manages only its own child processes (2026-12-09)

Reuses per-home engine process locks so duplicate launches keep the existing engine; the engine and Vite report bound addresses over IPC channels before the browser opens (reusing Vite's prior port so browser-cached state stays stable) and shut down cleanly when the launcher channel closes. See [the engine](engine.md#running-it).

### Rust build profiles: strip dependency debuginfo in dev, optimize size in release, fast `check-desktop`, stock `cargo` only (2026-12-08)

Keeping line tables only for workspace crates while stripping debuginfo from ~400 dependencies cuts desktop dev builds from 1.4 GB to 0.95 GB; release desktop builds use `opt-level = "s"` and `panic = "abort"` (11.3 MB → 8.8 MB); `check:desktop` uses an unoptimized debuginfo-free profile matching Windows release subsystem behavior (36 s cold build+lint, 2 s incremental vs 6 min uncached release builds on Windows CI). Build artifacts stay inside each worktree so `git worktree remove` cleans them up without cross-worktree lock contention from a shared `CARGO_TARGET_DIR`. Third-party `cargo` forks stay personal choices outside the repo.

### Keep only live, authoritative documentation (2026-12-07)

Historical plans, retrospectives, and experiments from the Next rewrite were pruned upon merge (archived at [`5aaea739`](https://github.com/WhiteTowerAI/ohmygame/tree/5aaea739)), keeping active helper scripts under `scripts/`. Keep each rule in a single document and link to it from elsewhere; put one-off run counts and benchmark logs in pull requests rather than guides.

### Test each behavior once at the layer that proves it best; engine capability changes require a CLI end-to-end test (2026-12-04)

The Rust CLI and TypeScript engine meet only in `test/cli.test.ts`. Startup latency is enforced in CI by `bun run bench`. Diagnose flaky or slow tests at the root cause rather than deleting them or adding retries.

### Never author a Skill without a failing baseline first; evaluate with `claude plugin eval` (2026-12-04)

Following Superpowers, `skill-creator`, and Anthropic's Skill engineering guidance: measure a failing baseline before adding Skill instructions, since coding agents have no built-in self-improvement loop across sessions.

### Delegate permissions to each agent's native permission/sandbox mode through a unified 4-mode selector (2026-12-11)

OpenStage does not build a custom permission-rule engine on top of coding agents. Instead, every chat exposes one unified permission mode (`ask`, `accept-edits`, `auto`, `bypass`) via `chat_mode` / `chat.permission` that maps directly onto each agent's native approval and sandbox system (`Claude Code`: `manual` / `acceptEdits` / `auto` / `bypassPermissions`; `Codex`: `untrusted` / `on-request` / `never` with `workspace-write` vs `danger-full-access`; `ACP`: native `modes`/`configOptions[mode]`; `Pi`: live `confirmExtension` gating). Answering "always" delegates to the agent's own protocol (`updatedPermissions`, `acceptForSession`, `allow_always`) with a project-scoped fallback in engine-owned `<home>/permissions.json` (`chat_permissions`) so workspace files cannot self-grant approvals. OpenStage's own MCP tools auto-bypass agent prompts because `Chats.ask` already gates `paid` and `public` catalog entries (`auto` approves `paid` while still prompting `public`; `bypass` skips all confirmations including `public`, while Plan turns never auto-approve).

## First run asks who the person is, and offers Simple or Pro

The first run has three steps: language and how much the person has made games
(never, a little, in an engine, writing code) with what for; connecting AI, with
the free keys OpenStage Engine routes over listed first, each with a link to get one;
and the studio mode. Simple hides Skills and Plugins from the sidebar through the
existing `ui.sidebar` setting, so the person can still show them one by one and
nothing new decides what a page shows. The first two levels suggest Simple. The
mode can change any time in Settings › General. Theme and palette left the first
run: they are in Settings › Appearance and a beginner doesn't need them to start.
NVIDIA and Z.ai keys also reach Pi directly, as `NVIDIA_API_KEY` and `ZAI_API_KEY`.

## OpenStage's symbol replaces the gamepad

The name shown everywhere is OpenStage. Before the first public release the
install moved too ("The install is named OpenStage" below); markers already
written into people's projects stay (the Unity plugin's `Tibum.WebBuild` code,
TapTap Maker's exclude header).

The mark is three blocks stepping down and back, touching only at their
corners, drawn once as `MARK_PATH` in `apps/web/src/brand/brand-logo.tsx` on a
64-unit tile, one-colour in `brand/mark.svg`, for the browser tab in
`brand/favicon.svg`, and for the desktop in `apps/desktop/icons/icon.svg`.
`node scripts/icons.ts` renders the PNG, .ico and tray files from those with the
browser the engine already ships, so no image tool joins the build; run it after
changing a drawing and commit what it writes. The default icon is the Azure mark
on a Graphite tile; the blue app-icon choice keeps its name and becomes an Azure
tile with the mark in Stone.

## Azure is the accent, and dark is the default

The brand's colours are primitives in `ui/tokens.css` (`--brand-*`), read by
semantic roles, never by components, except brand art. Azure (`#5B8CFF`) is the
signature: controls that are on, the canvas selection and links, with Graphite
text on it in dark mode (6.1:1). On light surfaces it darkens to `#3366E0` for
fills (white on it 5.1:1) and `#2A56C6` for links (5.3:1 on Stone). Buttons stay
ink, so the accent still means "on" or "selected" rather than "press me". The
default palette's greys come from Graphite (`#0B0E14`) in dark and Stone
(`#EDE9E4`) with Graphite text in light. Cyan Flux (`#23E6D9`,
`--color-highlight`) is kept for moments things come alive: the mascot's magic
and a game being made. Coral (`#FF6B6B`) is the danger hue. Dark is the default
appearance; System and Light stay choices in Settings › Appearance (the check
scripts seed System so they can draw both).

## The mascot is a pixel wizard, used sparingly

The brand's wizard is drawn as 16×18 pixel grids in `apps/web/src/brand/mascot.tsx`,
as crisp SVG squares like the Shiba pup it replaces, in its own colours in both
appearances. It appears in four places only: perched on the first run's card and
Settings › About (sits, notices the pointer, naps, says hello when poked), the
art of an empty projects list and of an empty game panel, and, while the chat's
agent is at work and the project has no game yet, typing at a laptop with cubes
rising and a line on what is going on. Its motion is a few frames and CSS, none
under reduced motion.

## The scene editor edits the running game, and keeps the edits beside the code

Editing a three.js game's scene works on the game itself, in the preview, not on a
copy in another viewport: what is edited is what runs. Clean-room, from the
behaviour described in `research/07-wanaka-editor-agente.md`, never its code.

- **Reaching the scene.** three.js announces each `Scene` and `WebGLRenderer` it
  makes to `window.__THREE_DEVTOOLS__`. `tibum-scene.js`, a small classic script
  the game loads before its modules, listens there, so any three.js game works,
  one the agent wrote included, bundled or not, with no convention to keep.
- **Where edits go.** In `scene.json` beside the code, by node path (names from
  the scene down, `Name[2]` for a repeated or unnamed sibling): position,
  rotation in degrees, scale, visibility. The runtime applies them before the
  first frame that shows a node, after the game's own setup, so the agent's code
  and the person's placement never overwrite each other. A node the game moves
  every frame starts where it was placed. An edit whose node no longer exists is
  kept and listed, never dropped silently. The runtime and `scene.json` ship with
  the game, so a published or exported game looks as it did in the editor.
- **The editor.** Only in the preview: the bridge loads it on demand. It pauses
  the game's frames and clock (timestamps resume where they stopped), renders the
  game's scene with an orbit camera, picks objects, and draws the selection and
  the move, rotate and scale handles on a canvas of its own with the engine's
  three.js, so it never touches the game's renderer or its three.js version.
- **Who edits.** One at a time: while an agent's turn runs, the editor is read
  only; edits go through the catalog (`omg scene set`), as an agent's would.
  Undo and redo live in the page that made the edits and put back exactly what
  scene.json kept before (or nothing), not just the node's numbers. The
  preview doesn't reload for the editor's own writes to scene.json; it does for
  everything else, and the editor comes back with the same selection.
- **What the agent sees.** `omg play` reports the scene tree of a game that has
  the runtime, and `omg scene` lists and changes the edits.
- **Models put in without code.** `scene.json` also keeps objects: a name, a
  `.glb` or `.gltf` beside it and the clip it plays (`omg scene add`, `remove`,
  `set --clip`). Wanaka puts a model in by having its agent rewrite the scene's
  code; here it is data, so placing a model needs no agent turn, works on any
  three.js game, and the agent's code can still find it by name
  (`scene.getObjectByName`, after `__tibumScene.objectsReady()`). The runtime
  loads it with the game's own three.js through the page's import map, so the
  objects are the game's kind of objects; a game that bundles three.js sets
  `__tibumScene.loadModel`. A model outside the game's folder (generated into
  `.tibum/media`, from another project, uploaded) is copied into `models/`, and
  the same content there is used again rather than copied twice. The editor's
  "Model" button picks with the media picker, so the library is every project's
  models, Sketchfab's and the generators' included; the model goes where the
  view looks and stands on what is there, since generated models are often
  centred on their origin. Undo and redo cover putting in, taking out and the
  clip. Clips keep playing while the editor holds the game still, so the clip
  picked shows.
- **Temporary files aren't changes.** The preview's watcher ignores `*.tmp`:
  an atomic write's temporary file showed up beside `scene.json` and reloaded
  the game under the editor; the rename onto the real file is reported anyway.

## Games are tuned by parameters the game declares

A person tunes a game in the Parameters panel beside it, as in Wanaka's
"Game parameters", rebuilt from its behaviour (`research/08-wanaka-glb-notes.md`).

- **Declared by the game, in data.** `params.json` beside the game's page names
  each value with its kind (a number with a range, a switch, a choice, a
  `#rrggbb` colour, text), a label, a description, a group, and whether the game
  takes it live. The agent writes it; the panel only changes values, through
  `omg params set` and `reset`, checked against the kind and range, so a slider
  can't put the game somewhere its maker didn't allow. The value the game was
  made with is kept beside a changed one, for going back.
- **Read through a small runtime, for every kind of game.** `tibum-params.js`
  (a classic script, as `tibum-scene.js`) reads `params.json` and gives
  `tibumParams.get`, `on` and `ready`; it ships with the game, so a published
  game plays with the values it was tuned to. It isn't tied to three.js: a
  canvas or Phaser game is tuned the same way.
- **Live or on restart.** A live value goes to the running game through the
  preview bridge at once and is kept a moment after the last move, without
  reloading; any other value is kept and the game starts again. The game says
  which, since only it knows whether it reads the value once.
- **One side panel at a time.** The Parameters panel and the scene editor share
  the space beside the game.

## Characters share one skeleton

Characters follow the pipeline seen in Wanaka's Character Studio
(`research/08-wanaka-glb-notes.md`), rebuilt from its behaviour: a T-pose
reference picture, a model, an automatic rig, preset clips, and one humanoid
profile every character and clip is put on.

- **One profile, named as VRM models name it.** `tibum-humanoid-22` is the 22
  body bones of VRM's humanoid with VRoid's `J_Bip_*` node names, facing +Z
  with Y up, feet on the ground at the origin. Fingers aren't in it yet.
  `omg character prepare` recognises a skeleton from a VRM humanoid or from
  bone names as Mixamo, VRoid, Unreal, Unity, Blender and Tripo spell them
  (the spine is whatever chain runs from the hips to the neck), renames it,
  and puts its turn, scale and offset on one node above the model, recorded in
  `asset.extras.tibumCharacter`, so the model's own nodes and clips stay as
  they were and doing it again only redoes that node.
- **Clips go through each character's T-pose.** `omg character animate`
  retargets in the world: each frame, a source bone's turn away from its
  T-pose is given to the same bone of the target from its own T-pose, and the
  hips travel as far as the target's legs make it. A character resting in an
  A-pose plays T-pose clips without baking a new rest pose into its mesh.
- **Rigging and clips are OpenStage's own, free and offline.** An OpenStage release
  is open source and costs nothing, so the pipeline mustn't hang on a paid
  service or a library OpenStage can't share. `omg character rig` fits the
  profile's joints to the body's shape, sampled evenly over its surface (a
  low-poly mesh's vertices are too sparse for that): legs part at the crotch,
  arms are the long axis of what reaches out past the chest, the neck is where
  the body narrows most above the shoulders, and the feet's toes say which
  way it faces. Weights are bone heat (Baran and Popović, 2007) on the mesh's
  own edges, each part of the body limited to the bones it can follow, so
  holes, seams and loose parts don't stop it. OpenStage's clips are a few curves
  per bone on the profile, kept on the ground by placing the hips so the
  lowest foot rests where it rests. Blender's auto-rig and provider riggers
  were left out: one needs a large install, the others a paid key.
- **Replaced clips leave their bytes.** A clip replaced by `animate` stays
  in the .glb's binary chunk unreferenced: dropping it would mean renumbering
  every accessor the model refers to.

## Agents see and know the models they make

A model is something an agent can ask about, look at and check, not only a
file it wrote.

- **A card in the model.** A prepared character carries what a game needs to
  use it: profile, height, facing, sockets (hands, head, back) and a collision
  capsule; each OpenStage clip carries in its extras whether it loops, the speed
  that keeps its feet from sliding, and when each foot lands.
  `omg character check` reads the card.
- **A picture to look at.** `omg model look` draws a .glb with three.js in the
  playtest browser: four sides at rest, then each clip at four moments off the
  quarters (so a short cycle inside a clip isn't caught at one point), on a
  ground grid. An agent that reads pictures checks a rig, a facing or a clip
  by eye and fixes what it sees, as a person would.
- **People see the same card.** A .glb opened from the assets shows,
  beside its viewer, what `omg character check` says it is and only the next
  step that makes it usable: make it a character (rig), prepare it, give it
  OpenStage's clips, or add it to the scene. Each button is the same catalog
  command an agent runs, so a person and an agent never get different
  results; rigging opens the character it wrote.
- **Any model in.** `omg model import` reads the common formats with
  three.js's own loaders in the same browser and writes one .glb, textures
  inside, so everything else stays .glb-only. It reports what the file turned
  out to be (meshes, materials, skeleton, clips, size) and what went wrong
  in words an agent can act on: textures that weren't beside it (left off,
  not fatal) and a size that means centimetres. Only the model's own folder is
  served to the page. Converters like Blender or assimp were left out: one is
  a large install, the other a native build per platform, and three.js is
  already shipped with every game.


## Agents adapt the models they find

Games get their models from libraries, then adapted, not from geometry
written in code.

- **Why not code shapes.** A character creator and a world generator built
  from code shapes were tried and removed. They gave one look, low-poly and
  crude. A request for a realistic character or a mountain peak had nothing
  to draw on.
- **What Wanaka does.** Its agent has tools to find asset candidates and use
  a catalog asset. Its asset search federates open libraries with a small
  catalog of its own (about 500 items): Sketchfab, Fab, Poly Haven,
  ambientCG, Polyfork, Openverse and Iconify. Each result carries its
  license, author and source. Generating a model (Tripo) is the paid
  fallback. Notes: `studio/research/09-wanaka-biblioteca-assets.md`.
- **Adapting.** `omg model check` reads any model's parts and materials.
  `omg model edit` paints, refinishes, removes, renames, resizes and turns it
  by those names. Rig, prepare and animate make a found humanoid a character.
- **Sources.** `omg assets search` asks every library at once. Models come
  from Poly Haven (CC0, no key), Polyfork (low-poly, CC BY 4.0 with its
  credit line, grouped in kits that share a style and scale, so a game can keep
  to one), Sketchfab (downloadable CC0 and CC BY models) and Fab (free
  listings, Quixel Megascans among them). Materials (PBR maps, a folder per
  material) and HDRIs come from Poly Haven and ambientCG (CC0), sounds and
  pictures from Openverse, fonts (WOFF2, at a pinned version) from Fontsource
  and icons (SVG) from Iconify, whose sets are kept to licenses a game may use.
  - Fab lets only a signed-in Epic account download, after the account takes
    the listing under Fab's license: OpenStage doesn't sign in or accept that for
    the person. Its search is Fab's own page search (`/i/listings/search`, not
    a documented API, so it may change); `get` says to download on the page,
    and `get --file` brings the person's file in, credited. The person decides
    whether Fab's license fits their game: it forbids sharing the files as
    assets on their own.
  - Sketchfab gives files only to a signed-in account, so each person uses
    their own API token, kept as a secret like provider keys. OpenStage holds no
    shared key.
  - Licenses that forbid changes or sales (NC, ND) are never offered, and
    `get` refuses them. A game is changed and may be sold.
  - Every file brought in is credited the way a plugin's saves are: source,
    author, license and page in `.tibum/assets.json`, which the assets panel
    shows. A license that asks for credit (CC BY) also gets a line in the
    game's `CREDITS.md`.
  - Fab's search is its site's own listing route, not a public API: its
    results are found, and only the person downloads them. Polyfork's free
    meshes are CC BY 4.0 with its credit line, which lets a game ship them.
- **Agents choose by eye, and each game gets its own look.** Asked for a
  game, agents brought the same character and props every time: they saw a
  library's first eight results for a word, by name, always the same page.
  - More libraries: KayKit (Kay Lousberg's CC0 packs, listed from GitHub once
    a day; GitHub lets a computer ask 60 times an hour) and Poly Pizza (about
    10,000 low-poly models, Quaternius's among them, CC0 and CC BY 3.0; its
    API needs a free key, so it is the person's own, kept like Sketchfab's
    and checked before it is kept). Smithsonian 3D was tried and left out:
    its models are Draco-packed museum scans, which OpenStage's model tools
    can't read and few games want. Kenney has no API.
  - Polyfork and KayKit are asked for five times the results shown, and each
    library's results are dealt one kit at a time, so a page holds many kinds
    of thing. What the person's other games already took (`asset-picks.json`
    in the engine's home, by asset id) goes last, marked. `--page` shows the
    next ones.
  - `omg assets look <id>…` puts the previews side by side and has the vision
    model that inspects games rank them against what the game needs: what
    each shows, whether it fits, its style, which way it faces. It ranks and
    the agent chooses: a small model's ranking is advice. Previews go to it
    one picture each, which a small model reads better than cells of one
    sheet; the sheet is for the agent and the person.
  - `omg assets similar <id>` lists what goes with a model (Polyfork's own
    matching: kit, subject, palette, scale; KayKit's pack), so a game keeps
    one visual style rather than one kit.
  - Every agent is told the same in its instructions (Claude Code, Codex, Pi,
    ACP agents), the Skill, the search's own text and the compliance hints.
- **Items hang on sockets.** `omg character attach` puts any .glb under a
  hand, the head, the back or a foot as a child of that bone, so it moves with
  every clip. The items stay listed in `tibumItems`, to move or take off.

## 2D games draw their sprites from 3D models

No open library of 2D sprites has a search API. Kenney and OpenGameArt have
none, and Openverse indexes museums and photos, not game art. Asked for a
Mario-like knight, an agent drew pixel art in code.

`omg model sprites` renders a .glb as a sprite sheet: one row per clip, from
the side, with an orthographic camera on a transparent background. Every
frame shares one framing, so the sprite never jumps or grows. A .json beside
it gives each clip's frames for Phaser's loader. `--pixel` draws it small and
scales it up sharp, for pixel art.

So a 2D game uses the same libraries and the same rig and clips as a 3D one.
Studios such as Dead Cells made their 2D art this way.

## Library models are chosen light, or reduced

A realistic scene an agent assembled from library models came to about 8
million triangles. It ran at 40 frames per second on a desktop.

`omg assets search --max-triangles` keeps results under a budget. Sketchfab
filters its search with `max_face_count`. Poly Haven's list is filtered by its
polycount. `omg assets get` names a model's triangles and warns past 150,000.

A model that is right but heavy is reduced with `omg model edit
--triangles`. It uses meshoptimizer (MIT, no dependencies of its own, its
WebAssembly inside the package). It collapses the edges that change the
shape least and keeps seams, so textures, skins and morphs still fit; a
355,000-triangle tree takes half a second. three.js's own SimplifyModifier
is too slow for that and loses seams.

Meshes made of many small cards (leaves, grass, hair) lose cards whole
instead of getting simpler. A mesh that would lose a fifth of its surface is
left as it was, and the command names it. Vertices stay: only the triangles
are fewer, so a file shrinks little; textures are most of its bytes anyway.

Reducing works mesh by mesh and lets the engine answer in between, and the
new triangles join the file once at the end. Copying the file for each mesh
took 12 seconds for a car of 1,400 parts, and every open game waited.

`omg` tells a busy engine from one it can't reach. A refused connection in a
chat is the agent's sandbox; a connection nobody answers is an engine at
work, and `omg` waits up to 15 seconds for it. It used to blame the sandbox
for both, and agents asked people for permission to leave a sandbox that
wasn't there.

## A level is proved beatable, not played through

An agent's Mario-like level had pillars its own jump could not clear; it
had tested the end by starting the player there. A keyboard bot that held
right and jumped at walls and pits couldn't beat even a sound level: it
proves a level can be beaten only when it wins, and enemies beat it first.

So a tile-based platformer describes its level in `window.__TIBUM_LEVEL__`:
its map, which cells are solid or deadly, the start and goal cells, the
player's body and its run, jump and gravity. `omg play` reads it and tries
every run, jump (at several heights and speeds) and fall from each place a
player can stand, until the goal is touched or nothing new is reached, and
says where a player gets stuck and what is in the way (a wall so high, a pit
so wide). It needs no steps and takes a fraction of a second. Enemies and
moving platforms are left out, so a level that passes is beatable by a
player who deals with them.


### OpenStage checks a game after the agent's turn, not the agent (2026-12-15)

Free models followed the Skill's cycle and still called broken games done: a 3D knight that never moved reported "verified", a 2D game stopped silently after a failed playtest. A longer Skill didn't change that. So with `chat.check` on (the default), after a turn that changed a web game (`index.html`; not a turn that changed only notes, `tibum.json`, `.tibum/` or `.agents/`), the engine runs `omg play` itself with steps any game answers to (Enter, a click in the middle, arrows and WASD held, Space), and judges the report by measures that need no model: page errors, failed loads (the missing file named), where the playtest stopped, a `Level:` that isn't beatable, and the `Look:` lines (a canvas that doesn't fill the window, a screen of one colour, a player that stayed put while keys were held). A game that reports no state can't be checked, and that is asked about too, not taken as a pass; a state without a player is listed as not checked. The verdict is a `check` chat item the engine writes, so the agent's own words can't overrule it, with the playtest's folder as evidence. When something blocks the game, OpenStage sends the agent a message (a `user` item marked `check`) with only those problems, by kind, and the last screenshot; after each fix it checks again, tells the agent which problems stayed, and at the third fix to find another way instead of repeating one. After three fixes it asks no more and leaves the problems listed. A message the person sends meanwhile goes first and starts the count again. What the check doesn't judge is taste: a game in colours nobody planned passes when it works.

### The free router waits for a busy model and heeds the limits providers state (2026-12-15)

A free agent's fix turn died when NVIDIA answered 429 to Nemotron 3 Ultra while OpenRouter's daily quota and Gemini were spent and Groq refused the conversation: Pi retried three times within 15 seconds, all inside NVIDIA's one-minute rest. NVIDIA's free endpoints said 429 at one and at five requests a minute and state no limits in their headers, so no pace computed ahead avoids it; they take requests again within a minute. So when every provider failed or rests and one comes back within a minute, the router waits for it (abortable, not held against the retry budget) instead of answering 503. Where a provider does state its limits, the router heeds them before a 429: Groq's `x-ratelimit-remaining-requests` and `-reset-requests`, OpenRouter's `x-ratelimit-remaining` and `-reset`, and Groq's tokens a minute (8000 on a free key), a request bigger than which isn't sent there. Groq refuses `reasoning_content` in earlier answers (400), which Pi sends back from models that write it, so Groq's requests go without it.

A fix turn that ends in an error is checked all the same and counts as one of the three: what it changed stays, and the check, not the turn's ending, says whether the game works.

### People connect agents to their own accounts through ACP sign-in (2026-12-15)

Free models come from the person's own provider account, not from keys OpenStage pools or from a free router: the person connects an agent (OpenCode, Kilo, Gemini CLI, GitHub Copilot and the other agents in the ACP registry) and its free models run on their account. `omg chat connect <agent>` uses the agent's own ACP sign-in: OpenStage reads `authMethods` at `initialize`, calls `authenticate` with the first method the agent handles itself (it opens its OAuth page in the browser), and asks `auth/status` for the state. The tokens stay with the agent; OpenStage keeps only the account's label, never its email. Terminal-only methods are not run: the agent's terminal command is shown instead, since running an interactive login needs a terminal the engine doesn't have. Claude Code and Codex keep their own `claude auth login` and `codex login`: a subscription's OAuth is used only through the vendor's own program.

### No free router: free models come from the agent the person connects (2026-12-15)

OpenStage Engine, the router that answered `tibum-free` from the person's free keys (Gemini, Groq, OpenRouter, NVIDIA, Z.ai), is gone, and so are the NVIDIA and Z.ai keys it added and the onboarding's free-keys step. Free models now come from the person's own account in an agent they connect (OpenCode's and Kilo's free models, Gemini CLI's free tier), which keeps each provider's limits and terms with the provider's own program instead of OpenStage juggling five quotas: the router spent most of its time resting rate-limited providers. The onboarding's second step starts with the person's agent: Claude Code and Codex first, then the open agents, each ready, to connect, to sign in in a terminal, or to install. Pi stays, on a provider's key.

## AI comes in three kinds, and one page shows them

Coding agents (Claude Code, Codex, OpenCode and the plugins' ACP agents),
cloud providers (a key) and model runtimes on this computer (Ollama, LM
Studio, vLLM, llama.cpp) work differently, so they stay three things rather
than one generic "model" setting. Agents keep their own sign-in, sessions and
tools: OpenStage asks the program whether it is signed in and never reads its
credentials, and signing in to Claude Code or Codex is not an API key for
their company. Providers stay keys in the system keychain.

Runtimes are found by asking each one's own API on its usual local address
(`/api/tags` and `/api/show` for Ollama, `/api/v0/models` for LM Studio,
`/v1/models` and its `owned_by` for vLLM and llama.cpp), never by reading
their files or model folders, and without the proxy setting, which is for the
internet. Using one adds it as a custom provider with no key, so nothing new
carries it to chats: Pi already speaks every OpenAI-compatible service, and an
agent with models of its own keeps them. A model is said to lack tools or
vision only when its runtime says so; unknown stays unknown. Models that only
make embeddings, or that the runtime says take no tool calls, are left out by
default and the list says why, so nobody finds out in a chat that the model
can't change a game's files. Size is compared with this computer's memory as
a warning, not a block. Starting is offered only where the runtime starts
without naming a model (Ollama's `serve`, LM Studio's `lms server start`).

Settings → AI → Overview gathers the three from the entries that already list
them (`agents`, `providers`, `local_models`) and keeps no state of its own; a
provider is tested by listing its models with its key, which costs nothing. A
new runtime is a row in `providers/local.ts`; a new agent stays a plugin.

## Runtime compliance is read from the code, and the check asks for it

Agents were told everything in their instructions and the OpenStage Skill
(models from the libraries, no shapes drawn in code, the SDK for networking),
and the weaker models still built a dog from boxes and spheres: a prompt is
advice a model may not follow, and nothing looked at how a game was made, only
whether it played. So the code itself is checked, by `project/compliance.ts`,
with no model: the same measure for every agent and provider, cheap enough to
run after every turn, and with nothing to learn beforehand.

Each rule names a substitution that is wrong in OpenStage, not a style: a
second three.js from a CDN beside the vendored one (models loaded by one don't
show in the other), models in the project no code loads, characters built from
primitive shapes while no model is loaded, 2D art drawn as shapes while no
picture is loaded, networking of the game's own instead of the SDK, and art
hotlinked from other sites. Each says the OpenStage way and its command, and
the fix message lists the project's models with their clips, so a model that
didn't know they were there is told. Floors, walls and effects stay shapes:
planes are not counted and the thresholds leave a few primitives alone.

Creativity keeps a way out: a choice made on purpose is written in
`GAME_PLAN.md` as `Deliberate: <rule> — why`, and the rule is skipped, so the
reason is kept with the game rather than argued again each turn. Findings join
the existing check after each turn as `compliance` problems, so they get its
three fixes at most and nothing more; `omg check` runs the same check for an
agent before it codes. The three.js template says its cube and spheres are
placeholders, since a model copies the template it starts from. A new rule is
a row in `RULES`.

## A prompt optimizer turns the first idea into a game spec (2026-12-16)

A game's first message is often a line ("a ninja game"), and the builder then
spends its turn guessing. With `chat_send --optimize` (on by default in the
new-game dialog, `Optimize idea`), OpenStage first has the idea worked into a
game spec: concept, loop, controls, world, progression, look, interface, in
proportion to the idea, keeping every decision the person made and listing
the ones it took. The builder gets the person's words with the spec as its main
reference (their words win where they differ), the spec is written to
`GAME_SPEC.md` so it stays the reference in later turns, and the chat shows it
as a `spec` item.

The optimizer is a role, not a model or a service: it runs on the agent and
model the person chose for the chat, so it costs what a turn costs, works with
every agent, and needs no key of its own. It runs in a session of its own
(`Chats.consult`): the drivers take a `brief` that replaces OpenStage's
instructions, with no OpenStage MCP server, no `omg` allowance and, where the
agent can, no tools (Claude Code `--tools ""`, Pi `--no-tools`, Codex
read-only, every confirm answered no), in a folder outside the project. So it
can't touch the game, and the builder's session never sees its instructions.
`answerOnce` was not reused: it uses each agent's cheapest model, and the spec
is worth the person's own.

It asks only when an answer would change the game at its root, at most three
questions with a recommended option, through the chat's own questions card, so
they are auto-answered when the person is away; picking the recommended answers
keeps the draft, other answers have it rewritten once. A failure or an answer
with no spec sends the words alone and says so; stopping while it writes ends
the turn before the agent gets anything. `omg spec` runs it on its own for
other frontends. Slash commands, plan mode, checks and Skill saves never go
through it.

## Every turn carries a project brief rebuilt from the project (2026-12-16)

What a game is used to live only in the conversation: the first request, the
spec sent with it, the decisions taken along the way. Agents summarize their
conversation once it grows (a few heavy turns of reading files and playtests
do it), a new chat in the same project starts with none of it, and a session
that can't carry on was told only the latest 30,000 characters. Each loses
first what was said first, which is what the game is; ACP agents also lost
OpenStage's own instructions, which go with a session's first message.

So the engine no longer leaves it to the agent's memory. Before each turn
(`continuity.ts`) it builds a brief from the project itself, each part kept
apart: the person's first request, verbatim; the spec (`GAME_SPEC.md`), the
main reference; the decisions that stand (`GAME_PLAN.md`'s `Deliberate:`
lines and Decisions section); the project now, read from its files (engine,
newest files, media, models with their clips, rules it breaks); how it got
here, from every chat's record: each request, what it changed according to
the files' checkpoints (an undone turn changed nothing that stays; turns gone
back over are left out), OpenStage's check, and what the agent said, marked as
its words, not proof; and what still holds (OpenStage's instructions, the
project's Skills, fitting the request into this same game). The files outrank
all of it.

It goes whole with every turn, with OpenStage's protocol (`PROTOCOL`: follow
the OpenStage Skill, check every model with `omg vision model`, play and look
at what changed, call nothing done that wasn't seen working). It was first
sent whole only when the session might lack it (new, summarized, spec
changed, every six turns) and as one line between; the person asked for all
of it on every request, so nothing depends on guessing what a session still
holds. The cost stays bounded: requests past the latest twelve are counted,
not listed, and the spec is capped. Every turn also has an ACP agent say its
instructions again (`UserMessage.reinstruct`); a `/` command goes without it,
since what follows one is its arguments. Records are read again only when a
chat's file changed. A handoff that must cut the conversation keeps the first
request and cuts the middle.

No agent's own memory feature is used: the brief is plain text after the
message, so it works the same with every agent and model.

### OpenStage Visual Intelligence: an independent eye that checks frames against the request

OpenStage's check measured whether a game runs, loads and moves, but not
whether it is what the person asked for: a black dog where a caramel one was
asked for passed. The check now also has the playtest's frames (the first
screen, mid-move, mid-jump, the end) looked at by a model that sees, with
the project's first request, `GAME_SPEC.md`, the turn's request and what the
runtime measured (errors, failed loads, Look lines, the page's own UI cut
off by the window or overlapping, the game's state). It answers in JSON:
each finding has an area (identity, model, animation, interface, render,
behaviour), what shows it, observed or inferred, severity, confidence and a
fix. Only observed, not-low findings at 60% or more become `[visual]`
problems that ask the agent for a fix; the rest are shown to the person.
Findings carry stable ids, so the next look says which were fixed and the
"stayed" detection compares them by key, not by wording.

Who looks is chosen, never assumed, and since 2026-12-17 it is first
OpenStage's own model (next section): a model chosen in `vision.model`
(`<runtime>/<model>`) when it runs; else OpenStage's own when it is ready;
else, while it installs or on a computer below the minimum, a vision model
another runtime runs here (its runtime must list `vision` for it, as
Ollama's `/api/show` does); else the chat's agent when its driver knows the
model reads pictures (`AgentDriver.sees`: Claude Code and Codex on their own
accounts, not a relayed model); else nobody, said plainly with why (still
installing, the install failed, too little memory). `omg vision status` and
`omg vision inspect [--expect] [--screenshots]` give the same to any
frontend and to agents that can't see.

### Visual Intelligence is mandatory: OpenStage installs, checks and runs its own vision model

Every game OpenStage makes is looked at, whatever agent, provider or model
builds it. It no longer depends on the main model seeing, on Ollama, or on
the person knowing what to install, so `vision.inspect` and `vision.engine`
are gone (old stored values are ignored); settings choose only how much it
may use (`vision.performance`: light, balanced, quality) and which model
(`vision.model`: one of OpenStage's, or another runtime's).

- Runtime: llama.cpp's official `llama-server` release build for this
  platform (pinned build, size and SHA-256), unpacked into
  `<home>/vision/runtime/`, never installed system-wide and never touching
  the person's Ollama. It listens on 127.0.0.1 on a free port with a random
  `--api-key` per start, starts when something needs to look and stops after
  10 idle minutes and with the engine. No new dependency: `extractTarGz`
  reads its .zip on Windows and keeps its shared libraries' version links
  (each only to a file beside it).
- Models: Qwen3-VL GGUFs (Apache-2.0) pinned to a Hugging Face revision with
  size and SHA-256: 8B from 24 GB of memory with a GPU, 4B from 12 GB with a
  GPU, 2B from 6 GB, on the GPU or the CPU. Measured on an M1 with 8 GB
  (llama.cpp b13413, CPU): Qwen3-VL 2B named both test pictures, about 4–5 s
  a picture, ~1.1 GB resident; SmolVLM2 500M answered "Red." and "Square."
  for a red circle and a blue square, so it is not offered. Below 6 GB, and
  on Intel Macs (llama.cpp ships no build), the minimum isn't met: the
  agent looks when its model sees, and settings say so. `omg vision
  benchmark` keeps measurements in `<home>/vision/benchmarks.json` to move
  these thresholds from data rather than guesses.
- Install: in the background a few seconds after the engine's first start,
  with progress in `omg vision status` and the settings; the app stays
  usable. Downloads resume (`Range`) and are checked by size and SHA-256
  before use; there must be room on the disk first.
- Ready only when it sees: OpenStage draws two pictures (a red circle, a
  blue square) and the model must name both. On the GPU first; when that
  crashes or fails (Metal asserts on this M1 with every build tried) on the
  CPU, and a model that needs a GPU is swapped for the CPU's. Only then is
  `<home>/vision/state.json` written; an update keeps the old model until
  the new one passes, then removes it.
- Updates: a catalog version or a different plan (performance, model,
  memory) installs again by itself. `omg vision setup` installs, repairs or
  updates now; `OMG_VISION_SOURCE` points to a mirror's catalog (networks
  that can't reach GitHub or Hugging Face, and tests), and `off` turns it
  off for tests and scripts only, which never download it.

### Every model checked by eye before it is used; more frames, aim and fire, and frame rate in the check

Agents placed library models without looking: a model lying down, facing
away, centimetres for metres, or simply not the thing asked for. `omg vision
model <file> --expect` draws a .glb from four sides and in its clips (`omg
model look`), measures it (`describeModel`: size, whether it stands on the
ground, an origin off its centre, triangles, materials and colours, clips),
and has the visual inspector hold the picture against what it must be and the
project's request. Without anyone to look it still returns the measures and
the picture. OpenStage's check runs it by itself on every .glb a turn added
or changed, and again on those a fix was asked for, so a fix that changed
nothing is told it stayed. `omg assets get` points to it for every model.

The check's playtest now also looks around with the mouse (`move <x> <y>`, a
new step) and clicks, with a frame as it fires: a floating first-person
weapon shows there. The frame probe that measured fps and stalls only under
WebKit runs in every playtest, and its numbers, and the three.js scene's
node positions, go to the inspector as facts.

### Sketchfab: asked for on the first run and once a game has an idea

Sketchfab's library is far wider than the open ones, and needs the person's
own token. The first run has a step for it, recommended and skippable; a chat
whose game has an idea shows the same form until it is set or closed. The
token goes through `omg assets key sketchfab`, which now checks it with
Sketchfab's own API (`/v3/me`) before keeping it in the keychain, so a token
copied wrong fails there and not at the first download. With a token, model
searches list Sketchfab first.

### The whole asset library, and library keys from the environment

Agents searched and took what came first from whichever library answered, without knowing what else was there.
`omg assets libraries` lists every library OpenStage searches, what each is best for, its license and whether it
is on here, and the OpenStage Skill has agents read it at a game's start and bring the best of several libraries
to `omg assets look` before choosing. A library key can also come from the engine's environment
(`OMG_ASSETS_POLYPIZZA_KEY`, `OMG_ASSETS_SKETCHFAB_KEY`), which `bun run dev` reads from `.env`, so a developer's
key works without the settings; one kept with `omg assets key` wins, and `omg assets key` says where a key comes
from. Tests clear both.

### The install is named OpenStage

Decided 2026-12-21, before the first public release, while only the maintainer's own computer had the old names: the
macOS bundle is `OpenStage.app` (identifier `space.openstage.desktop`, from the openstage.space domain), the Windows
product, install folder and setup file are OpenStage, the second command name is `openstage` (beside `omg`), the
engine's home is `~/.openstage`, and the keychain service is OpenStage. Each has a `compat:` path from the old name:
`~/.tibum` stays in use while `~/.openstage` doesn't exist (moving it is `omg stop`, then a rename), a secret under the
old keychain service moves over the first time it is read, and the installers remove the old app, shortcut and
`tibum` link of their own. Releases and updates come from this repository's GitHub Releases only: the old mirror on
`updates.tibum.app` belonged to the project OpenStage forked. Kept on purpose, since changing them breaks games and
agents already made: the project format (`.tibum/`, `tibum.json`), the game SDK and plugin packages (`@tibum/...`),
globals games read (`window.__TIBUM_*`), and the MCP server name agents call (`tibum`).

### A desktop app for Mac and Windows; the browser page stays

OpenStage ships as a desktop app (macOS and Windows, the Tauri shell in `apps/desktop`), not as a site people open.
The work happens on the person's computer: their agents (Claude Code, Codex…) run there with their own accounts, the
game's files and the vision model live there, and playtests drive a local browser. A page on the web can't start
those programs or read those files, so "OpenStage in the browser" still needs the engine installed; then the app is
the simpler way to get it: one download, updates, a tray icon, keys in the system keychain, and one window instead of
a terminal plus a tab. The engine keeps serving the same web UI on localhost (`omg open`, phones on the LAN, Linux,
contributors running `bun run dev`), since the shell only shows that page: both come from one build, so the choice
adds no second product. A hosted OpenStage that runs agents in the cloud would be a separate product with its own
costs and is not planned.

### Each game at its own address

A shared game played only inside OpenStage: Supabase serves no web pages, so its `playUrl` was a zip. Now each
published game is at `https://<name>.openstage.space`, for anyone with a browser. One Cloudflare Worker
(`cloudflare/sites`) on the route `*.openstage.space/*` serves them all, never one per game. Custom Domains take no
wildcard, but routes do, and a proxied wildcard DNS record makes every name reach it; the zone's Universal SSL covers
the first-level wildcard. The apex and `www` stay free for a site of their own. The files live in the existing
private R2 bucket under `sites/<game id>/<version id>/`, with no public address. The Worker reads only the folder of
the version the database names (`game_site`, a public security-definer function that tells nothing else), so a path
can't reach another game's files. The Free plan gives a Worker 10 ms of CPU, too little to unzip a
game, so the files come as they are (see "Published games go straight to R2"), and the cloud function removes the
version before the last. A game's `name` becomes
its subdomain, made from its title at the first publish (`ninja-run`, `ninja-run-2`…), and an old name redirects.
Files keep one address across versions, so browsers revalidate (the version id is in the ETag) instead of keeping
them; which version a name serves is cached for 30 s at the edge, so an update or `omg share site --no-online` shows
within that. Sharing a static game now also takes the files in `.tibum/media/` its code names (models from the
libraries live there), which it left behind.

### Home welcomes with OpenStage's voxel world

Home opens on OpenStage's stage: a greeting by the hour, what OpenStage does
in a line, and a field for the idea (with three ideas to click) that opens the
new project dialog with the idea already in it (`openNewGame({ text })`). Beside
it, one fixed composition scaled to fit, back to front: hazy mountains and far
islands, a spotlight, a stage floor with a pixel grid, the floating island,
and the mascot and a flag at the front edge. Composed rather than scattered so
the pieces read as one place. The kinds' pictures (Home's cards and the new
project dialog's head) are voxel pieces on small pedestals of the same floor.
With no projects yet, three steps (describe, the agent builds, play and refine)
take the recent projects' place. The art is transparent WebP, 12–63 KB each,
in `home-art/`. Only the island and the sparks move, and nothing moves under
reduced motion. Icons, type and sections are as they were.

### OpenStage's own cloud on Supabase

Sign-in, the community and project sync run on OpenStage's own Supabase project
(`scripts/openstage-cloud.ts` gives the defaults `bun run dev` and packages use).
Its schema is in `supabase/migrations`, and the publish v1 API the engine already
speaks is one Edge Function, `supabase/functions/cloud`. The function and the
engine call Supabase with the person's own token and the publishable key only:
no service key ships or runs anywhere, and row level security decides what each
person reads and writes. The few writes users mustn't make directly (a project's
head, view counts, a game's publisher) go through `security definer` functions
and triggers. Tibum's paid model relay and 3D generation aren't part of it: on
this cloud those say they are unavailable.

### Local-first projects; linking, syncing and publishing are three choices

A project is a folder and needs no account. `omg sync link` makes it the
signed-in account's (private, its files stay here), `omg sync on` keeps its
files in the cloud for the person's other computers, and `omg share publish`
alone puts a game in the community; none of them implies another. What sync
knows is in the project's `.tibum/sync/`, which exports and sync leave out.

Each sync compares three manifests: the base (last agreed), this computer and
the cloud's head. One-sided changes move, changes to different files merge,
and the same file changed differently on both sides is a conflict that waits
for `omg sync resolve mine|cloud`, with nothing replaced meanwhile. The head
moves only from where it is (compare-and-set in `push_project_revision`), so
two computers can't overwrite each other; every revision is kept, and a past one
comes back as its own folder (`omg sync get <id> --revision <n>`). Resolving
with the cloud's version copies this computer's to `.tibum/sync/kept/` first.
Files are stored once by SHA-256 in the person's own folder of a private bucket,
checked again when downloaded. A link remembers its account: signed out or as
another account, the project isn't synced and nothing of it goes to that
account. Signing out, going offline or unlinking never touches a project's files.

### Email sign-in also works from the emailed link

Without custom SMTP Supabase sends its own email template, which has a link and
no code. `omg account login <email>` now asks for a PKCE link back to this
engine's `/auth/callback/<id>`, so opening the email on the same computer signs
in, traded with this engine's verifier; the typed code still works once a
template with `{{ .Token }}` is set.

### Community games from OpenStage's cloud play from the engine

Supabase Storage serves HTML as text, so a published version is kept as its
zip and its `playUrl` is that zip. The engine turns it into
`/community-play/<game>/<version>/index.html`, downloading the public zip once
into `<home>/cache/community/` and serving its files with a sandbox CSP
without `allow-same-origin`, so a game can't reach the engine's API as the
person. Only the configured cloud's public `games` bucket is read, by ids.

## Remixes: an independent copy of a published project, briefed to its agent

A creator chooses, when publishing (`omg share publish --remix on --license …`) or later (`omg share edit --remix`),
whether others may remix the game; off is the default. With remixes on, each version also uploads the project's own
files to the private `game-sources` bucket: what `omg export` takes, minus `.tibum/chats/` (the creator's
conversations stay theirs) and `.tibum/remix.json`, plus a generated `.tibum/remix/HISTORY.md` with each creator's
requests, newest first. Only signed-in people get a ten-minute link to the current version's files, and only while
the game is listed with remixes on (`can_read_game_source`, `start_game_remix`).

`omg remix <game>` downloads them, checks size and SHA-256, unpacks into a staging folder beside the target and
renames it into place, so a failed copy leaves nothing behind and never writes over a folder with something in it.
The copy drops the original's share and sync state and records its origin in `.tibum/remix.json`. It is the
person's own project: nothing links it back, so later versions of the original never change it, and the original
being deleted or unpublished doesn't break it. Pulling upstream changes is left for later, on purpose.

A plain file copy would leave the agent starting from nothing, so the remix is briefed: every turn's project brief
starts with "This game is a remix" (whose game, the chain of creators, license, `HISTORY.md`, and to build on the
game rather than restart it, keeping credits). The prompt optimizer, given a project that already has
`GAME_SPEC.md`, writes the updated spec instead of a new game's.

Lineage lives in the cloud's `games.lineage`, set by a trigger when a remix is published (the origin must be the
person's own or listed with remixes on, and the version must be that game's) and immutable afterwards; when the
origin goes, only `remixed_from_game` becomes null, so authorship is still shown. A remix whose origin can't be named
any more publishes without the link and says so. Licenses are a fixed list (all rights reserved, CC BY, CC BY-SA,
CC BY-NC, CC0, MIT); assets from libraries keep their own, recorded in `CREDITS.md`.

## The cloud function checks sign-ins itself, against the project's signing keys

Publishing asked to sign in again after every sign-in. The `cloud` function
asked Auth over HTTP who the caller was (`auth.getUser`), and from inside the
function that call got an HTML page back, not the user, with the legacy anon
key and with the publishable one alike; the same call from outside worked.
The project signs its tokens with an asymmetric key (ES256) whose public half
is at `/auth/v1/.well-known/jwks.json`, so the function now verifies the token
there with `jose` (issuer and audience checked), as Supabase advises. A session
signed out elsewhere stays good until its token expires, an hour at most.

- The function speaks to the database with the publishable key
  (`OPENSTAGE_PUBLISHABLE_KEY`, a function secret; the runtime's own list,
  then the legacy anon key, only when it isn't set) and the caller's token,
  so row level security still decides what each person may do.
- It is deployed with `verify_jwt` off: it answers its own JSON 401, which the
  engine reads as "refresh the sign-in". A redeploy through some tools turns
  `verify_jwt` back on; set it off again.
- Why a sign-in was refused goes to the function's log, never the token.

## Storage policies name the object's path as `objects.name`

Publishing failed with "new row violates row-level security policy". The
policies on `storage.objects` for the `games` and `game-sources` buckets
checked the folder against `public.games` in a subquery that said `name`,
and `games` has a `name` column of its own: Postgres took the game's name,
the folder never matched, and every upload was refused. Migration
`20261218010000_openstage_storage_policy_names.sql` says `objects.name`.
A policy with a subquery qualifies every column of the outer row.

## Pictures for a local vision model are scaled to fit its context

OpenStage's own vision model runs with an 8192-token context
(`LOCAL_CONTEXT_TOKENS`), and a few full-size screenshots outgrew it, so
nobody looked. `askLocal` now keeps 2048 tokens for the answer
(`max_tokens`), counts the text, and scales each picture down, keeping its
shape, so that all of it fits (about one token per 28 × 28 pixels, which
overcounts Qwen3-VL's 32 × 32). The context isn't raised instead: on an
8 GB computer the larger cache costs memory the game and the agent need.

## Game files are readable through the storage API when the game is listed

Covers never showed in the community. Keeping a cover (`upload` with
upsert) and finding it (`list`) both read `storage.objects`, and the
`games` bucket had no policy to read by: a public bucket serves files at
their URL without one, but its API doesn't. Migration
`20261218020000_openstage_game_files_readable.sql` lets anyone read a
listed game's files and a publisher their own, so an unlisted game's id
isn't given away. The cloud function now keeps the zip's cover whenever the
version has none yet, so publishing the same zip again repairs it, and logs
why when keeping it fails.

## A game is finished by a list, not by the agent's feeling

Agents, strong ones too, handed over the first version that ran, or asked
"is this good enough?" with half the game missing. The Skill's cycle ended at
a run without errors, which a bare prototype passes, and nothing said what a
whole game is.

- The Skill now has the agent write `Done when` in `GAME_PLAN.md` before any
  code, tick a line only with a playtest's proof, and make two polish passes
  after the last. It may stop early only for what the person alone can decide,
  for what fails after three different attempts, or when asked for less.
- The protocol given with every turn says it too (`PROTOCOL`, rule 5), since
  a long chat loses the Skill first.
- A change to an existing game is held to that change, so a small request
  doesn't set off a rebuild.
- Instructions alone don't hold, so the check after each turn reads the list
  (`openLines`): once nothing blocks the game, open lines send the agent back,
  at most six rounds, each with three fixes of its own. It ends sooner when a
  round closes no line, a turn ends in an error, or the person stops it.
- It applies only when the work touched `GAME_PLAN.md`, so a small change to a
  game with old open lines isn't sent off to finish it. A new game made to a
  spec with no list is asked to write one.
- `Blocked: <why>` on a line is the way out, kept with the game. The engine
  believes a tick: it checks that the list is closed, not each line's proof.

## A new game starts empty, and its place shows the work (2026-12-20)

A person asked for their game and first saw another: a web project was made
from a starter template, so its sample played in the Game tab until the
agent's first turn ended.

- `--kind web`, which the app makes, starts with no game, as the other kinds
  did; AGENTS.md tells the agent so. What it needed from a template was only
  the library: `omg project library phaser|three` puts that in `vendor/` alone.
- The app no longer offers samples: the "Start with" row, the plugins'
  template cards and Home's examples are gone; later, templates and
  examples went altogether (next decisions).
- While the first version is made, the Game tab shows a small world that
  builds itself (`building-world.ts`). What moves it is the chat's own steps
  (`building-progress.ts`): planning, art, code, testing. Within a stage it
  slows rather than finish, and no percentage is shown, since nobody knows one.
- It stays until the turn ends, also after a reload, because a half-written
  page is worse than none; "See it as it is" shows the page before that.
- Drawn on a canvas at 40 frames a second with no library. With reduced
  motion each stage is a still picture.
- Every word in it is the agent's: what it is doing now, its last four steps
  (present while running, past once done), and the first line it last said.
  No "almost there" or timed message, since nothing knows how far it is.
  A small pixel robot carries each block, on frames swapped like a GIF's.


## OpenStage has no templates (2026-12-21)

The starter templates are removed: the engine's (canvas, phaser, three), the
plugins' (`blender/three`, `godot/2d`, `tiled/phaser`), `omg templates`,
`omg new --template`, the manifest's `templates` field and the Plugins page's
template rows. A game is made for what the person asks, so a sample to change
only got in the way (the decision above), and keeping them meant keeping their
art, tests and docs for something the app no longer offered.

- `omg new` makes a `--kind web` project unless asked for another kind, an
  example or `--from`.
- The libraries stay: `packages/engine/src/project/libraries.ts` lists
  Phaser's and three.js's files, which `omg project library`, the scene editor
  and character previews use, and the package carries them under
  `libraries/`. The scene runtime `tibum-scene.js` lives beside
  `scene/module.ts`.
- A plugin's manifest may still name `templates`: unknown fields are ignored,
  so older plugins load; the folder is just not offered. The `templates`
  category is gone the same way.
- The Blender robot (`hero.glb`) stays as a test fixture in `test/fixtures/`
  for the screenshots and previews that need a model.

## The cloud is private and says so; Publish makes a game public (2026-12-20)

"Só aqui" ("Only here") read as a setting with no clear opposite, and people looked in it for a way to make
a game public.

- The title bar names where the project is: Not in the cloud, Cloud paused, In the cloud, and the states
  that need something done. The dialog opens on that state, then shows this computer and the account's
  cloud side by side, then who sees it: private, with a button to Publish, which is what makes a game
  public. Undoing (history, turning sync off, unlinking) sits quietly on the left of its footer.
- The title bar's state follows what the dialog reads and does at once, not when it closes.

## Multiplayer is shown as coming (2026-12-20)

The new project dialog lists Multiplayer, for online games with rooms, as a kind marked "Soon" that can't be
picked. It becomes a kind when its template and room setup are ready; nothing else changes until then.

## The community says what made a game (2026-12-20)

Each chat turn records its agent and model (`usage` items). Publishing reads them from the project's chats,
each pair once in the order first used, at most eight, and sends them with the version
(`game_deployments.built_with`). The community shows them as badges, "opencode/big-pickle" or
"claude/opus-5-5" (the agent, then its model without the agent's name twice), labelled by the engine so every
frontend says the same. Only agent and model ids leave the computer, never the chats.

## Skills chosen for the game

Games came out with parts done from memory: a first-person gun floating with no hands, characters running
into walls, cars whose wheels hang in the air. Know-how for each part helps, but one Skill with all of it, or
every Skill in every chat, costs attention on every step and drowns small models. So the install has a library
of contextual Skills, one part of a game each, and a Context Analyzer picks the ones a game needs before each
turn. It is a model, not keywords: "run along walls and jump between roofs" is parkour with no word in common,
and "tower" is not tower defense. It runs as a separate session of the chat's own agent and model, like the
prompt optimizer, so it works with whatever provider the person uses and stays apart from the optimizer (one
writes the spec, the other picks Skills from it). Its JSON is only advice: the engine resolves needs,
conflicts and the budget (8 given; the rest named, to read on demand), keeps what was picked so a small change
keeps the pick, and records changes, so a game grows into new Skills without reloading all of them. The
person's choices win over the analyzer's. When the analysis fails, the pick before stays and the turn goes on.
Needs the library lacks are looked up in the Skills market and named to the builder, which adds one only if it
fits (find-skills says how): OpenStage doesn't install third-party Skills on its own, since they become part of
the project and run with the agent's rights. The Skills claim only what the runtime has: three.js core and the vendored addons, Phaser's Arcade and Matter,
OpenStage's commands; no physics engine or controls addon is assumed, and what the runtime lacks is said.

## Agents find Skills themselves

The Skills market holds Skills written for making games (genres, art styles, game feel, engines, testing,
publishing), and a game made with the one for its genre is better than one made from memory. Agents did not
look: the market was only a page for people. So `omg skill market --query` searches it (best first, by words
in English, since that is what the Skills say), and OpenStage brings a second built-in Skill, `find-skills`,
beside its own: every folder under `skills/` in the install is built in. It says when to look (once a game's
spec is clear, before a big new part, when a style or game is named), to add at most a few and to this
project only, from the signed market only, and that OpenStage's Skill wins where they disagree. The OpenStage
Skill's cycle points to it at step 3. A Skill added mid-chat is read with `omg skill show`, since agents get
the Skills of a chat when it starts.

The market's host, key id and signed text (`skills.ohmygame.ai`, `ohmygame-skills-1`,
`ohmygame-skill-release:2`) are the market's, not this app's name: the rebrand had renamed them, every
signature failed and the market looked empty. They stay as the market publishes them.


## A playtest checks the physics

Games made by agents walked through walls, fell through floors at a low frame rate and left models half sunk in
the ground, and nothing measured it: screenshots rarely show it and the game's state only says where the player
is. So a game lists its collision boxes in `window.__TIBUM_BODIES__` (`{ name, box, moving? }`, 2D or 3D, in its
own units; `moving` for the player, enemies, falling items and projectiles, the rest solid), and `omg play`
compares every moving box with every solid one each animation frame, in the page, from load to the last step.
Going in deeper than a fifth of the body's size, or from one side of a solid to the other between two frames, is
reported with the names the game gave, how far and when (`Physics:`); a move across the level in one frame
(four times the two sizes or more) is a respawn, not a tunnel. Problems are `gameplay` problems of the after-turn
check, and a game whose player has a place but lists no bodies is asked for them, like a game with no state.
Boxes the game already uses for collision are listed, not new ones, so the check sees what the game does. The
OpenStage Skill says how to build collision that holds (the engine's colliders, one axis at a time, a fixed
step, sweeps for fast things, bodies the size of what is seen, models standing by their box's bottom) and how to
list the boxes in Phaser and three.js.

## One copy of Colyseus, and plugins keep their network on newer Node (2026-12-21)

- `@colyseus/core` and `@colyseus/ws-transport` name each other as peers. Bun's
  isolated install broke the cycle with a second copy of the core under the
  transport, so rooms made over HTTP were in one matchmaker and players joined
  through the other's ("seat reservation expired"); the package bundle carried
  both. The patch in `patches/` and the core's entry in `bun.lock` drop the
  core's optional peer on the transport, which the game service always passes
  itself, so both resolve to one core. Check with `readlink -f` on
  `packages/game-server/node_modules/@colyseus/core` and on the transport's
  `../core` after an install that changes Colyseus.
- Node 25 made `--permission` block the network unless `--allow-net` is given.
  A plugin's sandbox limits its files, not its network (docs/plugins.md), so the
  runner passes `--allow-net` where Node has it; the app's own Node 24 has none.

## Services OpenStage doesn't run (2026-12-21)

The fork kept addresses of services only upstream ran (`*.tibum.app`, `tibumhq`),
which don't exist. What each became:

- Example games: removed (`omg examples`, `--example`, `example play`).
- Plugin index: off unless `plugins.url` is set, with no built-in key
  (`OMG_PLUGINS_KEYS`); `plugins/market.json` is empty, so every plugin in
  `plugins/` comes with the app.
- Game service for shared games (cloud saves, online rooms, leaderboards, game
  sign-in): none by default (`games.url`); they work in the preview, on this
  computer's service.
- Skills market: stays on `skills.ohmygame.ai`, which runs, signs what it lists
  and is read again only when stale; offline the last index read serves, and
  `skills.url off` turns it off.
- OpenStage's own cloud is Supabase (`scripts/openstage-cloud.ts`): sign-in,
  sync, publishing and the community. Its tables all have row level security,
  so the publishable key in the app lets a person act only as themselves.

## No paid model relay (2026-12-21)

The engine's gateway (`/gateway/v1`), the `tibum/` chat and media models, Pi's
OpenStage provider, `omg claude` and `omg codex`, and Settings' plans, checkout,
billing, usage and daily 3D quota pages were upstream's paid service: they
traded the sign-in for a relay key at `api.tibum.app`, which OpenStage doesn't
run, so they never worked and their pages showed errors. They are removed, not
kept dormant: an open-source studio runs on the person's own agent sign-in and
provider keys. The OpenStage account stays for sync, publishing and the
community. A relay of our own would come back as a provider plugin, not engine
code.

## Sign-in emails through our own SMTP (2026-12-21)

Supabase's built-in mailer sends two emails an hour for the whole project, so
sign-in by email stopped at the third person. The project sends through Resend's
SMTP from `no-reply@openstage.space` (DKIM and SPF on the domain), at 30 emails
an hour. The templates, kept in `supabase/templates/`, put the code first: the
app signs in with the code, and the link only works on the computer that asked.


## Email-only sign-in, for now (2026-12-21)

The OpenStage account signs in by emailed code only. Google and GitHub sign-in
through the account service are off, in the app and in the Supabase project
(`external_google_enabled` false; its client id stays, so it can come back),
until a browser sign-in is worth the setup and review it needs. Publishing
Skills and plugins still signs in to GitHub itself (`github/account.ts`), which
the account service doesn't take part in.

## Sign-in emails carry only the code (2026-12-21)

The emailed link led to this computer's engine (`http://127.0.0.1:<port>/auth/callback/…`),
so it failed on a phone, on another computer, or once the engine had
restarted, and an email sent without the engine's address fell back to the
project's site URL, `http://127.0.0.1`. The app asks for the code anyway; the
link, the engine's callback route and its PKCE exchange are gone, and the
templates in `supabase/templates/` show the code alone.

## A new install points at OpenCode, not at signing in (2026-12-21)

With the paid relay gone (see "No paid model relay"), the texts that still said
"sign in to OpenStage to use its models" sent a person who had just installed
OpenStage to an account that gives no models, and the first screen's main
button did the same. Those texts and `omg doctor`'s fix now name what works with
nothing paid: OpenCode with its free models (its install command, shown on its page in
Settings → Agents, where the main button goes), a local
model, or a provider's key. An
agent's install command may differ on Windows (`"windows"` in a plugin's
`install`), because a `curl … | bash` can't run there: OpenCode's install script
needs a Unix shell, so Windows gets its npm package, and the Antigravity CLI
its own `install.ps1`. The release check (`.github/workflows/release-check.yml`)
installs each published release on Windows and both Macs the README's ways.

## Published games go straight to R2 (2026-12-22)

Games with models from the open libraries often pass 50 MB, and none of those
could be published: the cloud function read the whole zip into memory and kept
it in Supabase's storage, which takes 50 MB a file on the free plan (the app
said 100 MB). Now the engine sends the game's files one by one to the private
R2 bucket, and the cloud never handles their bytes. `POST …/versions` takes the
list of files (path, bytes, SHA-256), whose digest names the version, and gives
a ticket; `POST …/versions/<id>/publish` checks in R2 that every file is there,
whole and with nothing beside it, and only then makes the version current. So a
broken upload never shows, and publishing again picks it up.

- **The sites Worker takes the uploads** (`upload.openstage.space`), rather than
  R2 links signed for each file: one HMAC ticket covers a version of thousands
  of files, for two hours, and writes under that version's folder alone. The
  function and the Worker share `UPLOAD_SECRET` and one file
  (`supabase/functions/_shared/upload-ticket.ts`). Cloudflare takes 100 MB a
  request, so larger files go in 50 MB parts. The Worker only streams, which
  fits the free plan's 10 ms of CPU.
- **The community plays them at `play.openstage.space/<game>/<version>/`.** All
  games share that host, so its answers carry a CSP `sandbox` without
  `allow-same-origin`: each game runs in an origin of its own, as the zips do.
- **Limits**: 500 MB and 10,000 files a game, and 500 MB of project files for a
  remix, kept as a zip in R2 too. The bucket holds a game's current version and
  the one before.
- **OpenStage 0.1.1 and older** still send a zip of up to 50 MB, and games
  published as one still play from it. A cloud of one's own now needs R2 and the
  Worker to publish; without them it answers that publishing is off.
- Deploy in this order: the migration, `UPLOAD_SECRET` in both places, the
  Worker, the function, then a release of the engine.

A game over 20 MB also goes out lighter, on publishing and in the exported web
build (`share/shrink.ts`); the project's files never change, and `--original`
turns it off. Textures inside `.glb` models become WebP of at most 2048 pixels,
when the game's loader reads them, and large pictures become WebP at their own
size. Transparent pictures stay, because the canvas loses the colour under full
transparency and shows dark edges, and so do grey ones, which are often heights.
Three models from Sketchfab went from 40 to 36 MB, 27 to 17 and 13 to 7:
where the weight is geometry, little changes. Compressing geometry (meshopt,
Draco) needs a decoder set up in the game's own code, so it isn't done here.

## The package carries what OpenStage's own three.js pages load (2026-12-22)

Model tools and sprites run three.js in the headless browser, loading addons by
name. From source they come from `node_modules`; a package carried only the
files `omg project library` copies, so in the installed app every import of a
model asked for a file that wasn't there. The error was thrown in a Playwright
route, whose promise nobody waits for, and an unhandled rejection ends the
engine: people saw their page lose its connection. Now `PAGE_ADDONS` names the
addons, packaging follows their imports, and a test compares the list with what
the engine's source imports. What fails in the route reaches the call instead.
The release check imports and draws a model with each published release, because
only the installed app could show this.
