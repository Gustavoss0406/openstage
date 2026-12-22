// A page that runs three.js in the headless browser playtests use, with no server: what it loads is answered here.
// Model tools (`omg model look`, `omg model import`) are such pages.
import { readFile } from "node:fs/promises";
import type { Route } from "playwright-core";
import { EngineError } from "../core/errors.ts";
import { closeBrowser, launchBrowser } from "../preview/browser.ts";
import { libraryFile } from "../project/libraries.ts";

const ORIGIN = "http://three.tibum";

/** The import map a page puts in its head to import "three" and "three/addons/…". */
export const IMPORT_MAP = `<script type="importmap">{"imports":{"three":"/three/three.module.js","three/addons/":"/three/addons/"}}</script>`;

/** three.js's file for the page path `where`, or undefined when `where` isn't one. */
function threeFile(where: string): string | undefined {
  if (where === "/three/three.module.js" || where === "/three/three.core.js") return `three/build/${where.slice(7)}`;
  const addon = /^\/three\/addons\/([\w-]+(?:\/[\w.-]+)*\.js)$/.exec(where)?.[1];
  return addon && !addon.split("/").includes("..") ? `three/examples/jsm/${addon}` : undefined;
}

export interface ThreeRun {
  /** What the page set `window.__done` to. */
  done: Record<string, unknown>;
  /** What the page POSTed to /out, if it did. */
  posted?: Uint8Array;
  /** The page as a PNG, when asked for. */
  picture?: Uint8Array;
}

/**
 * Opens `html` and waits for it to set `window.__done` (`{ error }` when it failed). `file` answers its other
 * requests (a model and what the model loads), by page path; `what` says, in errors, what the page was doing.
 */
export async function inThree(
  html: string,
  options: { what: string; file?: (where: string) => Promise<Uint8Array | undefined>; viewport?: { width: number; height: number }; picture?: boolean; timeoutMs?: number },
): Promise<ThreeRun> {
  const browser = await launchBrowser();
  try {
    const problems: string[] = [];
    // What goes wrong while answering reaches the caller: nothing waits for a route's promise, so thrown there it would
    // end the engine.
    let refuse!: (cause: EngineError) => void;
    const refused = new Promise<never>((_, reject) => (refuse = reject));
    refused.catch(() => {});
    let posted: Uint8Array | undefined;
    const page = await browser.newPage({ viewport: options.viewport ?? { width: 800, height: 600 }, deviceScaleFactor: 1 });
    const answer = async (route: Route) => {
      const where = decodeURIComponent(new URL(route.request().url()).pathname);
      if (where === "/") return route.fulfill({ contentType: "text/html", body: html });
      if (where === "/out" && route.request().method() === "POST") {
        posted = new Uint8Array(route.request().postDataBuffer() ?? Buffer.alloc(0));
        return route.fulfill({ status: 204, body: "" });
      }
      const spec = threeFile(where);
      const library = spec && (await libraryFile(spec));
      if (spec && !library) throw new EngineError("unavailable", `This installation has no ${spec} to work with models. Install OpenStage again.`);
      const body = library ? await readFile(library) : await options.file?.(where);
      if (body) return route.fulfill({ contentType: library ? "text/javascript" : "application/octet-stream", body: Buffer.from(body) });
      if (where !== "/favicon.ico") problems.push(`${where.replace(/^\/model\//, "")} isn't there`);
      return route.fulfill({ status: 404, body: "" });
    };
    await page.route(`${ORIGIN}/**`, (route) => answer(route).catch((cause: unknown) => refuse(cause instanceof EngineError ? cause : new EngineError("failed", cause instanceof Error ? cause.message : String(cause)))));
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => message.type() === "error" && !message.text().startsWith("Failed to load resource") && problems.push(message.text()));
    // The page works in a module that may take a while, so its load event comes late: `__done` says when it is done.
    await page.goto(`${ORIGIN}/`, { waitUntil: "commit" });
    const finished = page.waitForFunction("window.__done", undefined, { timeout: options.timeoutMs ?? 60_000 }).catch(() => {
      throw new EngineError("failed", `three.js didn't ${options.what}${problems.length ? `: ${problems.join("; ")}` : ""}.`);
    });
    finished.catch(() => {});
    const handle = await Promise.race([finished, refused]);
    const done = (await handle.jsonValue()) as Record<string, unknown>;
    if (typeof done.error === "string") throw new EngineError("failed", `three.js couldn't ${options.what}: ${done.error}`);
    return { done, ...(posted ? { posted } : {}), ...(options.picture ? { picture: new Uint8Array(await page.screenshot({ type: "png" })) } : {}) };
  } finally {
    await closeBrowser(browser);
  }
}
