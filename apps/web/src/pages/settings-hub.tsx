// Settings › AI's Overview and Local models: every source of models in one place, in the three kinds that work
// differently: coding agents (programs with their own sign-in, sessions and tools), cloud providers (a key), and model
// runtimes on this computer (no key). Each row leads to the page that manages it; nothing here keeps state of its own.
import { useCallback, useEffect, useState } from "react";
import { navigate } from "../app.tsx";
import { engine, isLocal, onNewEvents } from "../engine.ts";
import { t } from "../i18n.ts";
import { ChevronRight, CircleX, ExternalLink, Play, RefreshCw, Spinner } from "../icons.ts";
import { Alert, Badge, Button, Empty, IconButton, Loading, useToast } from "../ui/index.ts";
import { useUser } from "./account.tsx";
import { failure, Group, Row, SettingsMark } from "./settings.tsx";
import { type AgentRow, agentStateOf } from "./settings-agents.tsx";

interface LocalModel {
  id: string;
  size?: number;
  parameters?: string;
  quantization?: string;
  vision?: boolean;
  tools?: boolean;
  contextWindow?: number;
  embedding?: boolean;
  loaded?: boolean;
}

interface LocalRuntime {
  id: string;
  title: string;
  url: string;
  installed: boolean;
  running: boolean;
  startable: boolean;
  models: LocalModel[];
  site: string;
  problem?: string;
  notes: { code: string; text: string }[];
  /** The provider that uses it, and its models there. */
  provider?: string;
  used?: string[];
}

