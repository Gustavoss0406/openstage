// The scene editor's side of the page (docs/decisions.md, "The scene editor edits the running game"): it starts and
// stops the editor in the game's page (packages/engine/src/preview/scene-editor.js) through the bridge, keeps each
// edit through the engine (omg scene set) with undo and redo, and shows the scene's tree and the selected node's
// numbers beside the game. Models are put in without code (omg scene add), where the view looks, standing on what is
// there. While an agent's turn runs the editor is read only, so one of them edits at a time.
import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readChoice } from "./choices.ts";
import type { EngineClient } from "@omg/client";
import { t } from "./i18n.ts";
import { Box, Check, ChevronDown, ChevronRight, Eye, EyeClosed, Magnet, Move, Plus, Redo2, RotateCcw, ScaleSquare, Spinner, Structure, Target, Trash2, Undo2, X } from "./icons.ts";
import type { GameLink } from "./native-game.tsx";
import { intoProject, MediaPicker, type Picked } from "./pages/media-picker.tsx";
import { Button, IconButton, SearchInput, Select, Switch } from "./ui/index.ts";

export type Triple = [number, number, number];
export interface Transform {
  position: Triple;
  rotation: Triple;
  scale: Triple;
  visible: boolean;
}
/** What the runtime says of a node put in without code: its model, the clip it plays and the clips it has. */
interface ObjectInfo {
  model: string;
  clip: string;
  clips: string[];
}
export interface SceneNode extends Transform {
  path: string;
  name: string;
  type: string;
  object?: ObjectInfo;
  children: SceneNode[];
}
type Selected = Transform & { path: string; name: string; type: string; object?: ObjectInfo };
/** An object as scene.json keeps it. */
interface SceneObject {
  model: string;
  clip?: string;
}
/** What the engine answers each scene change with. */
interface SceneFiles {
  file: string;
  nodes: Record<string, Placement>;
  objects?: Record<string, SceneObject>;
}
interface Placement {
  position?: Triple;
  rotation?: Triple;
  scale?: Triple;
  visible?: boolean;
}
type Tool = "translate" | "rotate" | "scale";
type Space = "world" | "local";
type Edit =
  | {
      kind: "place";
      path: string;
      /** What scene.json kept before (none: the code's place), and what it keeps after. */
      was?: Placement;
      now: Placement;
      /** Where the node was and is, to show at once. */
      from: Transform;
      to: Transform;
    }
  /** A model put in, and where. */
  | { kind: "add"; name: string; object: SceneObject; placement?: Placement }
  /** An object taken out, with the placements of it and what is under it. */
  | { kind: "remove"; name: string; object: SceneObject; placements: Record<string, Placement> }
  | { kind: "clip"; name: string; from: string; to: string };

const MAX_HISTORY = 100;
const MAX_TREE_ROWS = 2000;

const placementOf = (transform: Transform): Placement => ({ position: transform.position, rotation: transform.rotation, scale: transform.scale, visible: transform.visible });
const nodeOf = (value: unknown): Selected | undefined => {
  const node = value as { path?: unknown; type?: unknown; position?: unknown } | null;
  return node && typeof node.path === "string" && typeof node.type === "string" && Array.isArray(node.position) ? (node as Selected) : undefined;
};
const MODEL_FILE = /\.(glb|gltf)$/i;
const flatten = (nodes: SceneNode[], into: SceneNode[] = []): SceneNode[] => {
  for (const node of nodes) {
    into.push(node);
    flatten(node.children, into);
  }
  return into;
};

export interface SceneEditor {
  /** The game can be edited (it has the runtime and drew a frame), or could be once set up. */
  can: "edit" | "setup" | false;
  status: "off" | "starting" | "on";
  editing: boolean;
  toggle(): void;
  /** Gives a three.js game the runtime (omg scene setup); the preview reloads with it. */
  setup(): Promise<void>;
  /** Whether a change to these files is the editor's own, which the preview needn't reload for. */
  ownChange(files: readonly string[]): boolean;
  side: ReactNode;
}

