// A .glb as a character, under its viewer: what `omg character check` says it is, and the one next step that makes
// it a character a game can use (rig, prepare, Tibum's clips, into the scene). Every step is a catalog command.
import { useCallback, useEffect, useState } from "react";
import { projectClient } from "../engine.ts";
import { t } from "../i18n.ts";
import { Alert, Badge, Button, Spinner, useToast } from "../ui/index.ts";
import { CharacterMaker } from "./character-maker.tsx";

/** The clips Tibum makes (engine `character/motion.ts`). */
const TIBUM_CLIPS = ["idle", "walk", "run", "jump", "wave", "victory"];

interface Card {
  skinned: boolean;
  ready: boolean;
  missing: string[];
  height: number;
  sockets?: Record<string, string>;
  capsule?: { radius: number; height: number };
  clips: { name: string; seconds: number; loop?: boolean; metresPerSecond?: number }[];
  /** A character `omg character make` made: its parts, and what hangs on it. */
  recipe?: Record<string, string | number>;
  items?: { name: string; socket: string }[];
}

type Step = "character_rig" | "character_prepare" | "character_animate" | "scene_add";

const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** `onOpen` shows another file (what rigging wrote) or the same one anew; `onMade` lists files again. */
export function CharacterPanel({ root, path, onOpen, onMade }: { root: string; path: string; onOpen: (path: string) => void; onMade?: () => void }) {
  const toast = useToast();
  const [card, setCard] = useState<Card>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState<Step>();

  useEffect(() => {
    let live = true;
    setCard(undefined);
    setFailed(undefined);
    projectClient(root)
      .run("character_check", { model: path })
      .then(
        (result) => live && setCard(result.data as Card),
        (cause: unknown) => live && setFailed(cause instanceof Error ? cause.message : String(cause)),
      );
    return () => {
      live = false;
    };
  }, [root, path]);

  const run = useCallback(
    async (step: Step) => {
      setBusy(step);
      setFailed(undefined);
      try {
        const input = step === "scene_add" ? { model: path, ...(card?.clips.some((clip) => clip.name === "idle") ? { clip: "idle" } : {}) } : { model: path };
        const result = await projectClient(root).run(step, input, { yes: true });
        const data = result.data as { model?: string; name?: string };
        if (step === "scene_add") toast({ title: t("character.added", { name: data.name ?? path }) });
        else {
          onMade?.();
          onOpen(data.model ?? path);
        }
      } catch (cause) {
        setFailed(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(undefined);
      }
    },
    [root, path, card, onOpen, onMade, toast],
  );

  const action = (step: Step, label: string, primary = false) => (
    <Button size="sm" variant={primary ? "primary" : "secondary"} disabled={busy !== undefined} icon={busy === step ? <Spinner size={14} /> : undefined} onClick={() => void run(step)}>
      {label}
    </Button>
  );

  if (!card)
    return (
      <section className="character-panel" aria-busy={!failed}>
        {failed ? <Alert tone="danger" title={t("character.failed")}>{failed}</Alert> : <Spinner size={16} />}
      </section>
    );

  const unknown = card.skinned && !card.ready && card.missing.length > 0;
  const lacksClips = card.ready && TIBUM_CLIPS.some((name) => !card.clips.some((clip) => clip.name === name));
  return (
    <section className="character-panel" aria-label={t("character.title")}>
      <header className="character-panel-head">
        <h3>{t("character.title")}</h3>
        <Badge tone={card.ready ? "success" : "outline"}>{t(card.ready ? "character.ready" : !card.skinned ? "character.noSkeleton" : unknown ? "character.unknown" : "character.unprepared")}</Badge>
      </header>
      <p className="character-panel-text">
        {card.ready
          ? t("character.readyText", { height: number(card.height), radius: number(card.capsule?.radius ?? 0) })
          : !card.skinned
            ? t("character.rigText")
            : unknown
              ? t("character.unknownText", { bones: card.missing.join(", ") })
              : t("character.prepareText")}
      </p>
      {card.ready && card.sockets && (
        <p className="character-panel-text">{t("character.sockets", { sockets: Object.keys(card.sockets).map((socket) => t(`character.socket.${socket}`)).join(", ") })}</p>
      )}
      {card.recipe && <CharacterMaker root={root} path={path} recipe={card.recipe} onChanged={() => onOpen(path)} onFailed={setFailed} />}
      {card.items && card.items.length > 0 && (
        <p className="character-panel-text">{t("character.items", { items: card.items.map((item) => `${item.name} (${t(`character.socket.${item.socket}`)})`).join(", ") })}</p>
      )}
      {card.clips.length > 0 && (
        <ul className="character-clips" aria-label={t("character.clips")}>
          {card.clips.map((clip) => (
            <li key={clip.name}>
              <strong>{clip.name.replace(/_/g, " ")}</strong>
              <span>
                {[`${number(clip.seconds)} s`, clip.loop === undefined ? undefined : t(clip.loop ? "character.loops" : "character.once"), clip.metresPerSecond ? `${number(clip.metresPerSecond)} m/s` : undefined].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {failed && <Alert tone="danger" title={t("character.failed")}>{failed}</Alert>}
      <div className="character-panel-actions">
        {!card.skinned && action("character_rig", t("character.rig"), true)}
        {card.skinned && !card.ready && !unknown && action("character_prepare", t("character.prepare"), true)}
        {lacksClips && action("character_animate", t("character.animate"), true)}
        {card.ready && action("scene_add", t("character.addToScene"), !lacksClips)}
      </div>
    </section>
  );
}
