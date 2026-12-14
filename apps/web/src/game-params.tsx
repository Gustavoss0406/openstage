// The Parameters panel (docs/decisions.md, "Games are tuned by parameters"): beside the game, the values params.json
// defines, each with the control its kind takes. A live parameter reaches the running game at once through the bridge
// and is kept a moment later; one the game reads at start is kept and the game starts again. Keeping goes through the
// engine (omg params set), as an agent's change would.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EngineClient } from "@omg/client";
import { t } from "./i18n.ts";
import { ChevronDown, ChevronRight, RotateCcw, SlidersHorizontal, Spinner, WandSparkles, X } from "./icons.ts";
import type { GameLink } from "./native-game.tsx";
import { Button, IconButton, Input, Select, Slider, Switch } from "./ui/index.ts";

type Value = number | boolean | string;
interface Param {
  kind: "number" | "toggle" | "choice" | "color" | "text";
  value: Value;
  default?: Value;
  label?: string;
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  live?: boolean;
}
interface ParamsData {
  file: string;
  found?: boolean;
  loaded: boolean;
  params: Record<string, Param>;
  problems: string[];
}

/** How long after the last move a value is kept. */
const KEEP_AFTER_MS = 350;

export interface GameParams {
  open: boolean;
  toggle(): void;
  close(): void;
  /** Whether a change to these files is the panel's own, which the preview needn't reload for. */
  ownChange(files: readonly string[]): boolean;
  side: ReactNode;
}

