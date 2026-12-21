// Project sync in the project's title bar: a quiet status (only on this computer, synced, changes to send, a conflict)
// that opens what can be done about it, through `omg sync`. A project works with no account; signing in is asked for
// only here, saying why. Linking is private and is not publishing (that is Publish, beside it).
import { EngineCallError, type EngineClient } from "@omg/client";
import { useCallback, useEffect, useState } from "react";
import { navigate } from "../app.tsx";
import { ago, engine, projectClient } from "../engine.ts";
import { slugOf } from "../paths.ts";
import { projectPath, refreshProjects, useProjectsState } from "../shell.tsx";
import { Group, Row } from "./settings.tsx";
import { suggestFolder, useProjectsFolder } from "./projects.tsx";
import { t } from "../i18n.ts";
import { Check, Cloud, EyeClosed, History, Monitor, Pause, RefreshCw, TriangleAlert, UsersGroupRounded } from "../icons.ts";
import { Alert, Badge, Button, Dialog } from "../ui/index.ts";
import { SignInForm, useUser } from "./account.tsx";

type SyncState =
  | "local"
  | "linked"
  | "synced"
  | "pending"
  | "behind"
  | "diverged"
  | "conflict"
  | "other-account";

export interface SyncStatus {
  state: SyncState;
  sync?: boolean;
  baseRevision?: number;
  headRevision?: number;
  lastSyncedAt?: string;
  changed?: string[];
  conflict?: { paths: string[]; head: number };
  tooLarge?: string[];
  checked: boolean;
  owner?: { id: string; email?: string };
}

interface Revision {
  revision: number;
  device: string;
  files: number;
  createdAt: string;
}

const message = (cause: unknown) =>
  (cause as { body?: { message?: string } }).body?.message ??
  (cause instanceof Error ? cause.message : String(cause));
const signInNeeded = (cause: unknown) =>
  cause instanceof EngineCallError && cause.body.code === "auth_required";

/** The status, asked of the cloud when it can be; offline, what this computer knows. */
async function readStatus(
  client: EngineClient,
): Promise<{ status: SyncStatus; offline: boolean }> {
  try {
    return {
      status: (await client.run("sync_status", { check: true }))
        .data as SyncStatus,
      offline: false,
    };
  } catch {
    return {
      status: (await client.run("sync_status", {})).data as SyncStatus,
      offline: true,
    };
  }
}

const TONE: Record<SyncState, "neutral" | "success" | "danger" | "outline"> = {
  local: "outline",
  linked: "outline",
  synced: "success",
  pending: "neutral",
  behind: "neutral",
  diverged: "neutral",
  conflict: "danger",
  "other-account": "outline",
};

export function SyncBadge({ state }: { state: SyncState }) {
  return <Badge tone={TONE[state]}>{t(`sync.state.${state}`)}</Badge>;
}

export function SyncButton({
  client,
  root,
  onPublish,
}: {
  client: EngineClient;
  root: string;
  /** Opens Publish, which is what makes the game public. */
  onPublish?: () => void;
}) {
  const user = useUser();
  const [status, setStatus] = useState<SyncStatus>();
  const [open, setOpen] = useState(false);
  const refresh = useCallback(() => {
    readStatus(client).then(
      (read) => setStatus(read.status),
      () => setStatus(undefined),
    );
  }, [client]);
  useEffect(() => {
    refresh();
    addEventListener("focus", refresh);
    return () => removeEventListener("focus", refresh);
  }, [refresh, root, user?.id]);
  const state = status?.state ?? "local";
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={`sync-button sync-button-${state}`}
        icon={state === "conflict" ? <TriangleAlert size="sm" /> : <Cloud size="sm" />}
        title={t(`sync.hint.${state}`)}
        onClick={() => setOpen(true)}
      >
        {t(`sync.state.${state}`)}
      </Button>
      {open && (
        <SyncDialog
          client={client}
          // What it reads and does shows in the title bar at once, not when it closes.
          onStatus={setStatus}
          {...(onPublish
            ? {
                onPublish: () => {
                  setOpen(false);
                  onPublish();
                },
              }
            : {})}
          onClose={() => {
            setOpen(false);
            refresh();
          }}
        />
      )}
    </>
  );
}

