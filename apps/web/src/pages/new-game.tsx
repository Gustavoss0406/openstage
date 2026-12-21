// The new project dialog, as OpenStage's (new-game.tsx): every way to start a game opens it — Home's kind cards and its +, the Projects page, the project rail's +, the command menu and ⌘N. The kind's layout heads
// it (a miniature of what the kind makes, StartLayout); under the kinds, the first message with its model, @ mentions, image drop/paste, and AI-backed random ideas.
// Sending makes the project (`omg new --auto-name`, which keeps a stable numbered folder and seeds tibum.json with
// "Untitled Project" for the agent to replace in place), starts a chat there with the message, and opens it. Start
// blank makes the project without a message; Choose project starts from a game's ZIP or folder. What was typed stays
// when the dialog closes.
import { type DragEvent, type FormEvent, type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EngineCallError } from "@omg/client";
import type { ChatSummary } from "@omg/protocol";
import { navigate } from "../app.tsx";
import { handlePasteFiles } from "../clipboard.ts";
import { engine, projectClient, type Project } from "../engine.ts";
import { language, t } from "../i18n.ts";
import { ArrowUp, Box, Code, FilePlus, Film, FolderOpen, GalleryWide, Gamepad2, Globe2, Headphones, Image, Lightbulb, Play, Plus, Spinner, UsersGroupRounded, WandSparkles, X } from "../icons.ts";
import { isComposing } from "../keys.ts";
import { readPermissionChoice, sendsMessage } from "../preferences.ts";
import { pathName } from "../paths.ts";
import { projectPath, refreshProjects, useProjectsState } from "../shell.tsx";
import { Button, Dialog } from "../ui/index.ts";
import { fetchMentions, type Mention } from "./chat.tsx";
import { ComposerMenu, PromptMentionMirror, mentionMenuRows } from "./chat-composer.tsx";
import { lastModel, ModelPicker, pickerModels, useAgentModels, validSpeed, type PickerModel } from "./model-picker.tsx";
import { NewProject, readProjectsFolder, suggestFolder, useProjectsFolder } from "./projects.tsx";
import { keepChoice } from "../choices.ts";

/** What a project starts as. The kind does its work when the project is made (`omg new --kind`): the project doesn't remember it. */
export type Kind = "web" | "general" | "assets" | "plugin";
/** OpenStage's names for them, which their words are kept under. */
const WORDS: Record<Kind, string> = { web: "web-game", general: "general", assets: "asset-canvas", plugin: "plugin" };
/** The kinds a game starts as; plugins are made from Plugins › Mine. */
export const KINDS: { kind: Kind; icon: typeof Globe2 }[] = [
  { kind: "web", icon: Globe2 },
  { kind: "general", icon: Gamepad2 },
  { kind: "assets", icon: GalleryWide },
];

/** The miniature's tiles per kind, after the references' layout previews: the main one first (it takes the big cell). */
const LAYOUT_TILES: Record<Kind, (typeof Globe2)[]> = {
  web: [Globe2, Code, Play],
  general: [Gamepad2, Box, Image],
  assets: [Image, Box, Film, Headphones],
  plugin: [Code, Play],
};

/**
 * What a kind makes, drawn as a layout miniature: grey tiles with a glyph each (Home's cards).
 */
export function StartLayout({ kind }: { kind: Kind }) {
  const tiles = LAYOUT_TILES[kind];
  return (
    <span className={`start-layout start-layout-${kind}`} aria-hidden="true">
      {tiles.map((Glyph, index) => (
        <span key={index} className="start-layout-tile">
          <Glyph size="md" />
        </span>
      ))}
    </span>
  );
}
export const kindName = (kind: Kind) => t(`projectType.${WORDS[kind]}`);
export const kindHint = (kind: Kind) => t(`projectTypeDescription.${WORDS[kind]}`);
/** What the chat's box asks for in a project just made of this kind. */
const kindPlaceholder = (kind: Kind) => t(`newGame.placeholder.${WORDS[kind]}`);
export const isKind = (value: string | null): value is Kind => value === "web" || value === "general" || value === "assets" || value === "plugin";

