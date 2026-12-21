// First-run 3-step setup (onboarding.tsx): Step 1 asks the language and how much the person has made games, with
// the perched pixel wizard; Step 2 connects AI: the person's own coding agent first (Claude Code and Codex, then the open
// agents, connected to their own accounts), then an OpenStage account or a provider's key; Step 3 asks, strongly recommended
// but skippable, for the person's own Sketchfab API token, the widest model library agents can use; Step 4 picks the studio
// mode (Simple or Pro, suggested by step 1), which shows or hides the advanced pages. Theme and palette are in Settings › Appearance. Reopening from Settings › About runs in
// replay mode and returns there without resetting the saved completion flag.
import { type FormEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { navigate } from "../app.tsx";
import { BrandLogo } from "../brand/brand-logo.tsx";
import { keepChoice, readChoice } from "../choices.ts";
import { engine, isLocal, onNewEvents } from "../engine.ts";
import { type Language, language, setLanguage, t } from "../i18n.ts";
import { ArrowLeft, Check, ExternalLink, Key, LogIn, Search, Spinner, X } from "../icons.ts";
import { applyStudioMode, type StudioMode } from "../sidebar-entries.tsx";
import { Avatar, Button, Dither, IconButton, Input, SegmentedControl, type DitherGlow } from "../ui/index.ts";

/** The dither's light: brightest in the top-right corner, a fainter one bottom-left, the card's middle dark. */
const ONBOARDING_GLOWS: DitherGlow[] = [
  { x: 1, y: 0, reach: 0.75 },
  { x: 0, y: 1, reach: 0.55, strength: 0.75 },
];
import { openSignIn, useUser } from "./account.tsx";
import { WithCommand } from "./parts.tsx";
import { SketchfabKeyForm, SketchfabKeySet, useSketchfabKey } from "./sketchfab-key.tsx";
import { failure, SettingsMark } from "./settings.tsx";

type Step = "profile" | "connect" | "models" | "studio";
const STEPS: readonly Step[] = ["profile", "connect", "models", "studio"];
/** How much the person has made games, from never to writing code; the first two start in Simple mode. */
const LEVELS = ["new", "casual", "engine", "dev"] as const;
type Level = (typeof LEVELS)[number];
const GOALS = ["fun", "learn", "publish", "work"] as const;
const suggestedMode = (level: Level): StudioMode => (level === "new" || level === "casual" ? "simple" : "pro");
/** The agents listed first, as the model menu does; the open ones follow. */
const LEADING_AGENTS = ["claude", "codex"];

interface AgentRow {
  name: string;
  title: string;
  installed: boolean;
  default: boolean;
  hidden: boolean;
  needs?: "signIn" | "key";
  install?: { command: string; url: string; signIn: string };
  /** It signs in from OpenStage, with its own sign-in page. */
  connects?: boolean;
}

interface ProviderRow {
  id: string;
  title: string;
  kinds: string[];
  set: boolean;
  enabled: boolean;
  custom?: { url: string };
  keyUrl?: string;
}

const POPULAR_PROVIDERS = new Set(["openai", "anthropic", "google", "deepseek", "openrouter", "xai", "minimax", "moonshot", "zhipu"]);

export function Onboarding({ replaying = false, onFinish, onClose }: { replaying?: boolean; onFinish: () => void; onClose?: () => void }) {
  const [step, setStep] = useState<Step>("profile");
  const [lang, setLang] = useState<Language>(language);
  const [level, setLevel] = useState<Level>(() => (LEVELS as readonly string[]).includes(readChoice("tibum:level") ?? "") ? (readChoice("tibum:level") as Level) : "new");
  const [goal, setGoal] = useState<string>(() => readChoice("tibum:goal") ?? "fun");
  const [mode, setMode] = useState<StudioMode>(() => (readChoice("tibum:mode") === "pro" ? "pro" : readChoice("tibum:mode") === "simple" ? "simple" : suggestedMode(level)));

  const user = useUser();
  const [agents, setAgents] = useState<AgentRow[]>();
  const [providers, setProviders] = useState<ProviderRow[]>();
  const [ownModels, setOwnModels] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [editingProvider, setEditingProvider] = useState<string>();
  const [keyDraft, setKeyDraft] = useState("");
  const [saving, setSaving] = useState<string>();
  const [error, setError] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);

  const loadConnect = useCallback(() => {
    void Promise.all([
      engine.run("agents", {}).then((result) => (result.data as { agents: AgentRow[] }).agents, () => [] as AgentRow[]),
      engine.run("providers", {}).then((result) => result.data as { providers: ProviderRow[]; tibum?: { signedIn: boolean; models: string[] } }, () => ({ providers: [] as ProviderRow[], tibum: undefined })),
    ]).then(([loadedAgents, loadedProviders]) => {
      setAgents(loadedAgents);
      setProviders(loadedProviders.providers);
      setOwnModels(loadedProviders.tibum?.models ?? []);
    });
  }, []);

  useEffect(() => {
    if (step !== "connect") return;
    loadConnect();
    addEventListener("focus", loadConnect);
    const stop = onNewEvents((event) => (event.type === "providers.changed" || event.type === "catalog.changed" || event.type === "account.changed") && loadConnect());
    return () => {
      removeEventListener("focus", loadConnect);
      stop();
    };
  }, [step, loadConnect]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  // Pi runs on a provider's key, below; the others on the person's own account.
  const codingAgents = (agents ?? []).filter((each) => each.name !== "pi" && !each.hidden);
  const installedAgents = codingAgents.filter((each) => each.installed);
  const readiness = (agent: AgentRow) => (!agent.installed ? 2 : agent.needs ? 1 : 0);
  const leadingAgents = codingAgents.filter((each) => LEADING_AGENTS.includes(each.name));
  const openAgents = codingAgents.filter((each) => !LEADING_AGENTS.includes(each.name)).sort((a, b) => readiness(a) - readiness(b));
  const languageProviders = (providers ?? []).filter((each) => each.kinds.includes("language") && each.enabled !== false);
  const hasOwnSubscription = Boolean(user && ownModels.length > 0);
  const ready =
    hasOwnSubscription ||
    installedAgents.some((each) => each.needs !== "signIn") ||
    languageProviders.some((each) => each.set);

  const selectAgent = async (name: string) => {
    setSaving(`agent:${name}`);
    setError(undefined);
    try {
      await engine.run("config_set", { key: "chat.agent", value: name });
      loadConnect();
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setSaving(undefined);
    }
  };

  const connectAgent = async (name: string) => {
    setSaving(`connect:${name}`);
    setError(undefined);
    try {
      await engine.run("chat_connect", { agent: name });
      loadConnect();
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setSaving(undefined);
    }
  };

  /** An agent's row: ready to use, to connect to the person's account, to sign in in a terminal, or to install. */
  const agentRow = (agent: AgentRow) => {
    const status = !agent.installed
      ? agent.install
        ? <WithCommand text="onboarding.agentGet" command={agent.install.command} />
        : t("onboarding.agentMissing")
      : agent.needs === "signIn"
        ? agent.connects
          ? t("onboarding.agentConnectHint")
          : <WithCommand text="onboarding.agentSignIn" command={agent.install?.signIn ?? ""} />
        : t("onboarding.agentReady");
    return (
      <div key={agent.name} className="onboarding-row">
        <div className="onboarding-row-main">
          <SettingsMark id={agent.name} name={agent.title} />
          <span className="onboarding-row-copy">
            <strong>{agent.title}</strong>
            <small>{status}</small>
          </span>
        </div>
        {!agent.installed ? (
          agent.install ? (
            <a className="onboarding-install" href={agent.install.url} target="_blank" rel="noreferrer">
              {t("onboarding.howToInstall")}
              <ExternalLink size="xs" aria-hidden="true" />
            </a>
          ) : null
        ) : agent.needs === "signIn" ? (
          agent.connects ? (
            <Button size="sm" variant="secondary" disabled={saving === `connect:${agent.name}`} icon={saving === `connect:${agent.name}` ? <Spinner size="xs" /> : <LogIn size="sm" />} onClick={() => void connectAgent(agent.name)}>
              {saving === `connect:${agent.name}` ? t("onboarding.connecting") : t("onboarding.connect")}
            </Button>
          ) : null
        ) : agent.default ? (
          <span className="onboarding-ready-tag">
            <Check size="xs" />
            {t("onboarding.selected")}
          </span>
        ) : (
          <Button size="sm" variant="secondary" disabled={saving === `agent:${agent.name}`} onClick={() => void selectAgent(agent.name)}>
            {saving === `agent:${agent.name}` ? <Spinner size="xs" /> : t("onboarding.useAgent")}
          </Button>
        )}
      </div>
    );
  };

  const saveKey = async (event: FormEvent, providerId: string) => {
    event.preventDefault();
    if (!isLocal()) return;
    const value = keyDraft.trim();
    if (!value) return;
    setSaving(`provider:${providerId}`);
    setError(undefined);
    try {
      await engine.run("provider_key", { provider: providerId, value });
      setEditingProvider(undefined);
      setKeyDraft("");
      loadConnect();
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setSaving(undefined);
    }
  };

  const chooseLevel = (next: Level) => {
    setLevel(next);
    setMode(suggestedMode(next));
    keepChoice("tibum:level", next);
  };

  const finish = async () => {
    keepChoice("tibum:mode", mode);
    setSaving("mode");
    try {
      await applyStudioMode(mode);
    } catch (cause) {
      // The sidebar keeps its pages; the mode can be set again in Settings.
      setError(failure(cause));
    } finally {
      setSaving(undefined);
    }
    onFinish();
  };

  const keyRow = (provider: ProviderRow) => {
    const open = editingProvider === provider.id;
    const busy = saving === `provider:${provider.id}`;
    return (
      <div key={provider.id} className="onboarding-provider-item">
        <div className="onboarding-row">
          <div className="onboarding-row-main">
            <SettingsMark id={provider.id} name={provider.title} />
            <span className="onboarding-row-copy">
              <strong>{provider.title}</strong>
            </span>
          </div>
          {provider.set ? (
            <span className="onboarding-ready-tag">
              <Check size="xs" />
              {t("onboarding.agentReady")}
            </span>
          ) : (
            <span className="onboarding-row-actions">
              <Button
                size="sm"
                variant={open ? "ghost" : "secondary"}
                icon={open ? undefined : <Key size="xs" />}
                onClick={() => {
                  setEditingProvider(open ? undefined : provider.id);
                  setKeyDraft("");
                  setError(undefined);
                }}
              >
                {open ? t("common.cancel") : t("onboarding.configure")}
              </Button>
            </span>
          )}
        </div>
        {open ? (
          <form className="onboarding-key-form" onSubmit={(event) => void saveKey(event, provider.id)}>
            <Input size="sm" type="password" autoFocus placeholder={t("settings.providerApiKey")} value={keyDraft} disabled={busy} onChange={(event) => setKeyDraft(event.target.value)} />
            <Button size="sm" variant="primary" type="submit" disabled={busy || !keyDraft.trim()} icon={busy ? <Spinner size="xs" /> : undefined}>
              {t("common.save")}
            </Button>
          </form>
        ) : null}
      </div>
    );
  };

  const trimmedQuery = query.trim().toLowerCase();
  const matchedProviders = languageProviders.filter((each) => !trimmedQuery || `${each.title} ${each.id}`.toLowerCase().includes(trimmedQuery));
  const primaryProviders = trimmedQuery || showAllProviders ? matchedProviders : matchedProviders.filter((each) => each.set || POPULAR_PROVIDERS.has(each.id));
  const hiddenCount = Math.max(0, matchedProviders.length - primaryProviders.length);

  return (
    <main className={`onboarding onboarding-${step}`} aria-label={t("onboarding.gettingStarted")}>
      <Dither className="onboarding-dither" glows={ONBOARDING_GLOWS} />
      {replaying && onClose ? (
        <IconButton size="sm" className="onboarding-close" label={t("common.close")} onClick={onClose}>
          <X size="md" />
        </IconButton>
      ) : null}

      <div className="onboarding-window">
      <header className="onboarding-bar">
        <span className="onboarding-bar-brand">
          <BrandLogo size={20} />
          <span>OpenStage</span>
        </span>
        <span className="onboarding-bar-step">
          {String(STEPS.indexOf(step) + 1).padStart(2, "0")} / {String(STEPS.length).padStart(2, "0")}
        </span>
      </header>
      <div className="onboarding-content">
        {step === "profile" ? (
          <div className="onboarding-stage onboarding-stage-welcome">
            <div className="onboarding-hero">
              <h1 ref={heading} tabIndex={-1}>
                {t("onboarding.welcome")}
              </h1>
            </div>

            <div className="onboarding-card onboarding-welcome-card">
              <div className="onboarding-pref-row">
                <span className="section-label">{t("account.language")}</span>
                <SegmentedControl<Language>
                  size="sm"
                  label={t("account.language")}
                  value={lang}
                  onChange={(next) => {
                    setLang(next);
                    setLanguage(next);
                  }}
                  options={[
                    { value: "pt-BR", label: "Português" },
                    { value: "en", label: "English" },
                    { value: "zh-CN", label: "简体中文" },
                  ]}
                />
              </div>

              <div className="onboarding-divider" aria-hidden="true" />

              <div className="onboarding-pref-block">
                <span className="section-label">{t("onboarding.whoAreYou")}</span>
                <div className="onboarding-choice-grid" role="radiogroup" aria-label={t("onboarding.whoAreYou")}>
                  {LEVELS.map((value) => (
                    <button key={value} type="button" role="radio" aria-checked={level === value} className={`onboarding-theme-tile onboarding-choice${level === value ? " is-selected" : ""}`} onClick={() => chooseLevel(value)}>
                      <strong>{t(`onboarding.levels.${value}`)}</strong>
                      <small>{t(`onboarding.levels.${value}Hint`)}</small>
                    </button>
                  ))}
                </div>
              </div>

              <div className="onboarding-pref-row">
                <span className="section-label">{t("onboarding.goal")}</span>
                <SegmentedControl<string> size="sm" label={t("onboarding.goal")} value={goal} onChange={(next) => {
                    setGoal(next);
                    keepChoice("tibum:goal", next);
                  }} options={GOALS.map((value) => ({ value, label: t(`onboarding.goals.${value}`) }))} />
              </div>
            </div>
          </div>
        ) : step === "models" ? (
          <ModelsStep heading={heading} />
        ) : step === "studio" ? (
          <div className="onboarding-stage onboarding-stage-welcome">
            <div className="onboarding-hero">
              <h1 ref={heading} tabIndex={-1}>
                {t("onboarding.modeTitle")}
              </h1>
            </div>
            {error ? (
              <p className="onboarding-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="onboarding-card onboarding-welcome-card">
              <div className="onboarding-choice-grid onboarding-choice-grid-2" role="radiogroup" aria-label={t("onboarding.modeTitle")}>
                {(["simple", "pro"] as const).map((value) => (
                  <button key={value} type="button" role="radio" aria-checked={mode === value} className={`onboarding-theme-tile onboarding-choice${mode === value ? " is-selected" : ""}`} onClick={() => setMode(value)}>
                    <strong>
                      {t(`onboarding.modes.${value}`)}
                      {suggestedMode(level) === value ? <span className="onboarding-ready-tag">{t("onboarding.recommended")}</span> : null}
                    </strong>
                    <small>{t(`onboarding.modes.${value}Hint`)}</small>
                  </button>
                ))}
              </div>
              <div className="onboarding-divider" aria-hidden="true" />
              <p className="onboarding-card-status">
                {ready ? <Check size="sm" aria-hidden="true" /> : null}
                {ready ? t("onboarding.aiReady") : t("onboarding.aiLater")}
              </p>
            </div>
          </div>
        ) : (
          <div className="onboarding-stage onboarding-stage-connect">
            <div className="onboarding-hero">
              <h1 ref={heading} tabIndex={-1}>
                {t("onboarding.chooseProvider")}
              </h1>
            </div>

            {error ? (
              <p className="onboarding-error" role="alert">
                {error}
              </p>
            ) : null}

            <div className="onboarding-connect-stack">
              {/* 1. The person's own coding agent: the leading ones, then the open ones */}
              <section className="onboarding-section" aria-label={t("onboarding.agentsSection")}>
                <div className="onboarding-section-head">
                  <span className="onboarding-section-title">{t("onboarding.agentsSection")}</span>
                  <span className="onboarding-section-note">{t("onboarding.agentsNote")}</span>
                </div>
                {!agents ? (
                  <div className="onboarding-card">
                    <p className="onboarding-card-status" role="status">
                      <Spinner size="sm" />
                      {t("onboarding.loadingAgents")}
                    </p>
                  </div>
                ) : (
                  <>
                    {leadingAgents.length ? (
                      <div className="onboarding-card" role="group" aria-label={t("onboarding.leadingAgents")}>
                        <span className="onboarding-card-label">{t("onboarding.leadingAgents")}</span>
                        {leadingAgents.map(agentRow)}
                      </div>
                    ) : null}
                    {openAgents.length ? (
                      <div className="onboarding-card" role="group" aria-label={t("onboarding.openAgents")}>
                        <span className="onboarding-card-label">{t("onboarding.openAgents")}</span>
                        {openAgents.map(agentRow)}
                      </div>
                    ) : null}
                  </>
                )}
              </section>

              {/* 2. OpenStage Account */}
              <section className="onboarding-section" aria-label={t("onboarding.accountSection")}>
                <div className="onboarding-section-head">
                  <span className="onboarding-section-title">{t("onboarding.accountSection")}</span>
                </div>
                <div className="onboarding-card">
                  <div className="onboarding-row">
                    <div className="onboarding-row-main">
                      {user ? (
                        <Avatar name={user.name ?? user.email ?? t("account.you")} src={user.avatarUrl} size={28} />
                      ) : (
                        <span className="onboarding-row-mark" aria-hidden="true">
                          <BrandLogo size={24} />
                        </span>
                      )}
                      <span className="onboarding-row-copy">
                        <strong>{user ? (user.name ?? user.email ?? t("account.you")) : t("onboarding.signInTibum")}</strong>
                        <small>{hasOwnSubscription ? t("onboarding.accountReady") : user ? t("onboarding.accountNoPlan") : t("onboarding.signInTibumHint")}</small>
                      </span>
                    </div>
                    {hasOwnSubscription ? (
                      <span className="onboarding-ready-tag">
                        <Check size="xs" />
                        {t("onboarding.agentReady")}
                      </span>
                    ) : user ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          onFinish();
                          navigate("/settings/account");
                        }}
                      >
                        {t("settings.account.viewPlans")}
                      </Button>
                    ) : (
                      <Button size="sm" variant="primary" icon={<LogIn size="sm" />} onClick={openSignIn}>
                        {t("sidebar.signIn")}
                      </Button>
                    )}
                  </div>
                </div>
              </section>

              {/* 3. Model Providers for built-in Pi */}
              <section className="onboarding-section" aria-label={t("onboarding.providers")}>
                <div className="onboarding-section-head">
                  <span className="onboarding-section-title">{t("onboarding.providers")}</span>
                  <span className="onboarding-section-note">{t("onboarding.keyLocal")}</span>
                </div>
                <div className="onboarding-card onboarding-provider-card">
                  <label className="onboarding-search">
                    <Search size="sm" aria-hidden="true" />
                    <input type="search" aria-label={t("onboarding.searchProviders")} placeholder={t("onboarding.searchProviders")} value={query} onChange={(event) => setQuery(event.target.value)} />
                  </label>
                  {!providers ? (
                    <p className="onboarding-card-status" role="status">
                      <Spinner size="sm" />
                      {t("onboarding.loadingProviders")}
                    </p>
                  ) : primaryProviders.length ? (
                    <div className="onboarding-provider-list">
                      {primaryProviders.map((provider) => keyRow(provider))}
                      {hiddenCount > 0 ? (
                        <button type="button" className="onboarding-more-providers" onClick={() => setShowAllProviders(true)}>
                          {t("onboarding.moreProviders", { count: hiddenCount })}
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <p className="onboarding-card-status">{t("onboarding.noProviders")}</p>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}
      </div>

      <footer className="onboarding-footer">
        <span className="onboarding-footer-start">
          {STEPS.indexOf(step) > 0 ? (
            <Button variant="ghost" size="sm" icon={<ArrowLeft size="sm" />} onClick={() => setStep(STEPS[STEPS.indexOf(step) - 1]!)}>
              {t("onboarding.back")}
            </Button>
          ) : null}
          {!replaying ? (
            <Button variant="ghost" size="sm" onClick={() => void finish()}>
              {t("onboarding.skipStep")}
            </Button>
          ) : null}
        </span>
        {step === "studio" ? (
          <Button variant="primary" className="onboarding-cta" disabled={saving === "mode"} onClick={() => void finish()}>
            {t("onboarding.enterStudio")}
          </Button>
        ) : (
          <Button variant={step === "connect" && !ready ? "secondary" : "primary"} className="onboarding-cta" onClick={() => setStep(step === "profile" ? "connect" : step === "connect" ? "models" : "studio")}>
            {t("onboarding.continue")}
          </Button>
        )}
        <div className="onboarding-progress" role="tablist" aria-label={t("onboarding.gettingStarted")}>
          {STEPS.map((each, index) => (
            <button
              key={each}
              type="button"
              role="tab"
              aria-selected={step === each}
              aria-label={t("onboarding.step", { number: index + 1, title: t(each === "profile" ? "onboarding.welcomeStep" : each === "connect" ? "onboarding.providerStep" : each === "models" ? "onboarding.modelsStep" : "onboarding.studioStep") })}
              className={step === each ? "is-current" : undefined}
              onClick={() => setStep(each)}
            />
          ))}
        </div>
      </footer>
      </div>
    </main>
  );
}

/** Step 3: the person's own Sketchfab token, recommended; Continue goes on without it, as things are. */
function ModelsStep({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  const [set, reload] = useSketchfabKey();
  const [account, setAccount] = useState<string>();
  return (
    <div className="onboarding-stage onboarding-stage-welcome">
      <div className="onboarding-hero">
        <h1 ref={heading} tabIndex={-1}>
          {t("onboarding.modelsTitle")}
          <span className="onboarding-ready-tag">{t("onboarding.recommended")}</span>
        </h1>
      </div>
      <div className="onboarding-card onboarding-welcome-card onboarding-models-card">
        <p className="onboarding-models-lead">{t("onboarding.modelsLead")}</p>
        {set ? (
          <SketchfabKeySet {...(account ? { account } : {})} />
        ) : (
          <SketchfabKeyForm
            onSaved={(name) => {
              setAccount(name);
              reload();
            }}
          />
        )}
        <p className="onboarding-models-note">
          <WithCommand text="onboarding.modelsLater" command="omg assets key sketchfab" />
        </p>
      </div>
    </div>
  );
}
