// The scene editor's side of the page (docs/decisions.md, "The scene editor edits the running game"): it starts and
// stops the editor in the game's page (packages/engine/src/preview/scene-editor.js) through the bridge, keeps each
// edit through the engine (omg scene set) with undo and redo, and shows the scene's tree and the selected node's
// numbers beside the game. While an agent's turn runs the editor is read only, so one of them edits at a time.
import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readChoice } from "./choices.ts";
import type { EngineClient } from "@omg/client";
import { t } from "./i18n.ts";
import { Box, Check, ChevronDown, ChevronRight, Eye, EyeClosed, Magnet, Move, Redo2, RotateCcw, ScaleSquare, Spinner, Structure, Target, Undo2, X } from "./icons.ts";
import type { GameLink } from "./native-game.tsx";
import { Button, IconButton, SearchInput, Switch } from "./ui/index.ts";

export type Triple = [number, number, number];
export interface Transform {
  position: Triple;
  rotation: Triple;
  scale: Triple;
  visible: boolean;
}
export interface SceneNode extends Transform {
  path: string;
  name: string;
  type: string;
  children: SceneNode[];
}
interface Placement {
  position?: Triple;
  rotation?: Triple;
  scale?: Triple;
  visible?: boolean;
}
type Tool = "translate" | "rotate" | "scale";
type Space = "world" | "local";
interface Edit {
  path: string;
  /** What scene.json kept before (none: the code's place), and what it keeps after. */
  was?: Placement;
  now: Placement;
  /** Where the node was and is, to show at once. */
  from: Transform;
  to: Transform;
}

const MAX_HISTORY = 100;
const MAX_TREE_ROWS = 2000;

