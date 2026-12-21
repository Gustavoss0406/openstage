// Pieces the pages share.
import { type ReactNode } from "react";
import { BrandLogo } from "../brand/brand-logo.tsx";
import { useGenerating } from "../engine.ts";
import { useCopied } from "../clipboard.ts";
import { t } from "../i18n.ts";
import { Check, Copy } from "../icons.ts";
import { Dither, type DitherGlow, IconButton, Spinner } from "../ui/index.ts";

/** "2 generating", while paid jobs run anywhere. */
export function Generating({ paid }: { paid: Set<string> }) {
  const count = useGenerating(paid).length;
  if (!count) return null;
  return (
    <span className="generating" role="status">
      <Spinner size={14} />
      {t("projects.generating", { count })}
    </span>
  );
}

/** A text with a command in it, the command set as code. The key holds `{{command}}`. */
export function WithCommand({ text, command }: { text: string; command: string }) {
  const [before, after] = t(text, { command: "\u0000" }).split("\u0000");
  return (
    <>
      {before}
      <code>{command}</code>
      {after}
    </>
  );
}

/** A page of its own before the app: signing in, pairing. The mark, what is going on, and what to do. */
const GATE_GLOWS: DitherGlow[] = [
  { x: 1, y: 0, reach: 0.75 },
  { x: 0, y: 1, reach: 0.55, strength: 0.75 },
];

/** Signing in and pairing: one framed window on the dither, as the onboarding. */
export function Gate({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <main className="gate-page">
      <Dither className="onboarding-dither" glows={GATE_GLOWS} />
      <section className="onboarding-window gate-window" aria-labelledby="gate-title">
        <header className="onboarding-bar">
          <span className="onboarding-bar-brand">
            <BrandLogo size={20} />
            <span>OpenStage</span>
          </span>
        </header>
        <div className="gate-body">
          <h1 id="gate-title">{title}</h1>
          {description ? <div className="gate-description">{description}</div> : null}
          {action ? <div className="gate-action">{action}</div> : null}
        </div>
      </section>
    </main>
  );
}

/** A command to copy, in a line of its own. */
export function CopyCommand({ command }: { command: string }) {
  const { copied, copy } = useCopied();
  return (
    <div className="copy-command">
      <code>{command}</code>
      <IconButton size="sm" className={copied ? "is-copied" : undefined} label={copied ? t("common.copied") : t("common.copy")} onClick={() => void copy(command)}>
        {copied ? <Check size="md" /> : <Copy size="md" />}
      </IconButton>
    </div>
  );
}
