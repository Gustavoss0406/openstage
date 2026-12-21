// Remixing a community game: its project's files become a new project of one's own, which opens with its agent
// asked for what the person wants to change. The agent starts knowing the game (`omg remix` records where it came
// from, and the engine briefs the agent on it every turn), and the optimizer evolves the game's spec rather than
// starting a new one.
import { type FormEvent, useEffect, useState } from "react";
import { EngineCallError, type EngineClient } from "@omg/client";
import type { ChatSummary } from "@omg/protocol";
import { navigate } from "../app.tsx";
import { keepChoice } from "../choices.ts";
import { engine, projectClient } from "../engine.ts";
import { t } from "../i18n.ts";
import { GitBranch, Spinner } from "../icons.ts";
import { pathName } from "../paths.ts";
import { readPermissionChoice } from "../preferences.ts";
import { projectPath, refreshProjects } from "../shell.tsx";
import { Button, Dialog, Field, Switch, Textarea } from "../ui/index.ts";
import { OPTIMIZE_KEY, useNewChatModel } from "./new-game.tsx";
import { licenseName } from "./share.tsx";

export interface RemixedGame {
  id: string;
  title: string;
  author: string;
  license?: string;
  lineage?: { title: string; authorName: string }[];
}

export function RemixDialog({ game, onClose }: { game: RemixedGame; onClose: () => void }) {
  const model = useNewChatModel();
  const [text, setText] = useState("");
  const [optimize, setOptimize] = useState(() => {
    try {
      return localStorage.getItem(OPTIMIZE_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState<string>();

  const remix = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(t("remix.copying"));
    setFailed(undefined);
    try {
      const made = (await engine.run("community_remix", { id: game.id }, { wait: 0, onProgress: (job) => setBusy(job.progress?.message ?? t("remix.copying")) })).data as { root: string };
      await refreshProjects();
      const path = projectPath({ name: pathName(made.root) });
      const message = text.trim();
      // The remix is made and kept whatever the agent says; with a request, its agent starts on it at once.
      if (message && !model.none && !model.loading) {
        setBusy(t("remix.asking"));
        const client = projectClient(made.root);
        const mode = readPermissionChoice();
        const chat = (await client.run("chat_start", { ...(model.agent ? { agent: model.agent } : {}), ...(model.model ? { model: model.model } : {}), ...(mode ? { mode } : {}) })).data as ChatSummary;
        const response = await client.call("chat_send", { text: message, chat: chat.id, ...(model.effort ? { effort: model.effort } : {}), ...(optimize ? { optimize: true } : {}) }, { wait: 0 });
        if (!response.ok) throw "error" in response ? new EngineCallError(response.error) : new Error(t("remix.notSent"));
      }
      onClose();
      navigate(path);
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : String(cause));
      setBusy(undefined);
    }
  };

  const chain = [{ title: game.title, authorName: game.author }, ...(game.lineage ?? [])];
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      size="md"
      className="remix-dialog"
      title={t("remix.title", { title: game.title })}
      footer={
        <>
          <Button disabled={!!busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" type="submit" form="remix-form" disabled={!!busy} aria-busy={busy ? true : undefined} icon={busy ? <Spinner size="sm" aria-hidden="true" /> : <GitBranch size="sm" />}>
            {busy ? `${busy}…` : t("remix.start")}
          </Button>
        </>
      }
    >
      <form id="remix-form" className="remix-form" onSubmit={(event) => void remix(event)}>
        <p className="remix-explain">{t("remix.explain", { author: game.author })}</p>
        <ol className="remix-chain" aria-label={t("remix.lineage")}>
          {chain.map((each, index) => (
            <li key={index}>{t("remix.by", { title: each.title, author: each.authorName || t("remix.someone") })}</li>
          ))}
        </ol>
        {game.license && <p className="publish-cover-status">{t("remix.license", { license: licenseName(game.license) })}</p>}
        <Field label={t("remix.what")}>
          {(props) => <Textarea {...props} value={text} rows={3} maxLength={4000} disabled={!!busy} placeholder={t("remix.placeholder")} onChange={(event) => setText(event.target.value)} />}
        </Field>
        <div className="remix-optimize">
          <span>{t("remix.optimize")}</span>
          <Switch
            size="sm"
            label={t("remix.optimize")}
            checked={optimize}
            disabled={!!busy}
            onChange={(on) => {
              setOptimize(on);
              keepChoice(OPTIMIZE_KEY, on ? "on" : "off");
            }}
          />
        </div>
        {model.none && text.trim() ? <p className="publish-cover-status">{t("remix.noAgent")}</p> : null}
        {failed && (
          <p className="publish-error" role="alert">
            {failed}
          </p>
        )}
      </form>
    </Dialog>
  );
}

interface Origin {
  gameId: string;
  title: string;
  author: { name: string };
  license: string;
  lineage: { title: string; authorName: string }[];
}

/** The title bar's mark of a remix: whose game it came from, which opens that game in the community. */
export function RemixOrigin({ client, root }: { client: EngineClient; root: string }) {
  const [origin, setOrigin] = useState<Origin | null>(null);
  useEffect(() => {
    let active = true;
    client.run("project_origin", {}).then(
      (result) => active && setOrigin((result.data as { origin: Origin | null }).origin),
      () => active && setOrigin(null),
    );
    return () => {
      active = false;
    };
  }, [client, root]);
  if (!origin) return null;
  const chain = [{ title: origin.title, authorName: origin.author.name }, ...origin.lineage].map((each) => t("remix.by", { title: each.title, author: each.authorName || t("remix.someone") })).join(" ← ");
  return (
    <Button variant="ghost" size="sm" className="remix-origin" icon={<GitBranch size="sm" />} title={`${chain}\n${licenseName(origin.license)}`} onClick={() => navigate(`/community/${encodeURIComponent(origin.gameId)}`)}>
      {t("remix.originChip", { author: origin.author.name || t("remix.someone") })}
    </Button>
  );
}