function when(iso?: string): string {
  return iso ? new Date(iso).toLocaleString() : "";
}

/** Where the project is: this computer always, the account's cloud when linked. */
function Places({ status }: { status?: SyncStatus }) {
  const state = status?.state ?? "local";
  const inCloud = state !== "local" && state !== "other-account";
  const cloudLine =
    state === "local"
      ? t("sync.place.none")
      : state === "other-account"
        ? t("sync.place.other")
        : state === "linked" || !status?.headRevision
          ? t("sync.place.linked")
          : t("sync.place.revision", { revision: status.headRevision, when: status.lastSyncedAt ? ago(status.lastSyncedAt) : "" });
  return (
    <div className="sync-places">
      <div className="sync-place is-on">
        <Monitor size="md" />
        <span>
          <strong>{t("sync.place.here")}</strong>
          <small>{t("sync.place.always")}</small>
        </span>
      </div>
      <span className={`sync-places-line${status?.sync ? " is-on" : ""}`} aria-hidden="true" />
      <div className={`sync-place${inCloud ? " is-on" : ""}`}>
        <Cloud size="md" />
        <span>
          <strong>{t("sync.place.cloud")}</strong>
          <small>{cloudLine}</small>
        </span>
      </div>
    </div>
  );
}

export function SyncDialog({
  client,
  onClose,
  onStatus,
  onPublish,
}: {
  client: EngineClient;
  onClose: () => void;
  onStatus?: (status: SyncStatus) => void;
  onPublish?: () => void;
}) {
  const user = useUser();
  const [status, setStatus] = useState<SyncStatus>();
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [history, setHistory] = useState<Revision[]>();
  const [kept, setKept] = useState<string>();

  const load = useCallback(async () => {
    try {
      const read = await readStatus(client);
      setStatus(read.status);
      setOffline(read.offline);
      onStatus?.(read.status);
    } catch (cause) {
      setFailed(message(cause));
    }
  }, [client, onStatus]);
  useEffect(() => {
    void load();
  }, [load, user?.id]);

  const act = async (entry: string, input: Record<string, unknown> = {}) => {
    setBusy(t("sync.working"));
    setFailed(undefined);
    try {
      const { data } = await client.run(entry, input, {
        onProgress: (job) => job.progress?.message && setBusy(job.progress.message),
      });
      const done = data as { kept?: string } | undefined;
      if (done?.kept) setKept(done.kept);
      setNeedsSignIn(false);
      setHistory(undefined);
      await load();
    } catch (cause) {
      if (signInNeeded(cause)) setNeedsSignIn(true);
      setFailed(message(cause));
    } finally {
      setBusy(undefined);
    }
  };

  const toggleHistory = async () => {
    if (history) return setHistory(undefined);
    try {
      setHistory(((await client.run("sync_history", {})).data as { revisions: Revision[] }).revisions);
    } catch (cause) {
      setFailed(message(cause));
    }
  };

  const privacy = (
    <div className="sync-privacy">
      <EyeClosed size="md" />
      <p>
        <strong>{t("sync.privacy.title")}</strong> {t("sync.privacy.body")}
      </p>
      {onPublish ? (
        <Button variant="secondary" size="sm" icon={<UsersGroupRounded size="sm" />} onClick={onPublish}>
          {t("sync.privacy.publish")}
        </Button>
      ) : null}
    </div>
  );

  // Signing in is asked for only when what was chosen needs it, saying why.
  if (!user && (needsSignIn || status?.state === "local")) {
    return (
      <Dialog open onClose={onClose} size="md" className="sync-dialog" title={t("sync.title")} description={t("sync.about")}>
        <Places status={status} />
        <div className="share-sign-in">
          <SignInForm description={t("sync.signInWhy")} />
        </div>
        {privacy}
      </Dialog>
    );
  }

  const state = status?.state;
  const disabled = !!busy || !status;
  const primary = (() => {
    switch (state) {
      case "local":
        return (
          <>
            <Button variant="secondary" disabled={disabled} title={t("sync.linkHint")} onClick={() => act("sync_link")}>
              {t("sync.link")}
            </Button>
            <Button variant="primary" icon={<Cloud size="sm" />} disabled={disabled} onClick={() => act("sync_on")}>
              {t("sync.linkAndSync")}
            </Button>
          </>
        );
      case "linked":
        return (
          <Button variant="primary" icon={<Cloud size="sm" />} disabled={disabled} onClick={() => act("sync_on")}>
            {t("sync.turnOn")}
          </Button>
        );
      case "conflict":
        return (
          <>
            <Button variant="secondary" disabled={disabled} onClick={() => act("sync_resolve", { keep: "cloud" })}>
              {t("sync.keepCloud")}
            </Button>
            <Button variant="primary" disabled={disabled} onClick={() => act("sync_resolve", { keep: "mine" })}>
              {t("sync.keepMine")}
            </Button>
          </>
        );
      case "other-account":
      case undefined:
        return null;
      default:
        return (
          <Button variant="primary" icon={<RefreshCw size="sm" />} disabled={disabled || offline} onClick={() => act("sync_now")}>
            {t("sync.now")}
          </Button>
        );
    }
  })();
  // The rest, quieter, on the left: what the cloud kept, and undoing the link.
  const secondary = state && state !== "local" && state !== "other-account" && (
    <div className="sync-secondary">
      {status?.sync ? (
        <Button variant="ghost" size="sm" icon={<History size="sm" />} disabled={disabled} aria-expanded={!!history} onClick={() => void toggleHistory()}>
          {t("sync.history")}
        </Button>
      ) : null}
      {status?.sync ? (
        <Button variant="ghost" size="sm" icon={<Pause size="sm" />} disabled={disabled} title={t("sync.turnOffHint")} onClick={() => act("sync_off")}>
          {t("sync.turnOff")}
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" disabled={disabled} title={t("sync.unlinkHint")} onClick={() => act("sync_unlink")}>
        {t("sync.unlink")}
      </Button>
    </div>
  );
  const lists = [
    status?.conflict ? { title: t("sync.conflictFiles"), files: status.conflict.paths } : undefined,
    status?.changed?.length && state !== "conflict" ? { title: t("sync.changedHere", { count: status.changed.length }), files: status.changed } : undefined,
  ].filter((each) => each !== undefined);

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      className="sync-dialog"
      title={t("sync.title")}
      description={t("sync.about")}
      footer={
        <div className="sync-actions">
          {secondary || <span />}
          <div className="sync-primary">{primary}</div>
        </div>
      }
    >
      <div className={`sync-status is-${state ?? "loading"}`} role="status">
        <span className="sync-status-icon" aria-hidden="true">
          {state === "conflict" ? <TriangleAlert size="md" /> : state === "synced" ? <Check size="md" /> : <Cloud size="md" />}
        </span>
        <div>
          <strong>{state ? t(`sync.state.${state}`) : t("sync.working")}</strong>
          {state ? <p>{t(`sync.hint.${state}`)}</p> : null}
          {state === "other-account" && status?.owner?.email ? <p>{t("sync.ownerIs", { email: status.owner.email })}</p> : null}
          {busy ? <p className="sync-busy">{busy}</p> : null}
        </div>
      </div>
      <Places status={status} />
      {offline && status?.sync && <Alert title={t("sync.offline")}>{t("sync.offlineHint")}</Alert>}
      {failed && <Alert tone="danger" title={failed} />}
      {kept && (
        <Alert tone="success" title={t("sync.keptTitle")}>
          {t("sync.kept", { folder: kept })}
        </Alert>
      )}
      {lists.map((list) => (
        <div key={list.title} className="sync-files">
          <strong>{list.title}</strong>
          <ul>
            {list.files.slice(0, 8).map((each) => (
              <li key={each}>{each}</li>
            ))}
            {list.files.length > 8 ? <li className="sync-files-more">{t("sync.more", { count: list.files.length - 8 })}</li> : null}
          </ul>
        </div>
      ))}
      {!!status?.tooLarge?.length && <Alert title={t("sync.tooLarge")}>{status.tooLarge.join(", ")}</Alert>}
      {history && (
        <div className="sync-files">
          <strong>{t("sync.history")}</strong>
          <ol className="sync-history">
            {history.length ? (
              history.map((each) => (
                <li key={each.revision}>
                  <span>{t("sync.revision", { revision: each.revision })}</span>
                  <span>{when(each.createdAt)}</span>
                  <span>{each.device || t("sync.unknownDevice")}</span>
                  <span>{t("sync.files", { count: each.files })}</span>
                </li>
              ))
            ) : (
              <li>{t("sync.noHistory")}</li>
            )}
          </ol>
        </div>
      )}
      {privacy}
    </Dialog>
  );
}

/** A project card's sync tag: nothing for a project only on this computer, else its state as this computer knows it. */
export function ProjectSyncTag({ root }: { root: string }) {
  const [state, setState] = useState<SyncState>();
  useEffect(() => {
    let live = true;
    projectClient(root)
      .run("sync_status", {})
      .then(
        (result) => live && setState((result.data as SyncStatus).state),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [root]);
  return state && state !== "local" ? (
    <span className="project-card-sync" title={t(`sync.hint.${state}`)}>
      <SyncBadge state={state} />
    </span>
  ) : null;
}

interface CloudProject {
  id: string;
  name: string;
  syncEnabled: boolean;
  headRevision: number;
  root?: string;
}

/** Settings › Account: the account's projects in the cloud, and getting one onto this computer. */
export function CloudProjects() {
  const user = useUser();
  const { projects } = useProjectsState();
  const folder = useProjectsFolder();
  const [list, setList] = useState<CloudProject[]>();
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const read = useCallback(() => {
    engine.run("sync_list", {}).then(
      (result) =>
        setList((result.data as { projects: CloudProject[] }).projects),
      (cause) => setFailed(message(cause)),
    );
  }, []);
  useEffect(() => {
    if (user) read();
  }, [user?.id, read]);
  if (!user) return null;
  const get = async (each: CloudProject) => {
    setBusy(each.id);
    setFailed(undefined);
    try {
      const into = suggestFolder(
        projects ?? [],
        folder,
        slugOf(each.name) || "my-game",
      );
      const { data } = await engine.run("sync_get", {
        id: each.id,
        folder: into,
      });
      const got = (await refreshProjects())?.find(
        (project) => project.root === (data as { root: string }).root,
      );
      read();
      if (got) navigate(projectPath(got));
    } catch (cause) {
      setFailed(message(cause));
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <Group
      title={t("sync.cloudProjects")}
      description={t("sync.cloudProjectsHint")}
    >
      {failed && <Alert tone="danger" title={failed} />}
      {list?.length === 0 && <Row title={t("sync.noCloudProjects")} />}
      {list?.map((each) => {
        const here = each.root
          ? projects?.find((project) => project.root === each.root)
          : undefined;
        return (
          <Row
            key={each.id}
            title={each.name}
            description={
              each.root ??
              (each.syncEnabled
                ? t("sync.revision", { revision: each.headRevision })
                : t("sync.state.linked"))
            }
          >
            {here ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate(projectPath(here))}
              >
                {t("sync.open")}
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={!!busy || !each.syncEnabled || !each.headRevision}
                onClick={() => get(each)}
              >
                {busy === each.id ? t("sync.working") : t("sync.getHere")}
              </Button>
            )}
          </Row>
        );
      })}
    </Group>
  );
}
