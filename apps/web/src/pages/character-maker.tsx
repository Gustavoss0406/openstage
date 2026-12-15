// The creator of a character `omg character make` made: its parts by tab (body, face and hair, outfit, accessories),
// a preset to start from and a surprise. Each change is `omg character edit` with that one part, so what an agent
// changes and what a person picks here are the same recipe, and everything else stays.
import { useEffect, useRef, useState } from "react";
import { projectClient } from "../engine.ts";
import { t } from "../i18n.ts";
import { Button, Select, Slider, Spinner, Tabs } from "../ui/index.ts";

type Slot = { options: string[]; default: string; about: string } | { color: true; default: string; about: string } | { range: [number, number]; default: number; about: string };
interface Parts {
  slots: Record<string, Slot>;
  colors: Record<string, string>;
  presets: Record<string, Record<string, string | number>>;
}
type Tab = "body" | "face" | "outfit" | "accessories";
const TABS: Record<Tab, (slot: string) => boolean> = {
  body: (slot) => slot.startsWith("body."),
  face: (slot) => slot.startsWith("face.") || slot.startsWith("hair."),
  outfit: (slot) => ["top.", "bottom.", "shoes."].some((part) => slot.startsWith(part)),
  accessories: (slot) => ["glasses.", "headwear.", "earrings.", "neckwear.", "back."].some((part) => slot.startsWith(part)),
};
/** Styles that leave nothing to colour. */
const BARE = new Set(["none", "bald", "bare"]);

/** The parts every made character has: read once. */
let parts: Promise<Parts> | undefined;
/** The tab last open: a change shows the model anew, and the person stays where they were. */
let lastTab: Tab = "body";

export function CharacterMaker({ root, path, recipe, onChanged, onFailed }: { root: string; path: string; recipe: Record<string, string | number>; onChanged: () => void; onFailed: (message: string) => void }) {
  const [known, setKnown] = useState<Parts>();
  const [tab, setTab] = useState<Tab>(lastTab);
  const [busy, setBusy] = useState<string>();
  const [height, setHeight] = useState(Number(recipe["body.height"]));
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    parts ??= projectClient(root)
      .run("character_parts", {})
      .then((result) => result.data as Parts);
    let live = true;
    parts.then(
      (value) => live && setKnown(value),
      (cause: unknown) => {
        parts = undefined;
        if (live) onFailed(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      live = false;
      clearTimeout(pending.current);
    };
  }, [root, onFailed]);

  const run = async (what: string, step: "character_edit" | "character_make", input: Record<string, unknown>) => {
    setBusy(what);
    try {
      await projectClient(root).run(step, input, { yes: true });
      onChanged();
    } catch (cause) {
      onFailed(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(undefined);
    }
  };
  const change = (slot: string, value: string | number) => void run(slot, "character_edit", { model: path, set: [`${slot}=${value}`] });
  // Make it again where it is: the file's own name, so the name in the game stays.
  const name = path.split("/").pop()!.replace(/\.glb$/i, "");
  const remake = (what: string, input: Record<string, unknown>) => void run(what, "character_make", { name, to: path, ...input });

  if (!known) return <Spinner size={16} />;
  const color = (value: string) => known.colors[value] ?? value;
  const label = (slot: string) => t(`character.part.${slot}`);
  const shown = Object.entries(known.slots).filter(([slot]) => TABS[tab](slot) && !(slot.endsWith(".color") && BARE.has(String(recipe[slot.replace(/\.color$/, ".style")]))));

  return (
    <div className="character-maker" aria-busy={busy !== undefined}>
      <p className="character-panel-text">{t("character.makerText")}</p>
      <div className="character-maker-start">
        <Select
          size="sm"
          label={t("character.presets")}
          placeholder={t("character.presets")}
          disabled={busy !== undefined}
          options={Object.keys(known.presets).map((preset) => ({ value: preset, label: t(`character.preset.${preset}`) }))}
          onChange={(preset) => remake("preset", { preset })}
        />
        <Button size="sm" variant="secondary" disabled={busy !== undefined} icon={busy === "surprise" ? <Spinner size={14} /> : undefined} onClick={() => remake("surprise", { surprise: Math.floor(Math.random() * 2 ** 31) })}>
          {t("character.surprise")}
        </Button>
      </div>
      <Tabs
        label={t("character.maker")}
        variant="pills"
        value={tab}
        onChange={(value) => {
          lastTab = value;
          setTab(value);
        }}
        tabs={(Object.keys(TABS) as Tab[]).map((value) => ({ value, label: t(`character.${value}`) }))} />
      <div className="character-maker-parts">
        {shown.map(([slot, about]) => (
          <div key={slot} className="character-maker-part">
            <span className="character-maker-label">
              {label(slot)}
              {busy === slot && <Spinner size={12} />}
            </span>
            {"range" in about ? (
              <Slider
                label={label(slot)}
                min={about.range[0]}
                max={about.range[1]}
                step={0.05}
                value={height}
                format={(value) => t("character.metres", { value: value.toFixed(2) })}
                onChange={(value) => {
                  setHeight(value);
                  clearTimeout(pending.current);
                  pending.current = setTimeout(() => change(slot, value), 450);
                }}
              />
            ) : (
              <Select
                size="sm"
                label={label(slot)}
                disabled={busy !== undefined}
                value={String(recipe[slot])}
                options={("options" in about ? about.options : Object.keys(known.colors)).map((value) => ({
                  value,
                  label: t("options" in about ? `character.option.${value}` : `character.color.${value}`),
                  ...("color" in about ? { icon: <span className="character-maker-swatch" style={{ background: color(value) }} /> } : {}),
                }))}
                onChange={(value) => change(slot, value)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