interface CloudProvider {
  id: string;
  title: string;
  kinds: string[];
  set: boolean;
  enabled: boolean;
  custom?: { url: string };
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes < 10 * 1024 ** 3 ? 1 : 0)} GB`;
/** A model that weighs more than this share of memory won't run well beside everything else. */
const TIGHT = 0.6;

/** What the engine said, listed again when something changes: a key, a plugin, a runtime started, or the window back in view. */
function useListed<T>(entry: string, pick: (data: any) => T) {
  const [value, setValue] = useState<T>();
  const [failed, setFailed] = useState<string>();
  const load = useCallback(async () => {
    try {
      setValue(pick((await engine.run(entry, {})).data));
      setFailed(undefined);
    } catch (cause) {
      setFailed(failure(cause));
    }
  }, [entry]);
  useEffect(() => {
    void load();
    addEventListener("focus", load);
    const off = onNewEvents((event) => (event.type === "providers.changed" || event.type === "plugin.changed") && void load());
    return () => {
      removeEventListener("focus", load);
      off();
    };
  }, [load]);
  return { value, failed, load };
}

function useRuntimes() {
  const listed = useListed("local_models", (data) => data as { runtimes: LocalRuntime[]; memory: number });
  return { runtimes: listed.value?.runtimes, memory: listed.value?.memory, failed: listed.failed, load: listed.load };
}

/** Runs one action at a time, says how it went, and lists again. */
function useAction(load: () => Promise<void>) {
  const toast = useToast();
  const [busy, setBusy] = useState<string>();
  const act = async (key: string, work: () => Promise<{ text?: string } | undefined>, done?: string) => {
    setBusy(key);
    try {
      const result = await work();
      if (done) toast({ title: done, ...(result?.text ? { description: result.text } : {}) });
      await load();
    } catch (cause) {
      toast({ title: t("settings.hub.actionFailed"), description: failure(cause), tone: "danger" });
    } finally {
      setBusy(undefined);
    }
  };
  return { busy, act };
}

const runtimeState = (runtime: LocalRuntime) =>
  runtime.running
    ? { tone: "success" as const, label: t("settings.local.running", { count: runtime.models.filter((model) => !model.embedding).length }) }
    : runtime.installed
      ? { tone: "outline" as const, label: t("settings.local.stopped") }
      : { tone: "outline" as const, label: t("settings.local.absent") };

/** A runtime's start button or its download link, as it needs. */
function RuntimeAction({ runtime, busy, start }: { runtime: LocalRuntime; busy?: string; start: (runtime: LocalRuntime) => void }) {
  if (runtime.running) return null;
  if (runtime.startable)
    return (
      <Button size="sm" variant="secondary" icon={busy === `start:${runtime.id}` ? <Spinner size="sm" /> : <Play size="sm" />} disabled={Boolean(busy)} onClick={() => start(runtime)}>
        {t("settings.local.start")}
      </Button>
    );
  if (!runtime.installed)
    return (
      <a className="ui-button ui-button-secondary ui-button-sm" href={runtime.site} target="_blank" rel="noreferrer">
        {t("settings.local.get")}
        <ExternalLink size="sm" />
      </a>
    );
  return null;
}

/** Settings › AI › Overview: the three kinds of AI and how each stands on this computer. */
export function AiOverview() {
  const agents = useListed("agents", (data) => (data as { agents: AgentRow[] }).agents);
  const providers = useListed("providers", (data) => data as { providers: CloudProvider[]; tibum: { signedIn: boolean; enabled: boolean; models: string[] } });
  const local = useRuntimes();
  const user = useUser();
  const loadAll = async () => void (await Promise.all([agents.load(), providers.load(), local.load()]));
  const { busy, act } = useAction(loadAll);
  const [tested, setTested] = useState<Record<string, { ok: boolean; text: string }>>({});
  useEffect(() => void providers.load(), [providers.load, user?.id]);
  const test = async (provider: CloudProvider) => {
    setTested((before) => ({ ...before, [provider.id]: { ok: true, text: t("settings.hub.testing") } }));
    try {
      const result = await engine.run("provider_fetch_models", { provider: provider.id });
      const count = ((result.data as { models?: string[] }).models ?? []).length;
      setTested((before) => ({ ...before, [provider.id]: { ok: true, text: t("settings.hub.works", { count }) } }));
    } catch (cause) {
      setTested((before) => ({ ...before, [provider.id]: { ok: false, text: failure(cause) } }));
    }
  };
  const start = (runtime: LocalRuntime) => void act(`start:${runtime.id}`, () => engine.run("local_model_start", { runtime: runtime.id }), t("settings.local.started", { name: runtime.title }));
  const [showAbsent, setShowAbsent] = useState(false);
  const absent = agents.value?.filter((agent) => !agent.installed) ?? [];
  const connected = providers.value?.providers.filter((provider) => provider.set) ?? [];
  const own = providers.value?.tibum;
  return (
    <>
      <p className="settings-hub-lead">{t("settings.hub.lead")}</p>
      <Group
        title={t("settings.hub.agents")}
        description={t("settings.hub.agentsHint")}
        actions={
          <IconButton size="sm" label={t("settings.agentsRescan")} onClick={() => void loadAll()}>
            <RefreshCw size="sm" />
          </IconButton>
        }
      >
        {agents.failed ? <Alert tone="danger" title={agents.failed} /> : null}
        {!agents.value && !agents.failed ? <Loading /> : null}
        {agents.value?.filter((agent) => agent.installed || showAbsent).map((agent) => {
          const state = !agent.installed
            ? { tone: "outline" as const, label: t("settings.hub.notInstalled") }
            : agent.needs === "signIn"
              ? { tone: "outline" as const, label: t("settings.agentSignedOut") }
              : agent.needs === "key"
                ? { tone: "outline" as const, label: t("settings.hub.noModel") }
                : { tone: "success" as const, label: t("settings.hub.ready") };
          return (
            <Row
              key={agent.name}
              icon={<SettingsMark id={agent.name} name={agent.title} />}
              title={
                <>
                  {agent.title}
                  <Badge tone={state.tone}>{state.label}</Badge>
                </>
              }
              description={agent.installed ? agentStateOf(agent) || t(agent.name === "pi" ? "settings.hub.piHint" : "settings.hub.ownAccount") : agent.install ? t("settings.hub.installWith", { command: agent.install.command }) : t("settings.agentNotFound")}
              onClick={() => navigate(`/settings/agents/${encodeURIComponent(agent.name)}`)}
            >
              <ChevronRight size="md" />
            </Row>
          );
        })}
        {absent.length && !showAbsent ? (
          <Row title={t("settings.hub.installable", { count: absent.length })} description={absent.map((agent) => agent.title).join(", ")}>
            <Button size="sm" variant="ghost" onClick={() => setShowAbsent(true)}>
              {t("settings.hub.showAll")}
            </Button>
          </Row>
        ) : null}
        <Row title={t("settings.agentsOther")} description={t("settings.agentsOtherHint")}>
          <Button size="sm" variant="ghost" onClick={() => navigate("/plugins")}>
            {t("settings.agentsOtherOpen")}
          </Button>
        </Row>
      </Group>
      <Group title={t("settings.hub.cloud")} description={t("settings.hub.cloudHint")}>
        {providers.failed ? <Alert tone="danger" title={providers.failed} /> : null}
        {!providers.value && !providers.failed ? <Loading /> : null}
        {own ? (
          <Row
            icon={<SettingsMark id="tibum" name="OpenStage" />}
            title={
              <>
                {t("settings.hub.ownModels")}
                <Badge tone={own.signedIn && own.enabled ? "success" : "outline"}>{own.signedIn ? (own.enabled ? t("settings.hub.connected") : t("settings.hub.disabled")) : t("settings.hub.signInNeeded")}</Badge>
              </>
            }
            description={own.signedIn ? t("settings.hub.models", { count: own.models.length }) : t("settings.hub.ownModelsHint")}
            onClick={() => navigate("/settings/providers")}
          >
            <ChevronRight size="md" />
          </Row>
        ) : null}
        {connected.map((provider) => {
          const result = tested[provider.id];
          return (
            <Row
              key={provider.id}
              icon={<SettingsMark id={provider.id} name={provider.title} />}
              title={
                <>
                  {provider.title}
                  {!provider.enabled ? (
                    <Badge tone="outline">{t("settings.hub.disabled")}</Badge>
                  ) : result && result.text !== t("settings.hub.testing") ? (
                    <Badge tone={result.ok ? "success" : "danger"}>{result.ok ? t("settings.hub.working") : t("settings.hub.failing")}</Badge>
                  ) : (
                    <Badge tone="neutral">{t("settings.hub.keySaved")}</Badge>
                  )}
                </>
              }
              description={result?.text ?? provider.kinds.map((kind) => t(`settings.hub.kind.${kind}`)).join(" · ")}
              onClick={() => navigate(`/settings/providers/${encodeURIComponent(provider.id)}`)}
            >
              {provider.kinds.includes("language") && provider.enabled && isLocal() ? (
                <Button size="sm" variant="ghost" disabled={result?.text === t("settings.hub.testing")} icon={result?.text === t("settings.hub.testing") ? <Spinner size="sm" /> : undefined} onClick={() => void test(provider)}>
                  {t("settings.hub.test")}
                </Button>
              ) : null}
              <ChevronRight size="md" />
            </Row>
          );
        })}
        <Row title={t("settings.hub.addProvider")} description={t("settings.hub.addProviderHint")}>
          <Button size="sm" variant="ghost" onClick={() => navigate("/settings/providers")}>
            {t("settings.nav.providers")}
          </Button>
        </Row>
      </Group>
      <Group title={t("settings.hub.local")} description={t("settings.hub.localHint")}>
        {local.failed ? <Alert tone="danger" title={local.failed} /> : null}
        {!local.runtimes && !local.failed ? <Loading /> : null}
        {local.runtimes?.map((runtime) => {
          const state = runtimeState(runtime);
          return (
            <Row
              key={runtime.id}
              icon={<SettingsMark id={runtime.id} name={runtime.title} />}
              title={
                <>
                  {runtime.title}
                  <Badge tone={state.tone}>{state.label}</Badge>
                  {runtime.provider ? <Badge tone="outline">{t("settings.local.inUse")}</Badge> : null}
                </>
              }
              description={runtime.running ? <code>{runtime.url}</code> : runtime.installed ? t("settings.local.stoppedHint") : t("settings.local.absentHint")}
              onClick={() => navigate("/settings/local")}
            >
              <RuntimeAction runtime={runtime} busy={busy} start={start} />
              <ChevronRight size="md" />
            </Row>
          );
        })}
      </Group>
    </>
  );
}

/** Settings › AI › Local models: each runtime, its models and what they can do, and using them in chats with Pi. */
export function LocalModels() {
  const { runtimes, memory, failed, load } = useRuntimes();
  const { busy, act } = useAction(load);
  if (!runtimes) return failed ? <Empty fill tone="error" icon={<CircleX size="md" />} title={t("settings.local.failed")} description={failed} action={<Button onClick={() => void load()}>{t("common.retry")}</Button>} /> : <Loading />;
  const start = (runtime: LocalRuntime) => void act(`start:${runtime.id}`, () => engine.run("local_model_start", { runtime: runtime.id }), t("settings.local.started", { name: runtime.title }));
  const use = (runtime: LocalRuntime) => void act(`use:${runtime.id}`, () => engine.run("local_model_use", { runtime: runtime.id }), t("settings.local.used", { name: runtime.title }));
  const local = isLocal();
  return (
    <>
      <p className="settings-hub-lead">{t("settings.local.lead", { memory: memory ? gb(memory) : "?" })}</p>
      {failed ? <Alert tone="danger" title={failed} /> : null}
      {runtimes.map((runtime, index) => {
        const state = runtimeState(runtime);
        const usable = runtime.models.filter((model) => !model.embedding && model.tools !== false);
        return (
          <Group
            key={runtime.id}
            title={runtime.title}
            actions={
              index ? undefined : <IconButton size="sm" label={t("settings.agentsRescan")} onClick={() => void load()}>
                <RefreshCw size="sm" />
              </IconButton>
            }
          >
            <Row
              icon={<SettingsMark id={runtime.id} name={runtime.title} />}
              title={
                <>
                  {t("settings.local.service")}
                  <Badge tone={state.tone}>{state.label}</Badge>
                </>
              }
              description={runtime.running ? <code>{runtime.url}</code> : runtime.installed ? (runtime.problem ? t("settings.local.notAnswering", { url: runtime.url }) : t("settings.local.stoppedHint")) : t("settings.local.absentHint")}
            >
              {local ? <RuntimeAction runtime={runtime} busy={busy} start={start} /> : null}
              {runtime.running && usable.length && local ? (
                <Button size="sm" variant={runtime.provider ? "ghost" : "primary"} icon={busy === `use:${runtime.id}` ? <Spinner size="sm" /> : undefined} disabled={Boolean(busy)} onClick={() => use(runtime)}>
                  {runtime.provider ? t("settings.local.update") : t("settings.local.use")}
                </Button>
              ) : null}
              {runtime.provider ? (
                <Button size="sm" variant="ghost" onClick={() => navigate(`/settings/providers/${encodeURIComponent(runtime.provider!)}`)}>
                  {t("settings.local.provider")}
                </Button>
              ) : null}
            </Row>
            {runtime.running && !runtime.models.length ? <Row title={t("settings.local.noModels")} description={t("settings.local.noModelsHint", { name: runtime.title })} /> : null}
            {runtime.models.map((model) => {
              const details = [model.parameters, model.quantization, model.size ? gb(model.size) : undefined, model.contextWindow ? t("settings.local.context", { count: Math.round(model.contextWindow / 1024) }) : undefined].filter(Boolean).join(" · ");
              const tight = Boolean(memory && model.size && model.size > memory * TIGHT);
              return (
                <Row
                  key={model.id}
                  title={
                    <>
                      {model.id}
                      {runtime.used?.includes(model.id) ? <Badge tone="success">{t("settings.local.inUse")}</Badge> : null}
                      {model.embedding ? <Badge tone="outline">{t("settings.local.embedding")}</Badge> : null}
                      {model.tools ? <Badge tone="neutral">{t("settings.local.tools")}</Badge> : null}
                      {model.tools === false && !model.embedding ? <Badge tone="danger">{t("settings.local.noTools")}</Badge> : null}
                      {model.vision ? <Badge tone="neutral">{t("settings.local.vision")}</Badge> : null}
                      {model.loaded ? <Badge tone="outline">{t("settings.local.loaded")}</Badge> : null}
                    </>
                  }
                  description={[details, tight ? t("settings.local.tight", { memory: gb(memory!) }) : undefined, model.tools === false && !model.embedding ? t("settings.local.noToolsHint") : undefined].filter(Boolean).join(" — ")}
                />
              );
            })}
            {runtime.notes.map((note) => (
              <Row key={note.code} title={t("settings.local.note")} description={withCode(t(`settings.local.notes.${note.code}`) === `settings.local.notes.${note.code}` ? note.text : t(`settings.local.notes.${note.code}`))} />
            ))}
          </Group>
        );
      })}
    </>
  );
}

/** A note's `commands`, marked in its text with backticks, in the detail face. */
function withCode(text: string) {
  return text.split("`").map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}
