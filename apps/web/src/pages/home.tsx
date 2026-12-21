// Home, as OpenStage's (home.tsx): where games start and continue. A kind's card opens the new
// project dialog on it (new-game.tsx); then the latest projects, without plugin projects (Plugins › Mine lists those).
// No sample games: what a person sees here is theirs, or what they ask for.
import { type ReactNode, useState } from "react";
import { navigate } from "../app.tsx";
import { engine, isProjectWorking, useWorkingProjects } from "../engine.ts";
import { t } from "../i18n.ts";
import { ArrowUp, ChevronRight, Plus } from "../icons.ts";
import { PageFrame, useProjectsState } from "../shell.tsx";
import { Alert, Button, Dither, type DitherGlow, IconButton, Kbd, Tooltip } from "../ui/index.ts";
import { shortcut } from "../command-menu.tsx";
import { Missing, ProjectCard, useChecks } from "./projects.tsx";
import { usePluginPages } from "../plugin-pages.tsx";
import { PluginPanel } from "./plugin-panel.tsx";
import { KINDS, kindHint, kindName, openNewGame, StartLayout } from "./new-game.tsx";
import { useProjectAlerts } from "../run-alerts.ts";
/** The greeting by the hour: the person's evening is "Boa noite" at 9 pm wherever they are. */
function greeting(): string {
  const hour = new Date().getHours();
  return t(hour < 5 ? "home.heroNight" : hour < 12 ? "home.heroMorning" : hour < 18 ? "home.heroAfternoon" : "home.heroNight");
}

/** How a game gets made, for Home before the first project. */
const FIRST_STEPS = ["describe", "build", "play"];

/** Ideas a click puts in Home's field, from the same list the new project dialog's bulb draws from. */
const HERO_IDEAS = ["home.ideas.general.platformer", "home.ideas.general.puzzle", "home.ideas.web.dungeon"];

/** The dither's light behind Home's welcome: from the top corners, the field's middle dark. */
const HERO_GLOWS: DitherGlow[] = [
  { x: 1, y: 0, reach: 0.62 },
  { x: 0, y: 0.1, reach: 0.4, strength: 0.6 },
];

/**
 * Home's welcome, after the references' start screens: the greeting as a label, the question, and the field for
 * the idea at the centre (it opens the new project dialog with the idea in it), with ideas to pick under it, all on
 * a dithered panel. The product is the picture; there is no illustration.
 */