const OPEN_EVENT = "tibum:new-game";
const KIND_KEY = "tibum:new-game-kind";
/** Whether the first message goes through the prompt optimizer (`chat_send --optimize`): on unless turned off. */
export const OPTIMIZE_KEY = "tibum:new-game-optimize";

export interface NewGameRequest {
  kind?: Kind;
  /** The card opened from, so the dialog grows out of it. */
  from?: Element | null;
  start?: "import";
  /** What to put in the message, such as an idea typed on Home. */
  text?: string;
}

interface OpenDetail {
  kind?: Kind;
  from?: DOMRect;
  start?: "import";
}

/** Opens the dialog on `kind`, else the one used last; `start: "import"` goes straight to choosing a game. */
export function openNewGame(request: NewGameRequest = {}): void {
  const from = request.from?.getBoundingClientRect();
  if (request.text !== undefined) draft = request.text;
  dispatchEvent(new CustomEvent<OpenDetail>(OPEN_EVENT, { detail: { kind: request.kind, from, start: request.start } }));
}

function rememberedKind(): Kind {
  try {
    return KINDS.find((each) => each.kind === localStorage.getItem(KIND_KEY))?.kind ?? "web";
  } catch {
    return "web";
  }
}

/** Ideas the bulb fills in when no model is available or AI generation fails, by kind. */
const IDEAS: Record<Kind, string[]> = {
  web: ["home.ideas.web.dungeon", "home.ideas.web.merge", "home.ideas.web.racing"],
  general: ["home.ideas.general.platformer", "home.ideas.general.puzzle", "home.ideas.general.towerDefense", "home.ideas.general.cards"],
  assets: ["home.ideas.assets.knight", "home.ideas.assets.forest", "home.ideas.assets.effects"],
  plugin: [],
};

/** The message being written, kept while the dialog is closed, until it is sent. */
let draft = "";

interface AgentRow {
  name: string;
  title: string;
  installed: boolean;
  default: boolean;
  hidden: boolean;
  needs?: "signIn" | "key";
  install?: { command: string; url: string; signIn: string };
  connects?: boolean;
}