export function useGameParams({ game, client, reload, onFailed, onAsk }: { game: GameLink; client: EngineClient; reload: () => void; onFailed: (message: string) => void; onAsk: (text: string) => void }): GameParams {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ParamsData>();
  /** Values moved but not kept yet, shown over what the engine said. */
  const [drafts, setDrafts] = useState<Record<string, Value>>({});
  const [saving, setSaving] = useState(0);
  /** The game in the panel loads tibum-params.js, so live values reach it. */
  const [connected, setConnected] = useState(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const written = useRef<{ files: Set<string>; at: number }>({ files: new Set(), at: 0 });
  const live = useRef({ open, data });
  live.current = { open, data };

  const take = useCallback((next: ParamsData) => {
    written.current.files.add(next.file);
    setData(next);
  }, []);
  const load = useCallback(
    () =>
      client.run("params_list", {}).then(
        (result) => take(result.data as ParamsData),
        (cause: unknown) => onFailed(cause instanceof Error ? cause.message : String(cause)),
      ),
    [client, take, onFailed],
  );
  const run = useCallback(
    async (entry: string, input: Record<string, unknown>) => {
      setSaving((count) => count + 1);
      written.current.at = Date.now();
      try {
        const next = (await client.run(entry, input, { yes: true })).data as ParamsData;
        written.current.at = Date.now();
        take(next);
        return next;
      } catch (cause) {
        onFailed(cause instanceof Error ? cause.message : String(cause));
        return undefined;
      } finally {
        setSaving((count) => count - 1);
      }
    },
    [client, take, onFailed],
  );

  useEffect(
    () =>
      game.listen((said) => {
        const message = said as { tibum?: string } | null;
        if (message?.tibum === "bridge") setConnected(false);
        else if (message?.tibum === "params-available") {
          setConnected(true);
          if (live.current.open) void load();
        }
      }),
    [game, load],
  );
  useEffect(() => {
    if (open) void load();
  }, [open, load]);
  useEffect(() => () => timers.current.forEach((timer) => clearTimeout(timer)), []);

  const change = useCallback(
    (name: string, value: Value) => {
      const param = live.current.data?.params[name];
      if (!param) return;
      setDrafts((now) => ({ ...now, [name]: value }));
      if (param.live) game.post({ tibum: "params", values: { [name]: value } });
      clearTimeout(timers.current.get(name));
      timers.current.set(
        name,
        setTimeout(() => {
          timers.current.delete(name);
          void run("params_set", { name, value: String(value) }).then((next) => {
            setDrafts(({ [name]: _kept, ...rest }) => rest);
            // A value the game reads at start shows when it starts again.
            if (next && !param.live) reload();
          });
        }, KEEP_AFTER_MS),
      );
    },
    [game, run, reload],
  );
  const reset = useCallback(
    async (names: string[] | "all") => {
      const before = live.current.data?.params ?? {};
      const next = await run("params_reset", names === "all" ? { all: true } : { names });
      if (!next) return;
      const changed = Object.entries(next.params).filter(([name, param]) => before[name] && before[name].value !== param.value);
      if (changed.some(([, param]) => !param.live)) return reload();
      game.post({ tibum: "params", values: Object.fromEntries(changed.map(([name, param]) => [name, param.value])) });
    },
    [run, game, reload],
  );
  const setup = useCallback(async () => {
    if (await run("params_setup", {})) reload();
  }, [run, reload]);

  const ownChange = useCallback((files: readonly string[]) => {
    const { files: mine, at } = written.current;
    return Date.now() - at < 5000 && files.length > 0 && files.every((file) => mine.has(file));
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((now) => !now), []);

  const side = open ? (
    <ParamsSide
      data={data}
      drafts={drafts}
      connected={connected}
      saving={saving > 0}
      onChange={change}
      onReset={(names) => void reset(names)}
      onSetup={() => void setup()}
      onAsk={() => onAsk(t("params.askPrompt"))}
      onClose={close}
    />
  ) : null;
  return { open, toggle, close, ownChange, side };
}

/** The toolbar's button. */
export function GameParamsButton({ params }: { params: GameParams }) {
  return (
    <IconButton size="sm" label={t("params.title")} active={params.open} onClick={params.toggle}>
      <SlidersHorizontal size="md" />
    </IconButton>
  );
}

function ParamsSide(props: {
  data: ParamsData | undefined;
  drafts: Record<string, Value>;
  connected: boolean;
  saving: boolean;
  onChange(name: string, value: Value): void;
  onReset(names: string[] | "all"): void;
  onSetup(): void;
  onAsk(): void;
  onClose(): void;
}) {
  const { data, drafts } = props;
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const byGroup = new Map<string, [string, Param][]>();
    for (const entry of Object.entries(data?.params ?? {})) {
      const group = entry[1].group ?? "";
      byGroup.set(group, [...(byGroup.get(group) ?? []), entry]);
    }
    return [...byGroup];
  }, [data]);
  const changed = Object.values(data?.params ?? {}).some((param) => param.default !== undefined && param.default !== param.value);

  let body: ReactNode;
  if (!data) body = <p className="scene-side-status" role="status"><Spinner size="sm" /></p>;
  else if (!data.found || !data.loaded)
    body = (
      <div className="params-empty">
        <p>{t("params.setupHint")}</p>
        <Button size="sm" variant="primary" onClick={props.onSetup}>
          {t("params.setup")}
        </Button>
      </div>
    );
  else if (!groups.length)
    body = (
      <div className="params-empty">
        <p>{t("params.empty")}</p>
        <Button size="sm" variant="secondary" icon={<WandSparkles size="xs" />} onClick={props.onAsk}>
          {t("params.ask")}
        </Button>
      </div>
    );
  else
    body = (
      <div className="params-groups">
        {groups.map(([group, entries]) => {
          const open = !closed.has(group);
          return (
            <section key={group} className="params-group" aria-label={group || t("params.general")}>
              <button
                type="button"
                className="params-group-head"
                aria-expanded={open}
                onClick={() =>
                  setClosed((now) => {
                    const next = new Set(now);
                    if (open) next.add(group);
                    else next.delete(group);
                    return next;
                  })
                }
              >
                {open ? <ChevronDown size="xs" /> : <ChevronRight size="xs" />}
                {group || t("params.general")}
              </button>
              {open
                ? entries.map(([name, param]) => (
                    <ParamRow key={name} name={name} param={param} value={drafts[name] ?? param.value} onChange={(value) => props.onChange(name, value)} onReset={() => props.onReset([name])} />
                  ))
                : null}
            </section>
          );
        })}
        {data.problems.length ? (
          <details className="scene-orphans">
            <summary>{t("params.problems", { count: data.problems.length })}</summary>
            <ul>
              {data.problems.map((problem) => (
                <li key={problem}>
                  <code>{problem}</code>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    );

  return (
    <aside className="scene-side params-side" aria-label={t("params.title")}>
      <header className="scene-side-head">
        <span className="scene-side-title">
          <SlidersHorizontal size="sm" aria-hidden="true" />
          {t("params.title")}
          {props.saving ? <Spinner size="xs" /> : null}
        </span>
        <IconButton size="sm" label={t("params.close")} onClick={props.onClose}>
          <X size="md" />
        </IconButton>
      </header>
      {data?.loaded ? (
        <p className={`params-connection${props.connected ? " is-on" : ""}`} role="status">
          <span aria-hidden="true" />
          {props.connected ? t("params.connected") : t("params.notConnected")}
        </p>
      ) : null}
      {body}
      {changed ? (
        <footer className="params-foot">
          <Button size="sm" variant="ghost" icon={<RotateCcw size="xs" />} onClick={() => props.onReset("all")}>
            {t("params.resetAll")}
          </Button>
        </footer>
      ) : null}
    </aside>
  );
}

function ParamRow({ name, param, value, onChange, onReset }: { name: string; param: Param; value: Value; onChange(value: Value): void; onReset(): void }) {
  const label = param.label || name;
  const moved = param.default !== undefined && param.default !== value;
  let control: ReactNode;
  if (param.kind === "number" && typeof value === "number") {
    const ranged = param.min !== undefined && param.max !== undefined;
    const step = param.step ?? (ranged ? (param.max! - param.min!) / 100 : 1);
    const decimals = Math.min(4, Math.max(0, -Math.floor(Math.log10(step))));
    control = ranged ? (
      <Slider label={label} value={value} min={param.min} max={param.max} step={step} format={(number) => number.toFixed(decimals)} onChange={onChange} />
    ) : (
      <Input size="sm" type="number" aria-label={label} value={String(value)} step={step} onChange={(event) => Number.isFinite(event.currentTarget.valueAsNumber) && onChange(event.currentTarget.valueAsNumber)} />
    );
  } else if (param.kind === "toggle") control = <Switch size="sm" label={label} checked={value === true} onChange={onChange} />;
  else if (param.kind === "choice") control = <Select size="sm" label={label} value={String(value)} options={(param.options ?? []).map((option) => ({ value: option, label: option }))} onChange={onChange} />;
  else if (param.kind === "color")
    control = (
      <label className="params-color">
        <input type="color" aria-label={label} value={String(value)} onChange={(event) => onChange(event.currentTarget.value)} />
        <code>{String(value)}</code>
      </label>
    );
  else control = <Input size="sm" aria-label={label} value={String(value)} onChange={(event) => onChange(event.currentTarget.value)} />;
  return (
    <div className="params-row">
      <div className="params-row-head">
        <span className="params-label" title={name}>
          {label}
        </span>
        <span className={`params-when${param.live ? " is-live" : ""}`}>{param.live ? t("params.live") : t("params.onRestart")}</span>
        {moved ? (
          <IconButton size="sm" label={t("params.reset", { value: String(param.default) })} onClick={onReset}>
            <RotateCcw size="sm" />
          </IconButton>
        ) : null}
      </div>
      {param.description ? <p className="params-description">{param.description}</p> : null}
      <div className="params-control">{control}</div>
    </div>
  );
}
