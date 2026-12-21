// Where the game will run, while the agent makes it: a small world that builds itself as the work moves on
// (building-world.ts), over what the agent is really doing, read from the chat's steps (building-progress.ts): the
// stage, the step at hand, its tasks, the pictures it brought in and the time at work.
import { useEffect, useMemo, useRef } from "react";
import type { ChatItem } from "@omg/protocol";
import { buildProgress, type FeedStep, STAGES } from "./building-progress.ts";
import { startWorld, type World } from "./building-world.ts";
import { fileUrl, useNow } from "./engine.ts";
import { t } from "./i18n.ts";
import { Check, Play, X } from "./icons.ts";
import { duration } from "./pages/chat-thread.tsx";
import type { Asset } from "./pages/project.tsx";
import { Button, Dither, type DitherGlow, Spinner } from "./ui/index.ts";

const GLOWS: DitherGlow[] = [
  { x: 0.5, y: 0.42, reach: 0.5, strength: 0.5 },
  { x: 0, y: 1, reach: 0.4, strength: 0.6 },
  { x: 1, y: 1, reach: 0.4, strength: 0.6 },
];
const SHOWN_PICTURES = 5;

export interface GameBuildingProps {
  items: readonly ChatItem[];
  /** The agent asked something and waits for the person. */
  waiting: boolean;
  root: string;
  assets?: readonly Asset[];
  /** Shows the half-made game; given once it has a page. */
  onPeek?: () => void;
}

export function GameBuilding({ items, waiting, root, assets = [], onPeek }: GameBuildingProps) {
  const progress = useMemo(() => buildProgress(items, waiting), [items, waiting]);
  const { reached, now, doing, todos, since, steps, said } = progress;
  const time = useNow(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<World>(undefined);
  useEffect(() => {
    world.current = startWorld(canvas.current!, Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
    return () => world.current?.stop();
  }, []);
  const share = todos ? todos.done / todos.total : 0;
  useEffect(() => world.current?.stage(reached, share), [reached, share]);
  const pictures = useMemo(() => assets.filter((asset) => asset.kind === "image").sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, SHOWN_PICTURES), [assets]);
  const facts = [
    since ? t("building.elapsed", { time: duration(since, time) }) : undefined,
    todos ? t("building.todos", todos) : undefined,
    assets.length ? t(assets.length === 1 ? "building.assetsOne" : "building.assets", { count: assets.length }) : undefined,
  ].filter(Boolean);
  return (
    <div className="game-building">
      <Dither className="game-building-dither" glows={GLOWS} />
      <canvas ref={canvas} className="game-building-world" aria-hidden="true" />
      <div className="game-building-copy">
        <h2 className="game-building-title">{t("building.title")}</h2>
        <p className={`game-building-doing${waiting ? " is-waiting" : ""}`} role="status">
          <span key={`${doing.what}:${doing.file ?? ""}`}>{t(`building.${doing.what}`, doing.file ? { file: doing.file } : {})}</span>
        </p>
        <ol className="game-building-stages" aria-label={t("building.steps")}>
          {STAGES.map((stage, index) => {
            const state = index === now ? "now" : index <= reached ? "done" : "next";
            return (
              <li key={stage} className={`is-${state}`} aria-current={state === "now" ? "step" : undefined}>
                <span className="game-building-bar" aria-hidden="true" />
                <span className="game-building-stage">
                  {state === "done" ? <Check size="xs" aria-hidden="true" /> : null}
                  {t(`building.stage.${stage}`)}
                </span>
              </li>
            );
          })}
        </ol>
        {said ? <p className="game-building-said">{said}</p> : null}
        {steps.length ? (
          <ol className="game-building-feed" aria-label={t("building.feed")}>
            {steps.map((step) => (
              <FeedLine key={step.id} step={step} />
            ))}
          </ol>
        ) : null}
        {pictures.length ? (
          <div className="game-building-pictures" aria-hidden="true">
            {pictures.map((asset) => (
              <img key={asset.path} src={fileUrl(root, asset.path)} alt="" loading="lazy" decoding="async" />
            ))}
          </div>
        ) : null}
        <p className="game-building-facts">{facts.join(" · ")}</p>
        {onPeek ? (
          <Button size="sm" variant="ghost" icon={<Play size="sm" />} title={t("building.peekHint")} onClick={onPeek}>
            {t("building.peek")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** One of the agent's steps, in the words of what it does; the step's own title when it is none of those. */
function FeedLine({ step }: { step: FeedStep }) {
  const what = step.doing?.what;
  // Running, what it does now; done, what it did.
  const named = what && what !== "thinking" && what !== "starting" && what !== "waiting" ? what : undefined;
  const label = named ? t(step.status === "running" ? `building.${named}` : `building.done.${named}`, step.doing?.file ? { file: step.doing.file } : {}) : step.title;
  const detail = step.doing?.file ? undefined : step.detail;
  return (
    <li className={`is-${step.status}`}>
      <span className="game-building-feed-mark" aria-hidden="true">
        {step.status === "running" ? <Spinner size={11} /> : step.status === "failed" ? <X size="xs" /> : <Check size="xs" />}
      </span>
      <span className="game-building-feed-label">{label}</span>
      {detail && detail !== label ? <code className="game-building-feed-detail">{detail}</code> : null}
    </li>
  );
}
