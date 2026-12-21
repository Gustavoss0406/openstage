// The person's own Sketchfab API token (`omg assets key sketchfab`): asked for on the first run and in a chat once
// its game has an idea, since Sketchfab's library is by far the widest an agent can take models from. The engine checks
// the token with Sketchfab before keeping it in the keychain; it never comes back to the page.
import type { ChatItem } from "@omg/protocol";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { keepChoice, readChoice } from "../choices.ts";
import { engine } from "../engine.ts";
import { t } from "../i18n.ts";
import { Check, X } from "../icons.ts";
import { Button, IconButton, Input } from "../ui/index.ts";
import { failure } from "./settings.tsx";

export const SKETCHFAB_TOKEN_PAGE = "https://sketchfab.com/settings/password";

/** Whether the token is set: undefined while asking the engine. */
export function useSketchfabKey(): [boolean | undefined, () => void] {
  const [set, setSet] = useState<boolean>();
  const load = useCallback(() => {
    engine
      .run("assets_key", { service: "sketchfab" })
      .then((result) => setSet(Boolean((result.data as { set?: boolean }).set)))
      .catch(() => setSet(false));
  }, []);
  useEffect(load, [load]);
  return [set, load];
}

/** Where to get the token, a field for it, and Save; `onSaved` once Sketchfab accepted it. */
export function SketchfabKeyForm({ onSaved }: { onSaved: (account?: string) => void }) {
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!token.trim() || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const result = await engine.run("assets_key", { service: "sketchfab", value: token.trim() });
      setToken("");
      onSaved((result.data as { account?: string }).account);
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="sketchfab-key" onSubmit={(event) => void save(event)}>
      <ol className="sketchfab-key-steps">
        <li>
          {t("sketchfab.stepAccount")}{" "}
          <a href={SKETCHFAB_TOKEN_PAGE} target="_blank" rel="noreferrer">
            {t("sketchfab.openPage")}
          </a>
        </li>
        <li>{t("sketchfab.stepCopy")}</li>
      </ol>
      <div className="sketchfab-key-row">
        <Input type="password" autoComplete="off" spellCheck={false} aria-label={t("sketchfab.token")} placeholder={t("sketchfab.token")} value={token} onChange={(event) => setToken(event.target.value)} />
        <Button type="submit" variant="primary" disabled={!token.trim() || saving}>
          {saving ? t("sketchfab.checking") : t("sketchfab.save")}
        </Button>
      </div>
      {error ? (
        <p className="sketchfab-key-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** Said once the token is kept. */
export function SketchfabKeySet({ account }: { account?: string }) {
  return (
    <p className="sketchfab-key-set">
      <Check size="sm" /> {account ? t("sketchfab.setAs", { account }) : t("sketchfab.set")}
    </p>
  );
}

const NUDGE_KEY = "tibum:sketchfab-nudge";

/**
 * In a chat whose game has an idea (a spec, or the agent's first answer), for someone who skipped the token on the first
 * run: the same form, until they set it or close the box for good.
 */
export function SketchfabNudge({ items, busy }: { items: ChatItem[]; busy: boolean }) {
  const [set, reload] = useSketchfabKey();
  const [closed, setClosed] = useState(() => readChoice(NUDGE_KEY) === "closed");
  const [account, setAccount] = useState<string>();
  const [saved, setSaved] = useState(false);
  const idea = items.some((item) => (item.kind === "spec" && item.status === "done") || item.kind === "agent");
  if (closed || !idea || (busy && !saved) || set === undefined || (set && !saved)) return null;
  const close = () => {
    keepChoice(NUDGE_KEY, "closed");
    setClosed(true);
  };
  return (
    <section className="sketchfab-nudge" aria-label={t("sketchfab.nudgeTitle")}>
      <header>
        <strong>{t("sketchfab.nudgeTitle")}</strong>
        <IconButton size="sm" label={t("sketchfab.notNow")} onClick={close}>
          <X size="sm" />
        </IconButton>
      </header>
      {saved ? (
        <SketchfabKeySet {...(account ? { account } : {})} />
      ) : (
        <>
          <p>{t("sketchfab.nudgeLead")}</p>
          <SketchfabKeyForm
            onSaved={(name) => {
              setAccount(name);
              setSaved(true);
              reload();
            }}
          />
        </>
      )}
    </section>
  );
}