/** Every ready agent's models, as a new chat's picker lists them; asked once the picker opens. */
export function useNewChatModel() {
  const [agents, setAgents] = useState<AgentRow[]>();
  const { models, load: loadLists } = useAgentModels(engine);
  const [chosen, setPicked] = useState<{ agent: string; model: string; effort?: string; speed?: string }>();
  const loadAgents = useCallback(
    () =>
      engine.run("agents", {}).then(
        (result) => setAgents((result.data as { agents: AgentRow[] }).agents),
        () => setAgents((known) => known ?? []),
      ),
    [],
  );
  useEffect(() => void loadAgents(), [loadAgents]);
  const ready = (agents ?? []).filter((each) => each.installed && !each.hidden && !each.needs);
  // The agent set for new chats, on its model chosen last, as a new chat in a project starts.
  const defaultReady = ready.find((each) => each.default)?.name ?? ready[0]?.name;
  const savedLast = chosen ? undefined : lastModel(defaultReady);
  const last = savedLast && ready.some((each) => each.name === savedLast.agent) ? savedLast : undefined;
  const picked = chosen ?? (last && { agent: last.agent, model: last.id, effort: last.effort, speed: last.speed });
  const agent = picked?.agent ?? defaultReady;
  const load = () => loadLists(ready.map(({ name }) => name));
  // The button names the model: an agent whose models were never listed here has them asked now.
  useEffect(() => {
    if (agent && !models[agent]) loadLists([agent]);
  }, [agent, models, loadLists]);
  const lists = ready.map((each) => ({ each, list: models[each.name] }));
  const loaded = lists.flatMap(({ each, list }) => (Array.isArray(list) ? pickerModels(each, list) : []));
  const pending = lists.some(({ list }) => list === "loading" || list === undefined);
  const own = agent ? models[agent] : undefined;
  const ownDefault = Array.isArray(own) ? own.find((each) => each.default)?.id : undefined;
  const title = ready.find((each) => each.name === agent)?.title ?? agent ?? "";
  const value: PickerModel | undefined = picked
    ? (loaded.find((each) => each.agent === picked.agent && each.id === picked.model) ?? { agent: picked.agent, id: picked.model, title: picked.model, group: picked.agent, groupName: title })
    : (loaded.find((each) => each.agent === agent && each.id === ownDefault) ?? (agent ? { agent, id: "", title, group: agent, groupName: title } : undefined));
  return {
    /** Still checking which agents are ready. */
    loading: agents === undefined,
    /** No agent is ready: nothing can answer the message. */
    none: agents !== undefined && !ready.length,
    agent,
    model: picked?.model,
    effort: picked?.effort,
    speed: validSpeed(value, picked?.speed),
    picker: { models: loaded.length || !pending ? loaded : undefined, failed: !loaded.length && lists.length > 0 && lists.every(({ list }) => list === "failed"), value, agents },
    /** Signs an agent in with its own sign-in page, then lists its models. */
    connect: async (name: string) => {
      await engine.run("chat_connect", { agent: name });
      await loadAgents();
      loadLists([name]);
    },
    load,
    pick: (option: PickerModel, level?: string, chosenSpeed?: string) =>
      setPicked({
        agent: option.agent,
        model: option.id,
        ...(level && level !== option.defaultEffort ? { effort: level } : {}),
        ...(chosenSpeed && chosenSpeed !== option.defaultSpeed ? { speed: chosenSpeed } : {}),
      }),
    chooseEffort: (level: string) => value && setPicked({ agent: value.agent, model: value.id || (ownDefault ?? ""), ...(level !== value.defaultEffort ? { effort: level } : {}), ...(picked?.speed ? { speed: picked.speed } : {}) }),
    chooseSpeed: (tier: string) =>
      value &&
      setPicked({
        agent: value.agent,
        model: value.id || (ownDefault ?? ""),
        ...(picked?.effort ? { effort: picked.effort } : {}),
        ...(tier !== "default" ? { speed: tier } : {}),
      }),
  };
}

/** Makes a project: plugin projects live in `<home>/plugin-projects`, games beside the others. */
async function makeProject(start: { kind: Kind } | { template: string }, projects: Project[]): Promise<{ root: string; path: string }> {
  const input = "kind" in start && start.kind === "plugin" ? { ...start, autoName: true } : { folder: suggestFolder(projects, await readProjectsFolder()), ...start, autoName: true };
  const made = (await engine.run("project_new", input)).data as { root: string };
  await refreshProjects();
  const base = projectPath({ name: pathName(made.root) });
  return { root: made.root, path: "kind" in start ? `${base}?kind=${start.kind}` : base };
}

/** Makes a project from a plugin's own template, asked for on the plugin's page, and opens it. */
export async function startFromTemplate(template: string, projects: Project[]): Promise<void> {
  const made = await makeProject({ template }, projects);
  navigate(made.path);
}

/**
 * Makes a project of `kind` with no message and opens it: Start blank, and Plugins › Mine's Create with AI. `query`:
 * what its new chat starts with (`try`: words in the box; `skill`: making a Skill).
 */
export async function startProject(kind: Kind, projects: Project[], query?: Record<string, string>): Promise<void> {
  const made = await makeProject({ kind }, projects);
  navigate(query ? `${made.path}&${new URLSearchParams(query)}` : made.path);
}

export function NewGameHost() {
  const [open, setOpen] = useState<{ kind?: Kind; from?: DOMRect }>();
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<OpenDetail>).detail;
      if (detail.start === "import") return setImporting(true);
      setOpen({ kind: detail.kind, from: detail.from });
    };
    // Leaving for another page (Settings from the model picker, say) closes it; what was typed stays.
    const close = () => setOpen(undefined);
    addEventListener(OPEN_EVENT, show);
    addEventListener("popstate", close);
    return () => {
      removeEventListener(OPEN_EVENT, show);
      removeEventListener("popstate", close);
    };
  }, []);
  if (!open && !importing) return null;
  return (
    <NewGameHostActive
      open={open}
      importing={importing}
      onKind={(kind) => {
        try {
          keepChoice(KIND_KEY, kind);
        } catch {
          // The choice still applies to this dialog.
        }
        setOpen((current) => current && { ...current, kind });
      }}
      onCloseOpen={() => setOpen(undefined)}
      onImport={() => {
        setOpen(undefined);
        setImporting(true);
      }}
      onCloseImport={() => setImporting(false)}
    />
  );
}

