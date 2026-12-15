// Open libraries from the assets panel: what `omg assets search` finds (models, materials, HDRIs, sounds, pictures,
// fonts and icons), each with its preview, author and license, and `omg assets get` to bring one into the project.
// Both are catalog commands, so an agent does the same from a chat. A Fab one only the person downloads, from its page.
import { type FormEvent, useState } from "react";
import { projectClient } from "../engine.ts";
import { t } from "../i18n.ts";
import { Download, ExternalLink, Search, Spinner } from "../icons.ts";
import { Button, Dialog, Empty, IconButton, Input, MediaTile, SearchInput, Tabs, useToast } from "../ui/index.ts";

type Kind = "model" | "material" | "environment" | "sound" | "picture" | "font" | "icon";
const KINDS: Kind[] = ["model", "material", "environment", "sound", "picture", "font", "icon"];
const CATEGORY = { model: "model", material: "image", environment: "image", sound: "audio", picture: "image", font: "text", icon: "image" } as const;

interface Found {
  id: string;
  kind: Kind;
  name: string;
  author: string;
  license: string;
  page: string;
  preview?: string;
  triangles?: number;
  bytes?: number;
  needsKey?: string;
  set?: string;
  byHand?: true;
}

const failure = (cause: unknown) => (cause as { body?: { message?: string } }).body?.message ?? (cause instanceof Error ? cause.message : String(cause));

export function AssetLibrary({ root, open, onClose, onAdded }: { root: string; open: boolean; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("model");
  const [found, setFound] = useState<Found[]>();
  const [failed, setFailed] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [getting, setGetting] = useState<string>();
  const [token, setToken] = useState("");
  // The person's own Sketchfab token (omg assets key): kept by the engine as a secret, never shown again.
  const saveToken = async () => {
    try {
      await projectClient(root).run("assets_key", { service: "sketchfab", value: token.trim() });
      setToken("");
      toast({ title: t("assets.library.tokenSaved"), tone: "success" });
      await search(query, kind);
    } catch (cause) {
      toast({ title: t("assets.library.tokenFailed"), description: failure(cause), tone: "danger" });
    }
  };
  const search = async (words: string, of: Kind) => {
    if (!words.trim()) return;
    setSearching(true);
    try {
      const { data } = await projectClient(root).run("assets_search", { query: words.trim(), kind: of });
      const answer = data as { found: Found[]; failed: string[] };
      setFound(answer.found);
      setFailed(answer.failed);
    } catch (cause) {
      toast({ title: t("assets.library.searchFailed"), description: failure(cause), tone: "danger" });
    } finally {
      setSearching(false);
    }
  };
  const get = async (item: Found) => {
    setGetting(item.id);
    try {
      await projectClient(root).run("assets_get", { id: item.id });
      toast({ title: t("assets.library.added", { name: item.name }), tone: "success" });
      onAdded();
    } catch (cause) {
      toast({ title: t("assets.library.getFailed", { name: item.name }), description: failure(cause), tone: "danger" });
    } finally {
      setGetting(undefined);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void search(query, kind);
  };
  const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
  return (
    <Dialog open={open} onClose={onClose} size="lg" className="asset-library" title={t("assets.library.title")} description={t("assets.library.text")}>
      <form className="asset-library-search" onSubmit={submit}>
        <Tabs
          variant="pills"
          label={t("assets.kinds")}
          value={kind}
          onChange={(next) => {
            setKind(next);
            void search(query, next);
          }}
          tabs={KINDS.map((each) => ({ value: each, label: t(`assets.library.kind.${each}`) }))}
        />
        <div className="asset-library-query">
          <SearchInput value={query} onChange={setQuery} label={t("assets.library.search")} placeholder={t("assets.library.placeholder")} />
        </div>
        <Button type="submit" variant="primary" size="sm" icon={searching ? <Spinner size="sm" /> : <Search size="sm" />} disabled={searching || !query.trim()}>
          {t("assets.library.find")}
        </Button>
      </form>
      {found?.some((item) => item.needsKey) && (
        <form
          className="asset-library-token"
          onSubmit={(event) => {
            event.preventDefault();
            void saveToken();
          }}
        >
          <p className="asset-library-note">{t("assets.library.tokenText")}</p>
          <Input size="sm" type="password" autoComplete="off" aria-label={t("assets.library.token")} placeholder={t("assets.library.token")} value={token} onChange={(event) => setToken(event.target.value)} />
          <Button type="submit" variant="secondary" size="sm" disabled={!token.trim()}>
            {t("assets.library.saveToken")}
          </Button>
        </form>
      )}
      {failed.length > 0 && <p className="asset-library-note">{t("assets.library.someFailed", { sources: failed.join("; ") })}</p>}
      {found === undefined ? (
        <Empty icon={<Search size="md" />} title={t("assets.library.start")} />
      ) : found.length === 0 ? (
        <Empty icon={<Search size="md" />} title={t("assets.library.none")} />
      ) : (
        <div className="asset-library-grid">
          {found.map((item) => (
            <MediaTile
              key={item.id}
              src={item.preview}
              category={CATEGORY[item.kind]}
              name={item.name}
              title={`${item.name} · ${item.page}`}
              meta={[t("assets.library.by", { author: item.author }), item.license, item.triangles ? t("assets.library.triangles", { count: item.triangles }) : undefined, item.bytes ? megabytes(item.bytes) : undefined, item.set ? t("assets.library.kit", { kit: item.set }) : undefined].filter(Boolean).join(" · ")}
              badge={item.needsKey ? t("assets.library.needsKey") : item.byHand ? t("assets.library.byHand") : undefined}
              onClick={() => window.open(item.page, "_blank", "noreferrer")}
              action={
                item.byHand ? (
                  // Only the person can download it, signed in on its page; an agent then brings their file in, credited.
                  <IconButton size="sm" label={t("assets.library.openPage", { name: item.name })} onClick={() => window.open(item.page, "_blank", "noreferrer")}>
                    <ExternalLink size="md" />
                  </IconButton>
                ) : (
                  <IconButton size="sm" label={t("assets.library.get", { name: item.name })} disabled={!!getting} onClick={() => void get(item)}>
                    {getting === item.id ? <Spinner size="sm" /> : <Download size="md" />}
                  </IconButton>
                )
              }
            />
          ))}
        </div>
      )}
    </Dialog>
  );
}