const placementOf = (transform: Transform): Placement => ({ position: transform.position, rotation: transform.rotation, scale: transform.scale, visible: transform.visible });
const nodeOf = (value: unknown): (Transform & { path: string; name: string; type: string }) | undefined => {
  const node = value as { path?: unknown; type?: unknown; position?: unknown } | null;
  return node && typeof node.path === "string" && typeof node.type === "string" && Array.isArray(node.position) ? (node as Transform & { path: string; name: string; type: string }) : undefined;
};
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
export function useSceneEditor({ game, client, working, reload, onFailed }: { game: GameLink; client: EngineClient; working: boolean; reload: () => void; onFailed: (message: string) => void }): SceneEditor {
  const [can, setCan] = useState<SceneEditor["can"]>(false);
  const [status, setStatus] = useState<SceneEditor["status"]>("off");
  const [tree, setTree] = useState<SceneNode[]>([]);
  const [selected, setSelected] = useState<(Transform & { path: string; name: string; type: string }) | null>(null);
  const [placements, setPlacements] = useState<Record<string, Placement>>({});
  const [tool, setTool] = useState<Tool>("translate");
  const [space, setSpace] = useState<Space>("world");
  const [snap, setSnap] = useState(() => readChoice("tibum:mode") === "simple");
  const [history, setHistory] = useState<{ undo: Edit[]; redo: Edit[] }>({ undo: [], redo: [] });
  const [saving, setSaving] = useState(0);
  /** Whether the person wants the editor on: it comes back after the game reloads. */
  const wanted = useRef(false);
  /** The node to select again once the editor is back. */
  const reselect = useRef<string | undefined>(undefined);
  const live = useRef({ snap, space, working, placements, history });
  live.current = { snap, space, working, placements, history };
  /** The scene files the editor wrote last, so their change doesn't reload the game under it. */
  const written = useRef<{ files: Set<string>; at: number }>({ files: new Set(), at: 0 });

  const post = useCallback((message: Record<string, unknown>) => game.post({ tibum: "scene", ...message }), [game]);
  const words = () => ({ editing: t("scene.badgeEditing"), locked: t("scene.badgeLocked"), translate: t("scene.tools.translate"), rotate: t("scene.tools.rotate"), scale: t("scene.tools.scale") });
  const start = useCallback(() => {
    wanted.current = true;
    setStatus("starting");
    post({ action: "start", words: words() });
  }, [post]);

  const loadPlacements = useCallback(
    () =>
      client.run("scene_list", {}).then(
        (result) => {
          const data = result.data as { file: string; nodes: Record<string, Placement> };
          written.current.files.add(data.file);
          setPlacements(data.nodes);
        },
        () => {},
      ),
    [client],
  );

  /**
   * Keeps a node's placement; the engine answers with all of them. `exact`: the placement replaces what was kept
   * (undo and redo), where scene_set otherwise keeps the fields it isn't given.
   */
  const keep = useCallback(
    async (path: string, placement: Placement | undefined, exact = false) => {
      setSaving((count) => count + 1);
      written.current.at = Date.now();
      try {
        if (exact && placement) await client.run("scene_reset", { nodes: [path] }, { yes: true });
        const result = placement ? await client.run("scene_set", { node: path, ...placement }, { yes: true }) : await client.run("scene_reset", { nodes: [path] }, { yes: true });
        const data = result.data as { file: string; nodes: Record<string, Placement> };
        written.current.files.add(data.file);
        written.current.at = Date.now();
        setPlacements(data.nodes);
      } catch (cause) {
        onFailed(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setSaving((count) => count - 1);
      }
    },
    [client, onFailed],
  );

  const record = useCallback(
    (path: string, from: Transform, to: Transform) => {
      const edit: Edit = { path, was: live.current.placements[path], now: placementOf(to), from, to };
      setHistory((now) => ({ undo: [...now.undo, edit].slice(-MAX_HISTORY), redo: [] }));
      void keep(path, edit.now);
    },
    [keep],
  );
  const undo = useCallback(() => {
    if (live.current.working) return;
    const edit = live.current.history.undo.at(-1);
    if (!edit) return;
    setHistory((now) => ({ undo: now.undo.slice(0, -1), redo: [...now.redo, edit] }));
    post({ action: "apply", path: edit.path, transform: edit.from });
    void keep(edit.path, edit.was, true);
  }, [keep, post]);
  const redo = useCallback(() => {
    if (live.current.working) return;
    const edit = live.current.history.redo.at(-1);
    if (!edit) return;
    setHistory((now) => ({ undo: [...now.undo, edit], redo: now.redo.slice(0, -1) }));
    post({ action: "apply", path: edit.path, transform: edit.to });
    void keep(edit.path, edit.now, true);
  }, [keep, post]);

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
    [game, post, record, undo, redo, loadPlacements, onFailed],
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
      onDone={stop}
    />
  ) : null;
  return { can, status, editing, toggle, setup, ownChange, side };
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
  selected: (Transform & { path: string; name: string; type: string }) | null;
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
  onDone(): void;
}) {
  const { tree, selected, placements, locked } = props;
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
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
      if (node.children.length && (needle || !closed.has(node.path))) walk(node.children, depth + 1);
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
            </div>
            <ul className="scene-tree" role="tree" aria-label={t("scene.hierarchy")}>
              {rows.map(({ node, depth }) => {
                const open = !closed.has(node.path);
                return (
                  <li key={node.path} role="treeitem" aria-selected={selected?.path === node.path} aria-expanded={node.children.length ? open : undefined}>
                    <div className={`scene-tree-row${selected?.path === node.path ? " is-selected" : ""}${node.visible ? "" : " is-hidden"}`} style={{ paddingLeft: 6 + depth * 14 }}>
                      {node.children.length ? (
                        <button
                          type="button"
                          className="scene-tree-twisty"
                          aria-label={open ? t("scene.collapse") : t("scene.expand")}
                          onClick={() =>
                            setClosed((now) => {
                              const next = new Set(now);
                              if (open) next.add(node.path);
                              else next.delete(node.path);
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
                        {node.name ? <small>{node.type}</small> : null}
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