function NewGameHostActive({
  open,
  importing,
  onKind,
  onCloseOpen,
  onImport,
  onCloseImport,
}: {
  open?: { kind?: Kind; from?: DOMRect };
  importing: boolean;
  onKind: (kind: Kind) => void;
  onCloseOpen: () => void;
  onImport: () => void;
  onCloseImport: () => void;
}) {
  const { projects, error: projectsError, retry: retryProjects } = useProjectsState();
  const projectsFolder = useProjectsFolder();
  return (
    <>
      {open ? (
        <NewGameDialog
          kind={open.kind ?? rememberedKind()}
          from={open.from}
          projects={projects}
          projectsError={projectsError}
          onRetryProjects={retryProjects}
          onKind={onKind}
          onClose={onCloseOpen}
          onImport={onImport}
        />
      ) : null}
      {importing && projects ? <NewProject projects={projects} suggested={suggestFolder(projects, projectsFolder)} onClose={onCloseImport} /> : null}
    </>
  );
}

const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_PICTURES = 4;
const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
/** Base64 expands by ~4/3; keep total raw image bytes within 6 MiB so the JSON call stays under the engine's 10 MiB body cap. */
const MAX_TOTAL_PICTURE_BYTES = 6 * 1024 * 1024;

const dataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** The dialog grows out of the card it was opened from; with reduced motion it only fades in. */
function useGrowFrom(from?: DOMRect): void {
  useLayoutEffect(() => {
    const panel = document.querySelector<HTMLElement>(".new-game-dialog");
    if (!panel || !from || typeof panel.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const to = panel.getBoundingClientRect();
    if (!to.width || !to.height) return;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    panel.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.4 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
  }, []);
}

function NewGameDialog({
  kind,
  from,
  projects,
  projectsError,
  onRetryProjects,
  onKind,
  onClose,
  onImport,
}: {
  kind: Kind;
  from?: DOMRect;
  projects: Project[] | undefined;
  projectsError?: string;
  onRetryProjects: () => void;
  onKind: (kind: Kind) => void;
  onClose: () => void;
  onImport: () => void;
}) {
  useGrowFrom(from);
  const [optimize, setOptimize] = useState(() => {
    try {
      return localStorage.getItem(OPTIMIZE_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const toggleOptimize = () => {
    setOptimize(!optimize);
    keepChoice(OPTIMIZE_KEY, optimize ? "off" : "on");
  };
  const [text, setText] = useState(draft);
  const [caret, setCaret] = useState(draft.length);
  const [pictures, setPictures] = useState<{ id: string; url: string; bytes: number }[]>([]);
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const [busy, setBusy] = useState<"send" | "blank">();
  const [ideaLoading, setIdeaLoading] = useState(false);
  const ideaRequest = useRef(0);
  const [error, setError] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const model = useNewChatModel();

  const title = kindName(kind);
  const description = kindHint(kind);
  const placeholder = kindPlaceholder(kind);

  // `@` mentions for installed plugins with commands and enabled Skills, loaded when first typed.
  const [mentions, setMentions] = useState<Mention[] | "loading" | "failed">();
  const [mentionClosedFor, setMentionClosedFor] = useState<string>();
  const [mentionSelected, setMentionSelected] = useState(0);
  const loadMentions = useCallback(() => {
    if (mentions) return;
    setMentions("loading");
    fetchMentions(engine).then(setMentions, () => setMentions("failed"));
  }, [mentions]);
  const at = /(?:^|\s)@([\w-]*)$/.exec(text.slice(0, caret));
  const mentionQuery = (at?.[1] ?? "").toLowerCase();
  const hasAt = text.includes("@");
  useEffect(() => {
    if (hasAt) loadMentions();
  }, [hasAt, loadMentions]);
  useEffect(() => setMentionSelected(0), [mentionQuery, Boolean(at)]);
  const pickMention = (name: string) => {
    if (!at) return;
    const fromIndex = caret - at[1]!.length - 1;
    const written = `@${name} `;
    const next = `${text.slice(0, fromIndex)}${written}${text.slice(caret)}`;
    const nextCaret = fromIndex + written.length;
    setText(next);
    setCaret(nextCaret);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };
  const mentionRows = at ? mentionMenuRows(Array.isArray(mentions) ? mentions : [], mentionQuery, pickMention) : [];
  const mentionOpen = Boolean(at) && mentionClosedFor !== text;
  const mentionIndex = Math.min(mentionSelected, Math.max(0, mentionRows.length - 1));

  useEffect(() => {
    draft = text;
  }, [text]);
  useEffect(() => {
    ideaRequest.current += 1;
    setIdeaLoading(false);
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [kind]);

  const fail = (cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause));
    setBusy(undefined);
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const message = text.trim();
    if (!message || busy || !projects || model.loading || model.none) return;
    setBusy("send");
    setError(undefined);
    let made: { root: string; path: string } | undefined;
    try {
      made = await makeProject({ kind }, projects);
      const client = projectClient(made.root);
      const mode = readPermissionChoice();
      const chat = (await client.run("chat_start", { ...(model.agent ? { agent: model.agent } : {}), ...(model.model ? { model: model.model } : {}), ...(mode ? { mode } : {}) })).data as ChatSummary;
      // Its reply comes through the event stream once the project is open; the first message names the folder.
      const response = await client.call("chat_send", { text: message, chat: chat.id, ...(pictures.length ? { images: pictures.map((each) => each.url) } : {}), ...(model.effort ? { effort: model.effort } : {}), ...(model.speed ? { speed: model.speed } : {}), ...(optimize ? { optimize: true } : {}) }, { wait: 0 });
      if (!response.ok) {
        if ("error" in response) throw new EngineCallError(response.error);
        throw new Error("Could not send the message.");
      }
      draft = "";
      onClose();
      navigate(made.path);
    } catch (cause) {
      if (made) {
        await engine.run("project_forget", { folder: made.root }).catch(() => {});
        await refreshProjects().catch(() => {});
      }
      fail(cause);
    }
  };

  const blank = async () => {
    if (busy || !projects) return;
    setBusy("blank");
    setError(undefined);
    try {
      const made = await makeProject({ kind }, projects);
      onClose();
      navigate(made.path);
    } catch (cause) {
      fail(cause);
    }
  };

  const presetIdea = (current: string) => {
    const ideas = IDEAS[kind].map((k) => t(k)).filter((each) => each !== current.trim());
    return ideas[Math.floor(Math.random() * ideas.length)] ?? t(IDEAS.general[0]!);
  };

  /** Asks the user's agent for a fresh game idea matching this kind; falls back to preset ideas offline. */
  const idea = async () => {
    if (busy || ideaLoading) return;
    const request = ++ideaRequest.current;
    const current = text;
    setError(undefined);
    let next: string | undefined;
    if (!model.none && model.agent) {
      setIdeaLoading(true);
      const lang = { en: "English", "pt-BR": "Brazilian Portuguese", "zh-CN": "Simplified Chinese" }[language()];
      const about = `${title} (${description})`;
      const prompt = [
        `Give one concrete, fun, single-sentence starting prompt for a ${about} project in ${lang}.`,
        "Write it as a direct instruction to an AI game creator (15 to 35 words). Plain text only, no quotes, no bullet points, no preamble.",
        ...(current.trim() ? [`Do not repeat or closely resemble: ${current.trim()}`] : []),
      ].join(" ");
      try {
        const result = (await engine.run("ai_answer", { prompt, agent: model.agent })).data as { answer?: string };
        const cleaned = result.answer?.trim().replace(/^["'“「]+|["'”」]+$/g, "").split("\n")[0]?.trim();
        if (cleaned) next = cleaned;
      } catch {
        // Preset ideas stand in when offline or when no model answers.
      }
      if (request !== ideaRequest.current) return;
      setIdeaLoading(false);
      // The user typed something else while waiting: leave their words alone.
      if (draft !== current) return;
    }
    const chosen = next ?? presetIdea(current);
    setText(chosen);
    setCaret(chosen.length);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(chosen.length, chosen.length);
    });
  };

  const add = async (files: File[]) => {
    const fitting = files.filter((file) => PICTURE_TYPES.includes(file.type) && file.size <= MAX_PICTURE_BYTES);
    let total = pictures.reduce((sum, each) => sum + each.bytes, 0);
    const chosen: File[] = [];
    for (const file of fitting) {
      if (pictures.length + chosen.length >= MAX_PICTURES) break;
      if (total + file.size > MAX_TOTAL_PICTURE_BYTES) {
        setError(t("newGame.picturesTooLarge"));
        continue;
      }
      total += file.size;
      chosen.push(file);
    }
    const added = await Promise.all(chosen.map(async (file) => ({ id: crypto.randomUUID(), url: await dataUrl(file), bytes: file.size })));
    if (added.length) setPictures((list) => [...list, ...added]);
  };

  const onDrop = (event: DragEvent) => {
    dragDepth.current = 0;
    setDropping(false);
    if (busy || !event.dataTransfer.files.length) return;
    event.preventDefault();
    void add([...event.dataTransfer.files]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen && !isComposing(event)) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (mentionRows.length) setMentionSelected((mentionIndex + (event.key === "ArrowDown" ? 1 : -1) + mentionRows.length) % mentionRows.length);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMentionClosedFor(text);
        return;
      }
      if (((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") && mentionRows[mentionIndex]) {
        event.preventDefault();
        mentionRows[mentionIndex].pick();
        return;
      }
    }
    if (sendsMessage(event)) {
      event.preventDefault();
      void submit();
    }
  };

  // The box grows with what is written, up to a few lines.
  useLayoutEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
  }, [text]);

  return (
    <Dialog
      open
      size="lg"
      className="new-game-dialog"
      onClose={() => !busy && onClose()}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" size="sm" icon={busy === "blank" ? <Spinner size="sm" /> : <FilePlus size="sm" />} disabled={!!busy || !projects} onClick={() => void blank()}>
            {t("home.startBlank")}
          </Button>
          <Button variant="ghost" size="sm" icon={<FolderOpen size="sm" />} disabled={!!busy} onClick={onImport}>
            {t("home.importFolder")}
          </Button>
        </>
      }
    >
      <span className="section-label new-game-row-label">{t("newGame.types")}</span>
      <div className="new-game-types" role="radiogroup" aria-label={t("newGame.types")}>
        {KINDS.map((each) => (
          <button key={each.kind} type="button" role="radio" aria-checked={kind === each.kind} className="new-game-type" disabled={!!busy} onClick={() => onKind(each.kind)}>
            <span className="new-game-glyph">
              <each.icon size="sm" />
            </span>
            <span>{kindName(each.kind)}</span>
          </button>
        ))}
        {/* Online games with rooms get a kind of their own; until then it is shown, not offered. */}
        <button type="button" role="radio" aria-checked={false} aria-disabled="true" className="new-game-type is-soon" title={t("newGame.multiplayerHint")} onClick={(event) => event.preventDefault()}>
          <span className="new-game-glyph">
            <UsersGroupRounded size="sm" />
          </span>
          <span>{t("newGame.multiplayer")}</span>
          <span className="new-game-soon">{t("newGame.soon")}</span>
        </button>
      </div>
      <form
        ref={formRef}
        className={`prompt-box prompt-box-home${dropping ? " prompt-box-drop-active" : ""}`}
        onSubmit={(event) => void submit(event)}
        onPaste={(event) => {
          handlePasteFiles(event, (files) => void add(files), setError);
        }}
        onDragEnter={(event) => {
          if (busy || ![...event.dataTransfer.types].includes("Files")) return;
          event.preventDefault();
          dragDepth.current += 1;
          setDropping(true);
        }}
        onDragOver={(event) => {
          if (busy || ![...event.dataTransfer.types].includes("Files")) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (!dragDepth.current) setDropping(false);
        }}
        onDrop={onDrop}
      >
        {mentionOpen ? <ComposerMenu rows={mentionRows} loading={mentions === "loading"} selected={mentionIndex} onHover={setMentionSelected} anchor={formRef} placement="bottom" /> : null}
        {model.none ? (
          <div className="creator-connect-model" role="status">
            <span>{t("newGame.connectModel")}</span>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onClose();
                navigate("/settings/agents");
              }}
            >
              {t("newGame.connectModelAction")}
            </Button>
          </div>
        ) : null}
        {pictures.length ? (
          <div className="composer-images" aria-label={t("chat.pictures")}>
            {pictures.map((each, number) => (
              <div key={each.id} className="composer-image">
                <img src={each.url} alt={t("chat.picture", { number: number + 1 })} />
                <button type="button" onClick={() => setPictures((list) => list.filter((other) => other.id !== each.id))} title={t("chat.removePicture")} aria-label={t("chat.removePicture")}>
                  <X size="xs" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        <div className="prompt-box-input">
          <div className="prompt-box-editor">
            <PromptMentionMirror text={text} mentions={mentions} textarea={field} />
            <textarea
              ref={field}
              rows={3}
              value={text}
              className="prompt-editor"
              placeholder={placeholder}
              aria-label={t("chat.message")}
              disabled={!!busy}
              onChange={(event) => {
                setText(event.target.value);
                setCaret(event.target.selectionStart ?? event.target.value.length);
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? text.length)}
              onKeyDown={onKeyDown}
            />
          </div>
        </div>
        <div className="prompt-box-toolbar">
          <div className="prompt-box-leading">
            <button className="icon-button composer-attach-button" type="button" disabled={!!busy || pictures.length >= MAX_PICTURES} aria-label={t("chat.addPictures")} title={t("chat.addPictures")} onClick={() => picker.current?.click()}>
              <Plus size="md" />
            </button>
            <button className="icon-button composer-attach-button creator-idea-button" type="button" disabled={!!busy || ideaLoading} aria-busy={ideaLoading || undefined} aria-label={t("home.randomIdea")} title={t("home.randomIdea")} onClick={() => void idea()}>
              {ideaLoading ? <Spinner size="md" /> : <Lightbulb size="md" />}
            </button>
            <button className="creator-optimize" type="button" aria-pressed={optimize} disabled={!!busy} title={t(optimize ? "newGame.optimizeOn" : "newGame.optimizeOff")} onClick={toggleOptimize}>
              <WandSparkles size="sm" aria-hidden="true" />
              {t("newGame.optimize")}
            </button>
            <input
              ref={picker}
              className="visually-hidden"
              type="file"
              accept={PICTURE_TYPES.join(",")}
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                void add([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </div>
          <div className="prompt-box-actions">
            <ModelPicker placement="below" models={model.picker.models} failed={model.picker.failed} value={model.picker.value} agents={model.picker.agents} onConnect={model.connect} effort={model.effort} speed={model.speed} disabled={!!busy || model.none} onOpen={model.load} onPick={model.pick} onEffort={model.chooseEffort} onSpeed={model.chooseSpeed} />
            <button className="icon-button send-button" type="submit" disabled={!text.trim() || !!busy || !projects || model.loading || model.none} title={t("creator.create")} aria-label={t("creator.create")}>
              {busy === "send" ? <Spinner size="sm" /> : <ArrowUp size="sm" />}
            </button>
          </div>
        </div>
      </form>
      {error || (!projects && projectsError) ? (
        <p className="home-notice" role="alert">
          {error ?? projectsError}
          {!projects && projectsError ? (
            <>
              {" "}
              <Button size="sm" variant="ghost" onClick={onRetryProjects}>
                {t("common.retry")}
              </Button>
            </>
          ) : null}
        </p>
      ) : null}
    </Dialog>
  );
}