/**
 * The scene editor for the game shown in the panel. `working`: an agent's turn runs in this project. `reload`: shows
 * the game again (after a reset, so the code's place shows; the editor comes back by itself).
 */
export function useSceneEditor({ root, game, client, working, reload, onFailed }: { root: string; game: GameLink; client: EngineClient; working: boolean; reload: () => void; onFailed: (message: string) => void }): SceneEditor {
  const [can, setCan] = useState<SceneEditor["can"]>(false);
  const [status, setStatus] = useState<SceneEditor["status"]>("off");
  const [tree, setTree] = useState<SceneNode[]>([]);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [placements, setPlacements] = useState<Record<string, Placement>>({});
  const [picking, setPicking] = useState(false);
  /** Where a model put in goes: what the middle of the editor's view looks at. */
  const drop = useRef<Triple | undefined>(undefined);
  const [tool, setTool] = useState<Tool>("translate");
  const [space, setSpace] = useState<Space>("world");
  const [snap, setSnap] = useState(() => readChoice("tibum:mode") === "simple");
  const [history, setHistory] = useState<{ undo: Edit[]; redo: Edit[] }>({ undo: [], redo: [] });
  const [saving, setSaving] = useState(0);
  /** Whether the person wants the editor on: it comes back after the game reloads. */
  const wanted = useRef(false);
  /** The node to select again once the editor is back. */
  const reselect = useRef<string | undefined>(undefined);
  const live = useRef({ snap, space, working, placements, history, tree });
  live.current = { snap, space, working, placements, history, tree };
  /** The scene files the editor wrote last, so their change doesn't reload the game under it. */
  const written = useRef<{ files: Set<string>; at: number }>({ files: new Set(), at: 0 });

  const post = useCallback((message: Record<string, unknown>) => game.post({ tibum: "scene", ...message }), [game]);
  const words = () => ({ editing: t("scene.badgeEditing"), locked: t("scene.badgeLocked"), translate: t("scene.tools.translate"), rotate: t("scene.tools.rotate"), scale: t("scene.tools.scale") });
  const start = useCallback(() => {
    wanted.current = true;
    setStatus("starting");
    post({ action: "start", words: words() });
  }, [post]);

  /** Runs a scene entry; the engine answers with every placement and object, which the page then shows. */
  const run = useCallback(
    async <T extends SceneFiles>(entry: string, input: Record<string, unknown>): Promise<T | undefined> => {
      setSaving((count) => count + 1);
      written.current.at = Date.now();
      try {
        const data = (await client.run(entry, input, { yes: true })).data as T & { model?: string; copied?: boolean };
        written.current.files.add(data.file);
        // A model scene_add copied into the game is the editor's own change too: models/ sits beside scene.json.
        if (data.copied && data.model) written.current.files.add(`${data.file.slice(0, data.file.lastIndexOf("/") + 1)}${data.model}`);
        written.current.at = Date.now();
        setPlacements(data.nodes);
        return data;
      } catch (cause) {
        onFailed(cause instanceof Error ? cause.message : String(cause));
        return undefined;
      } finally {
        setSaving((count) => count - 1);
      }
    },
    [client, onFailed],
  );
  /** The game's page hears that objects came or went: it loads them, and selects `select` once it is there. */
  const showObjects = useCallback((data: SceneFiles, select?: string, ground?: Triple) => post({ action: "objects", scene: { version: 1, nodes: data.nodes, objects: data.objects ?? {} }, select, ground }), [post]);

  const loadPlacements = useCallback(
    () =>
      client.run("scene_list", {}).then(
        (result) => {
          const data = result.data as SceneFiles;
          written.current.files.add(data.file);
          setPlacements(data.nodes);
        },
        () => {},
      ),
    [client],
  );

  /**
   * Keeps a node's placement. `exact`: the placement replaces what was kept (undo and redo), where scene_set
   * otherwise keeps the fields it isn't given.
   */
  const keep = useCallback(
    async (path: string, placement: Placement | undefined, exact = false) => {
      if (exact && placement && !(await run("scene_reset", { nodes: [path] }))) return;
      await run(placement ? "scene_set" : "scene_reset", placement ? { node: path, ...placement } : { nodes: [path] });
    },
    [run],
  );
  const remember = useCallback((edit: Edit) => setHistory((now) => ({ undo: [...now.undo, edit].slice(-MAX_HISTORY), redo: [] })), []);

  const record = useCallback(
    (path: string, from: Transform, to: Transform) => {
      const edit: Edit = { kind: "place", path, was: live.current.placements[path], now: placementOf(to), from, to };
      remember(edit);
      void keep(path, edit.now);
    },
    [keep, remember],
  );

  /** Puts an object in as it was (redo, or undoing its removal): its placement and those under it, then shows it. */
  const putBack = useCallback(
    async (name: string, object: SceneObject, kept: Record<string, Placement>) => {
      let data = await run("scene_add", { model: object.model, name, ...(object.clip ? { clip: object.clip } : {}), ...kept[name] });
      for (const [path, placement] of Object.entries(kept)) if (data && path !== name) data = await run("scene_set", { node: path, ...placement });
      if (data) showObjects(data, name);
    },
    [run, showObjects],
  );
  const takeOut = useCallback(
    async (name: string) => {
      const data = await run<SceneFiles & { removed: Record<string, SceneObject & { placements: Record<string, Placement> }> }>("scene_remove", { names: [name] });
      if (data) showObjects(data);
      return data?.removed[name];
    },
    [run, showObjects],
  );
  const playClip = useCallback(
    async (name: string, clip: string) => {
      const data = await run("scene_set", { node: name, clip });
      if (data) showObjects(data, name);
    },
    [run, showObjects],
  );

  /** Does an edit (redo) or its opposite (undo). */
  const replay = useCallback(
    (edit: Edit, back: boolean) => {
      switch (edit.kind) {
        case "place":
          post({ action: "apply", path: edit.path, transform: back ? edit.from : edit.to });
          return void keep(edit.path, back ? edit.was : edit.now, true);
        case "add":
          return void (back ? takeOut(edit.name) : putBack(edit.name, edit.object, edit.placement ? { [edit.name]: edit.placement } : {}));
        case "remove":
          return void (back ? putBack(edit.name, edit.object, edit.placements) : takeOut(edit.name));
        case "clip":
          return void playClip(edit.name, back ? edit.from : edit.to);
      }
    },
    [post, keep, takeOut, putBack, playClip],
  );
  const undo = useCallback(() => {
    if (live.current.working) return;
    const edit = live.current.history.undo.at(-1);
    if (!edit) return;
    setHistory((now) => ({ undo: now.undo.slice(0, -1), redo: [...now.redo, edit] }));
    replay(edit, true);
  }, [replay]);
  const redo = useCallback(() => {
    if (live.current.working) return;
    const edit = live.current.history.redo.at(-1);
    if (!edit) return;
    setHistory((now) => ({ undo: [...now.undo, edit], redo: now.redo.slice(0, -1) }));
    replay(edit, false);
  }, [replay]);

  /** A model picked: brought into the project when it is another's or uploaded, then put where the view looks. */
  const addModel = useCallback(
    async (item: Picked | File) => {
      setPicking(false);
      if (live.current.working) return;
      let model: string;
      try {
        written.current.at = Date.now();
        model = await intoProject(root, item);
        written.current.files.add(model);
      } catch (cause) {
        return onFailed(cause instanceof Error ? cause.message : String(cause));
      }
      const ground = drop.current;
      const data = await run<SceneFiles & { name: string }>("scene_add", { model, ...(ground ? { position: ground } : {}) });
      if (!data) return;
      remember({ kind: "add", name: data.name, object: data.objects?.[data.name] ?? { model }, placement: data.nodes[data.name] });
      showObjects(data, data.name, ground);
    },
    [root, run, remember, showObjects, onFailed],
  );
  const removeObject = useCallback(
    async (name: string) => {
      if (live.current.working) return;
      const removed = await takeOut(name);
      if (!removed) return;
      const { placements: kept, ...object } = removed;
      remember({ kind: "remove", name, object, placements: kept });
    },
    [takeOut, remember],
  );
  const changeClip = useCallback(
    (name: string, from: string, to: string) => {
      if (live.current.working || from === to) return;
      remember({ kind: "clip", name, from, to });
      setSelected((now) => (now?.path === name && now.object ? { ...now, object: { ...now.object, clip: to } } : now));
      void playClip(name, to);
    },
    [playClip, remember],
  );

  useEffect(
    () =>
      game.listen((said) => {
        const data = said as { tibum?: string } & Record<string, unknown>;
        if (!data || typeof data !== "object") return;
        switch (data.tibum) {
          case "bridge":
            // A new page: the editor, if it was on, went with the old one.
            setCan(false);
            setStatus(wanted.current ? "starting" : "off");
            setTree([]);
            setSelected(null);
            break;
          case "scene-setup":
            setCan("setup");
            break;
          case "scene-available":
            setCan("edit");
            if (wanted.current) post({ action: "start", words: words() });
            break;
          case "scene-started": {
            setStatus("on");
            setTree(Array.isArray(data.tree) ? (data.tree as SceneNode[]) : []);
            if (typeof data.mode === "string") setTool(data.mode as Tool);
            post({ action: "snap", on: live.current.snap });
            post({ action: "space", space: live.current.space });
            post({ action: "lock", locked: live.current.working });
            if (reselect.current) post({ action: "select", path: reselect.current });
            void loadPlacements();
            break;
          }
          case "scene-tree":
            setTree(Array.isArray(data.tree) ? (data.tree as SceneNode[]) : []);
            break;
          case "scene-selected":
          case "scene-moving": {
            const node = nodeOf(data.node) ?? null;
            setSelected(node);
            if (data.tibum === "scene-selected") reselect.current = node?.path;
            break;
          }
          case "scene-edit": {
            const from = data.before as Transform;
            const to = data.after as Transform;
            if (typeof data.path === "string" && from && to) record(data.path, from, to);
            break;
          }
          case "scene-mode":
            if (typeof data.mode === "string") setTool(data.mode as Tool);
            break;
          case "scene-view":
            if (Array.isArray(data.drop) && data.drop.length === 3) drop.current = data.drop as Triple;
            break;
          case "scene-placed": {
            // A model put in stood up on the ground: kept there, as part of putting it in.
            const after = data.after as Transform;
            if (typeof data.path !== "string" || !after) break;
            const path = data.path;
            setHistory((now) => {
              const last = now.undo.at(-1);
              return last?.kind === "add" && last.name === path ? { ...now, undo: [...now.undo.slice(0, -1), { ...last, placement: { ...last.placement, position: after.position } }] } : now;
            });
            void keep(path, { position: after.position });
            break;
          }
          case "scene-delete": {
            const path = typeof data.path === "string" ? data.path : undefined;
            if (path && flatten(live.current.tree).some((node) => node.path === path && node.object)) void removeObject(path);
            break;
          }
          case "scene-undo":
            undo();
            break;
          case "scene-redo":
            redo();
            break;
          case "scene-failed":
            wanted.current = false;
            setStatus("off");
            onFailed(t("scene.failed", { reason: String(data.reason ?? "") }));
            break;
          case "scene-stopped":
            setStatus("off");
            setSelected(null);
            break;
        }
      }),
    [game, post, record, undo, redo, keep, removeObject, loadPlacements, onFailed],
  );

  useEffect(() => {
    if (status === "on") post({ action: "lock", locked: working });
  }, [working, status, post]);

  const stop = useCallback(() => {
    wanted.current = false;
    reselect.current = undefined;
    post({ action: "stop" });
    setStatus("off");
    setSelected(null);
  }, [post]);

  const toggle = useCallback(() => (wanted.current ? stop() : start()), [start, stop]);
  const setup = useCallback(async () => {
    try {
      await client.run("scene_setup", {}, { yes: true });
      wanted.current = true;
      reload();
    } catch (cause) {
      onFailed(cause instanceof Error ? cause.message : String(cause));
    }
  }, [client, reload, onFailed]);
  const ownChange = useCallback((files: readonly string[]) => {
    const { files: mine, at } = written.current;
    return wanted.current && Date.now() - at < 5000 && files.length > 0 && files.every((file) => mine.has(file));
  }, []);

  /** A number typed in the inspector: the node goes there at once, and is kept. */
  const change = useCallback(
    (patch: Partial<Transform>) => {
      if (!selected || live.current.working) return;
      const from: Transform = { position: selected.position, rotation: selected.rotation, scale: selected.scale, visible: selected.visible };
      const to: Transform = { ...from, ...patch };
      if (JSON.stringify(from) === JSON.stringify(to)) return;
      setSelected({ ...selected, ...to });
      post({ action: "apply", path: selected.path, transform: to });
      record(selected.path, from, to);
    },
    [selected, post, record],
  );
  /** The node goes back to where the game's code puts it: the game reloads to show it, and the editor comes back. */
  const reset = useCallback(
    async (paths: string[]) => {
      if (live.current.working) return;
      setSaving((count) => count + 1);
      try {
        const result = await client.run("scene_reset", { nodes: paths }, { yes: true });
        setPlacements((result.data as { nodes: Record<string, Placement> }).nodes);
        setHistory({ undo: [], redo: [] });
        if (paths.some((path) => flatten(tree).some((node) => node.path === path))) reload();
      } catch (cause) {
        onFailed(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setSaving((count) => count - 1);
      }
    },
    [client, tree, reload, onFailed],
  );

  const editing = status !== "off";
  const side = editing ? (
    <SceneSide
      status={status}
      tree={tree}
      selected={selected}
      placements={placements}
      tool={tool}
      space={space}
      snap={snap}
      locked={working}
      saving={saving > 0}
      canUndo={history.undo.length > 0}
      canRedo={history.redo.length > 0}
      onTool={(next) => post({ action: "mode", mode: next })}
      onSpace={(next) => {
        setSpace(next);
        post({ action: "space", space: next });
      }}
      onSnap={(next) => {
        setSnap(next);
        post({ action: "snap", on: next });
      }}
      onFrame={() => post({ action: "frame" })}
      onUndo={undo}
      onRedo={redo}
      onSelect={(path) => post({ action: "select", path })}
      onChange={change}
      onReset={(paths) => void reset(paths)}
      onRefresh={() => post({ action: "tree" })}
      onAdd={() => setPicking(true)}
      onRemove={(name) => void removeObject(name)}
      onClip={changeClip}
      onDone={stop}
    />
  ) : null;
  const picker = picking ? (
    <MediaPicker
      title={t("scene.addModelTitle")}
      root={root}
      kinds={["model"]}
      accept={(path) => MODEL_FILE.test(path)}
      upload=".glb,.gltf,model/gltf-binary"
      onPick={(items) => items[0] && void addModel(items[0])}
      onClose={() => setPicking(false)}
    />
  ) : null;
  return {
    can,
    status,
    editing,
    toggle,
    setup,
    ownChange,
    side: editing ? (
      <>
        {side}
        {picker}
      </>
    ) : null,
  };
}

/** The toolbar's button: edit the scene, or give the game what it needs to be edited. */
export function SceneEditButton({ editor }: { editor: SceneEditor }) {
  if (!editor.can && !editor.editing) return null;
  if (editor.can === "setup" && !editor.editing)
    return (
      <IconButton size="sm" label={t("scene.setup")} onClick={() => void editor.setup()}>
        <Box size="md" />
      </IconButton>
    );
  return (
    <IconButton size="sm" label={editor.editing ? t("scene.done") : t("scene.edit")} active={editor.editing} onClick={editor.toggle}>
      {editor.status === "starting" ? <Spinner size="sm" /> : <Box size="md" />}
    </IconButton>
  );
}

const TOOLS: { id: Tool; icon: typeof Move; key: string }[] = [
  { id: "translate", icon: Move, key: "W" },
  { id: "rotate", icon: RotateCcw, key: "E" },
  { id: "scale", icon: ScaleSquare, key: "R" },
];

function SceneSide(props: {
  status: SceneEditor["status"];
  tree: SceneNode[];
  selected: Selected | null;
  placements: Record<string, Placement>;
  tool: Tool;
  space: Space;
  snap: boolean;
  locked: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onTool(tool: Tool): void;
  onSpace(space: Space): void;
  onSnap(on: boolean): void;
  onFrame(): void;
  onUndo(): void;
  onRedo(): void;
  onSelect(path: string): void;
  onChange(patch: Partial<Transform>): void;
  onReset(paths: string[]): void;
  onRefresh(): void;
  onAdd(): void;
  onRemove(name: string): void;
  onClip(name: string, from: string, to: string): void;
  onDone(): void;
}) {
  const { tree, selected, placements, locked } = props;
  const [query, setQuery] = useState("");
  /** Rows turned from how they start: open, but a model's insides closed. */
  const [turned, setTurned] = useState<Set<string>>(new Set());
  const isOpen = (node: SceneNode) => (node.object ? turned.has(node.path) : !turned.has(node.path));
  const all = useMemo(() => flatten(tree), [tree]);
  const paths = useMemo(() => new Set(all.map((node) => node.path)), [all]);
  const orphans = Object.keys(placements).filter((path) => !paths.has(path));
  const placed = selected ? placements[selected.path] : undefined;

  const rows: { node: SceneNode; depth: number }[] = [];
  const needle = query.trim().toLowerCase();
  const matches = (node: SceneNode): boolean => !needle || `${node.name} ${node.type} ${node.path}`.toLowerCase().includes(needle) || node.children.some(matches);
  const walk = (nodes: SceneNode[], depth: number) => {
    for (const node of nodes) {
      if (rows.length >= MAX_TREE_ROWS) return;
      if (!matches(node)) continue;
      rows.push({ node, depth });
      if (node.children.length && (needle || isOpen(node))) walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);

  return (
    <aside className="scene-side" aria-label={t("scene.title")}>
      <header className="scene-side-head">
        <span className="scene-side-title">
          <Structure size="sm" aria-hidden="true" />
          {t("scene.title")}
          {props.saving ? <Spinner size="xs" /> : null}
        </span>
        <Button size="sm" variant="primary" icon={<Check size="xs" />} onClick={props.onDone}>
          {t("scene.done")}
        </Button>
      </header>

      <div className="scene-tools" role="toolbar" aria-label={t("scene.toolsLabel")}>
        <div className="scene-tool-group" role="radiogroup" aria-label={t("scene.toolsLabel")}>
          {TOOLS.map(({ id, icon: Icon, key }) => (
            <IconButton key={id} size="sm" label={`${t(`scene.tools.${id}`)} (${key})`} active={props.tool === id} disabled={locked} onClick={() => props.onTool(id)}>
              <Icon size="md" />
            </IconButton>
          ))}
        </div>
        <IconButton size="sm" label={t("scene.snap")} active={props.snap} onClick={() => props.onSnap(!props.snap)}>
          <Magnet size="md" />
        </IconButton>
        <button type="button" className="scene-space" aria-label={t("scene.spaceLabel")} onClick={() => props.onSpace(props.space === "world" ? "local" : "world")}>
          {t(`scene.space.${props.space}`)}
        </button>
        <IconButton size="sm" label={`${t("scene.frame")} (F)`} onClick={props.onFrame}>
          <Target size="md" />
        </IconButton>
        <span className="scene-tools-spacer" />
        <IconButton size="sm" label={t("scene.undo")} disabled={!props.canUndo || locked} onClick={props.onUndo}>
          <Undo2 size="md" />
        </IconButton>
        <IconButton size="sm" label={t("scene.redo")} disabled={!props.canRedo || locked} onClick={props.onRedo}>
          <Redo2 size="md" />
        </IconButton>
      </div>

      {locked ? (
        <p className="scene-locked" role="status">
          {t("scene.locked")}
        </p>
      ) : null}

      {props.status === "starting" ? (
        <p className="scene-side-status" role="status">
          <Spinner size="sm" />
          {t("scene.starting")}
        </p>
      ) : (
        <>
          <section className="scene-tree-section" aria-label={t("scene.hierarchy")}>
            <div className="scene-tree-search">
              <SearchInput size="sm" value={query} onChange={setQuery} placeholder={t("scene.search")} label={t("scene.search")} />
              <Button size="sm" variant="secondary" icon={<Plus size="xs" />} disabled={locked} onClick={props.onAdd}>
                {t("scene.addModel")}
              </Button>
            </div>
            <ul className="scene-tree" role="tree" aria-label={t("scene.hierarchy")}>
              {rows.map(({ node, depth }) => {
                const open = isOpen(node);
                return (
                  <li key={node.path} role="treeitem" aria-selected={selected?.path === node.path} aria-expanded={node.children.length ? open : undefined}>
                    <div className={`scene-tree-row${selected?.path === node.path ? " is-selected" : ""}${node.visible ? "" : " is-hidden"}`} style={{ paddingLeft: 6 + depth * 14 }}>
                      {node.children.length ? (
                        <button
                          type="button"
                          className="scene-tree-twisty"
                          aria-label={open ? t("scene.collapse") : t("scene.expand")}
                          onClick={() =>
                            setTurned((now) => {
                              const next = new Set(now);
                              if (next.has(node.path)) next.delete(node.path);
                              else next.add(node.path);
                              return next;
                            })
                          }
                        >
                          {open ? <ChevronDown size="xs" /> : <ChevronRight size="xs" />}
                        </button>
                      ) : (
                        <span className="scene-tree-twisty" aria-hidden="true" />
                      )}
                      <button type="button" className="scene-tree-name" title={node.path} onClick={() => props.onSelect(node.path)}>
                        <span>{node.name || <em>{node.type}</em>}</span>
                        {node.object ? <small>{t("scene.object")}</small> : node.name ? <small>{node.type}</small> : null}
                      </button>
                      {placements[node.path] ? <span className="scene-tree-placed" title={t("scene.placed")} aria-label={t("scene.placed")} /> : null}
                      {node.visible ? null : <EyeClosed size="xs" aria-label={t("scene.hidden")} />}
                    </div>
                  </li>
                );
              })}
              {!rows.length ? <li className="scene-tree-empty">{query ? t("scene.noMatch") : t("scene.empty")}</li> : null}
            </ul>
          </section>

          <section className="scene-inspector" aria-label={t("scene.inspector")}>
            {selected ? (
              <>
                <div className="scene-inspector-head">
                  <strong>{selected.name || selected.type}</strong>
                  {selected.path !== selected.name ? <code title={selected.path}>{selected.path}</code> : null}
                  {!selected.name ? <p className="scene-hint">{t("scene.unnamed")}</p> : null}
                </div>
                {(["position", "rotation", "scale"] as const).map((key) => (
                  <TripleRow key={`${selected.path}:${key}`} label={t(`scene.fields.${key}`)} unit={key === "rotation" ? "°" : undefined} value={selected[key]} disabled={locked} onChange={(value) => props.onChange({ [key]: value })} />
                ))}
                <div className="scene-field-row">
                  <span className="scene-field-label">{t("scene.fields.visible")}</span>
                  <Switch size="sm" label={t("scene.fields.visible")} checked={selected.visible} disabled={locked} onChange={(visible) => props.onChange({ visible })} />
                  {selected.visible ? <Eye size="sm" aria-hidden="true" /> : <EyeClosed size="sm" aria-hidden="true" />}
                </div>
                {selected.object ? (
                  <div className="scene-object">
                    <div className="scene-field-row">
                      <span className="scene-field-label">{t("scene.fields.model")}</span>
                      <code className="scene-object-model" title={selected.object.model}>
                        {selected.object.model}
                      </code>
                    </div>
                    {selected.object.clips.length ? (
                      <div className="scene-field-row">
                        <span className="scene-field-label">{t("scene.fields.clip")}</span>
                        <Select
                          size="sm"
                          label={t("scene.fields.clip")}
                          value={selected.object.clip}
                          disabled={locked}
                          options={[{ value: "", label: t("scene.noClip") }, ...selected.object.clips.map((clip) => ({ value: clip, label: clip }))]}
                          onChange={(clip) => props.onClip(selected.path, selected.object?.clip ?? "", clip)}
                        />
                      </div>
                    ) : null}
                    <div className="scene-inspector-foot">
                      <span className="scene-hint">{t("scene.objectHint")}</span>
                      <Button size="sm" variant="ghost" icon={<Trash2 size="xs" />} disabled={locked} onClick={() => props.onRemove(selected.path)}>
                        {t("scene.remove")}
                      </Button>
                    </div>
                  </div>
                ) : (
                <div className="scene-inspector-foot">
                  {placed ? (
                    <>
                      <span className="scene-hint">{t("scene.placedHint")}</span>
                      <Button size="sm" variant="ghost" disabled={locked} onClick={() => props.onReset([selected.path])}>
                        {t("scene.reset")}
                      </Button>
                    </>
                  ) : (
                    <span className="scene-hint">{t("scene.codeHint")}</span>
                  )}
                </div>
                )}
              </>
            ) : (
              <p className="scene-hint scene-inspector-empty">{t("scene.pickHint")}</p>
            )}
          </section>

          {orphans.length ? (
            <details className="scene-orphans">
              <summary>{t("scene.orphans", { count: orphans.length })}</summary>
              <p className="scene-hint">{t("scene.orphansHint")}</p>
              <ul>
                {orphans.map((path) => (
                  <li key={path}>
                    <code title={path}>{path}</code>
                    <IconButton size="sm" label={t("scene.forget")} disabled={locked} onClick={() => props.onReset([path])}>
                      <X size="sm" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </aside>
  );
}

const AXES = ["x", "y", "z"] as const;
const shown = (value: number) => String(+value.toFixed(3));

/** Three numbers, X Y Z: typed or nudged with the arrow keys (Shift: ×10), kept on Enter or leaving the field. */
function TripleRow({ label, unit, value, disabled, onChange }: { label: string; unit?: string; value: Triple; disabled: boolean; onChange(value: Triple): void }) {
  const [drafts, setDrafts] = useState<string[]>(() => value.map(shown));
  useEffect(() => setDrafts(value.map(shown)), [value]);
  const commit = (index: number, text = drafts[index] ?? "") => {
    const number = Number(text.replace(",", "."));
    if (!Number.isFinite(number)) return setDrafts(value.map(shown));
    if (number === value[index]) return;
    const next = [...value] as Triple;
    next[index] = number;
    onChange(next);
  };
  const nudge = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key === "Enter") return (event.target as HTMLInputElement).blur();
    if (event.key === "Escape") {
      setDrafts(value.map(shown));
      return (event.target as HTMLInputElement).blur();
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const step = (unit ? 5 : 0.1) * (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
    const next = +((value[index] ?? 0) + step).toFixed(4);
    commit(index, String(next));
  };
  return (
    <div className="scene-field-row">
      <span className="scene-field-label">{label}</span>
      <div className="scene-triple">
        {AXES.map((axis, index) => (
          <label key={axis} className={`scene-number scene-axis-${axis}`}>
            <span aria-hidden="true">{axis.toUpperCase()}</span>
            <input
              inputMode="decimal"
              aria-label={`${label} ${axis.toUpperCase()}`}
              value={drafts[index] ?? ""}
              disabled={disabled}
              onChange={(event: FormEvent<HTMLInputElement>) => {
                const text = event.currentTarget.value;
                setDrafts((now) => now.map((each, at) => (at === index ? text : each)));
              }}
              onBlur={() => commit(index)}
              onKeyDown={(event) => nudge(event, index)}
            />
            {unit ? <i aria-hidden="true">{unit}</i> : null}
          </label>
        ))}
      </div>
    </div>
  );
}