function HomeHero() {
  const [idea, setIdea] = useState("");
  const start = (from: Element | null) => openNewGame({ kind: "general", from, text: idea.trim() });
  return (
    <section className="home-hero" aria-labelledby="home-hero-heading">
      <Dither className="home-hero-dither" glows={HERO_GLOWS} />
      <div className="home-hero-copy">
        <span className="home-hero-eyebrow section-label">{greeting()}</span>
        <h1 id="home-hero-heading">{t("home.heroTitle")}</h1>
        <p>{t("home.heroLead")}</p>
        <form
          className="home-hero-prompt"
          onSubmit={(event) => {
            event.preventDefault();
            start(event.currentTarget);
          }}
        >
          <input value={idea} onChange={(event) => setIdea(event.target.value)} placeholder={t("home.placeholder")} aria-label={t("home.placeholder")} />
          <span className="home-hero-prompt-foot">
            <span className="home-hero-hint">
              <Kbd>↵</Kbd> {t("home.enterToStart")}
            </span>
            <IconButton size="sm" type="submit" label={t("home.newGame")} title="" className="home-hero-send">
              <ArrowUp size="sm" />
            </IconButton>
          </span>
        </form>
        <div className="home-hero-ideas">
          {HERO_IDEAS.map((key) => (
            <button key={key} type="button" className="home-hero-idea" onClick={() => setIdea(t(key))}>
              {t(key)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** A way to start, as the references' template cards: the layout miniature, the name and what it makes, a tag and Create. */
function StartCard({ name, hint, tag, layout, onOpen }: { name: string; hint: string; tag: string; layout: ReactNode; onOpen: (from: HTMLElement) => void }) {
  return (
    <button type="button" className="new-game-card" onClick={(event) => onOpen(event.currentTarget)}>
      {layout}
      <span className="new-game-card-copy">
        <span className="new-game-card-name">{name}</span>
        <span className="new-game-card-hint">{hint}</span>
      </span>
      <span className="new-game-card-foot">
        <span className="ui-badge ui-badge-outline">{tag}</span>
        <span className="new-game-card-create">
          {t("home.create")} <ChevronRight size="xs" />
        </span>
      </span>
    </button>
  );
}

export function Home() {
  const { projects, error: projectsError, retry: retryProjects } = useProjectsState();
  const checks = useChecks();
  const working = useWorkingProjects();
  const alerts = useProjectAlerts();
  // Plugin projects are listed in Plugins › Mine.
  const live = projects?.filter((project) => !project.missing && !project.plugin) ?? [];
  const homePages = usePluginPages("home") ?? [];

  return (
    <PageFrame active="home" bare>
      <main className="home-page scroll-on-hover">
        <div className="home-body">
          <Missing checks={checks} />
          {!projects && projectsError ? (
            <Alert
              tone="danger"
              title={projectsError}
              action={
                <Button size="sm" onClick={retryProjects}>
                  {t("common.retry")}
                </Button>
              }
            />
          ) : null}
          <HomeHero />

          <section className="home-section home-new" aria-labelledby="home-new-heading">
            <header className="home-section-head">
              <h2 id="home-new-heading">{t("home.newGame")}</h2>
              {/* + opens the dialog on a general game (also ⌘N). */}
              <span className="home-section-actions">
                <Tooltip content={`${t("home.newGame")} ${shortcut("N")}`}>
                  <IconButton size="sm" label={t("home.newGame")} title="" onClick={() => openNewGame({ kind: "general" })}>
                    <Plus size="sm" />
                  </IconButton>
                </Tooltip>
              </span>
            </header>
            <div className="home-new-grid">
              {KINDS.map((each) => (
                <StartCard key={each.kind} name={kindName(each.kind)} hint={kindHint(each.kind)} tag={t(`home.kindTag.${each.kind}`)} layout={<StartLayout kind={each.kind} />} onOpen={(from) => openNewGame({ kind: each.kind, from })} />
              ))}
            </div>
          </section>

          {live.length ? (
            <section className="home-section home-continue" aria-labelledby="home-continue-heading">
              <header className="home-section-head">
                <h2 id="home-continue-heading">{t("home.continue")}</h2>
                {live.length > 4 ? (
                  <span className="home-section-actions">
                    <Button size="sm" variant="ghost" onClick={() => navigate("/projects")}>
                      {t("home.allProjects")}
                    </Button>
                  </span>
                ) : null}
              </header>
              <div className="home-continue-body">
                {live.slice(0, 4).map((project) => (
                  <ProjectCard key={project.root} project={project} working={isProjectWorking(working, project.root)} waiting={alerts.waiting.has(project.root)} />
                ))}
              </div>
            </section>
          ) : projects ? (
            <section className="home-section home-first-world" aria-labelledby="home-first-world-heading">
              <header className="home-section-head">
                <h2 id="home-first-world-heading">{t("home.firstWorldTitle")}</h2>
              </header>
              <ol className="home-steps">
                {FIRST_STEPS.map((step, index) => (
                  <li key={step} className="home-step">
                    <span className="home-step-number">{String(index + 1).padStart(2, "0")}</span>
                    <strong>{t(`home.steps.${step}`)}</strong>
                    <span>{t(`home.steps.${step}Hint`)}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {/* Plugins' cards, each under its title. */}
          {homePages.map((page) => (
            <section key={`${page.plugin}:${page.id}`} className="home-section home-plugin" aria-label={page.title}>
              <header className="home-section-head">
                <h2>{page.title}</h2>
              </header>
              <div className="home-plugin-card">
                <PluginPanel client={engine} plugin={page.plugin} page={page.id} />
              </div>
            </section>
          ))}
        </div>
      </main>
    </PageFrame>
  );
}
