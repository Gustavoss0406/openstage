// The gateway to Tibum's model relay (M29): agents send requests in the relay's formats to <engine>/gateway/v1
// with the engine's token, and the engine sends them on with the account's relay key, which it trades for at the
// cloud, keeps, trades again when refused and forgets on signing out. Against the fake cloud and its fake relay.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { EngineClient } from "../packages/client/src/index.ts";
import { canvasModule, generateModule, projectModule, providersModule, startEngine, type RunningEngine } from "../packages/engine/src/index.ts";
import { EntryCatalog } from "../packages/engine/src/core/catalog.ts";
import { Config } from "../packages/engine/src/core/config.ts";
import { Gateway, gatewayEntries, TIBUM_MEDIA_FILE, ownModels, parseRetryAfterMs, relayError } from "../packages/engine/src/gateway/module.ts";
import { syncTibumMedia } from "../packages/engine/src/generate/tibum.ts";
import { TIBUM_PROVIDER, piProvider } from "../packages/engine/src/providers/custom.ts";
import { piHasKey, providerKeys } from "../packages/engine/src/providers/module.ts";
import { FREE_PROVIDER, FREE_PROVIDERS, geminiBody, pickModel } from "../packages/engine/src/router/module.ts";
import { fakeCloud, FAKE_USER, RELAY_MODELS, type FakeCloud } from "./fakes.ts";

let home: string;
let engine: RunningEngine;
let cloud: FakeCloud;
const previous = { cloud: process.env.OMG_CLOUD_URL, auth: process.env.OMG_AUTH_URL, key: process.env.OMG_AUTH_KEY };

const signIn = () => {
  const account = { version: 1, service: "http://auth.invalid", accessToken: "access-1", refreshToken: "refresh-1", expiresAt: Math.floor(Date.now() / 1000) + 3600, user: { id: FAKE_USER.id, name: FAKE_USER.name } };
  writeFileSync(path.join(home, "account.json"), JSON.stringify(account), { mode: 0o600 });
};

beforeEach(async () => {
  home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "omg-gateway-")));
  cloud = await fakeCloud();
  process.env.OMG_CLOUD_URL = cloud.url;
  process.env.OMG_AUTH_URL = "http://auth.invalid";
  process.env.OMG_AUTH_KEY = "key";
});

afterEach(async () => {
  await engine?.close();
  await cloud.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 20 });
  for (const [name, value] of [["OMG_CLOUD_URL", previous.cloud], ["OMG_AUTH_URL", previous.auth], ["OMG_AUTH_KEY", previous.key]] as const)
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
});

const client = () => new EngineClient({ url: engine.url, token: engine.token });
const ask = (pathname: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  fetch(`${engine.url}/gateway/v1${pathname}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { authorization: `Bearer ${engine.token}`, "content-type": "application/json", ...init.headers },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });

describe("the gateway to Tibum's models", () => {
  test("signed out, it says to sign in; without the engine's token it refuses before anything", async () => {
    engine = await startEngine({ home, modules: [] });
    const signedOut = await ask("/models");
    expect(signedOut.status).toBe(401);
    expect(await signedOut.json()).toEqual({ type: "error", error: { type: "authentication_error", message: "Using Tibum's models needs you signed in to Tibum. Run `omg account login`." } });
    await expect(client().run("gateway_status", {})).rejects.toMatchObject({ body: { code: "auth_required" } });

    signIn();
    for (const headers of [{ authorization: "Bearer wrong" }, { authorization: "" }, { cookie: "omg_session=x", authorization: "" }] as Record<string, string>[]) {
      const refused = await ask("/models", { headers });
      expect(refused.status).toBe(401);
      expect(((await refused.json()) as { error: { message: string } }).error.message).toBe("Use the Tibum engine's token as the API key.");
    }
    expect((await fetch(`${engine.url}/gateway/models`, { headers: { authorization: `Bearer ${engine.token}` } })).status).toBe(404);
    expect(cloud.relay.credentials).toBe(0);
  });

  test("signed in, it trades for the relay key once, keeps it, and passes each format on, streamed", async () => {
    signIn();
    engine = await startEngine({ home, modules: [] });
    const status = await client().run("gateway_status", {});
    // `chat`: the ones an agent talks to, without the picture model; endpoint-typed subsets for Claude Code, Codex, and images.
    expect(status.data).toEqual({
      url: `${engine.url}/gateway/v1`,
      models: RELAY_MODELS,
      chat: ["gpt-5.1", "claude-sonnet-4-5"],
      anthropic: ["claude-sonnet-4-5"],
      openai: ["gpt-5.1"],
      image: ["gpt-image-1"],
    });
    expect(cloud.relay.credentials).toBe(1);

    // OpenAI's Chat Completions, streamed: the words come as the relay sends them, more than one read.
    const chat = await ask("/chat/completions", { body: { model: "gpt-5.1", stream: true, messages: [{ role: "user", content: "Hi" }] } });
    expect(chat.status).toBe(200);
    expect(chat.headers.get("content-type")).toBe("text/event-stream");
    const reader = chat.body!.getReader();
    const reads: string[] = [];
    for (let part = await reader.read(); !part.done; part = await reader.read()) reads.push(new TextDecoder().decode(part.value));
    expect(reads.length).toBeGreaterThan(1);
    expect(reads.join("")).toContain('"content":"relay."');
    expect(reads.join("")).toMatch(/data: \[DONE\]\n\n$/);

    // OpenAI's Responses, whole.
    const responses = await ask("/responses", { body: { model: "gpt-5.1", input: "Hi" } });
    expect(((await responses.json()) as { output: { content: { text: string }[] }[] }).output[0]!.content[0]!.text).toBe("Hello from the relay.");
    // Anthropic's Messages, as Claude Code sends them: its key as x-api-key, a query, streamed.
    const messages = await fetch(`${engine.url}/gateway/v1/messages?beta=true`, {
      method: "POST",
      headers: { "x-api-key": engine.token, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-sonnet-4-5", stream: true, max_tokens: 100, messages: [{ role: "user", content: "Hi" }] }),
    });
    const text = await messages.text();
    expect(text).toContain("event: message_start");
    expect(text).toContain('"text":"relay."');

    // The relay saw the relay key on every request: never the engine's token or the account's sign-in.
    expect(cloud.relay.seen.map((seen) => [seen.method, seen.path, seen.key])).toEqual([
      ["GET", "/models", "sk-relay-1"],
      ["POST", "/chat/completions", "sk-relay-1"],
      ["POST", "/responses", "sk-relay-1"],
      ["POST", "/messages", "sk-relay-1"],
    ]);
    expect(cloud.relay.seen[1]!.body).toMatchObject({ model: "gpt-5.1", stream: true });
    expect(cloud.relay.credentials).toBe(1);

    // Kept for the account: an engine started again doesn't trade again. Nothing shown has the key.
    await engine.close();
    engine = await startEngine({ home, modules: [] });
    expect((await ask("/models")).status).toBe(200);
    expect(cloud.relay.credentials).toBe(1);
    const shown = JSON.stringify([await client().run("gateway_status", {}), await client().run("jobs_list", {})]);
    expect(shown).not.toContain("sk-relay");
    expect(shown).not.toContain("access-1");
  });

  test("a key the relay stops taking is traded again once; a spent balance says the credits ran out; signing out forgets the key", async () => {
    signIn();
    engine = await startEngine({ home, modules: [] });
    expect((await ask("/models")).status).toBe(200);
    cloud.relay.key = "sk-relay-2";
    const again = await ask("/chat/completions", { body: { model: "gpt-5.1", messages: [{ role: "user", content: "Hi" }] } });
    expect(again.status).toBe(200);
    expect(cloud.relay.credentials).toBe(2);
    expect(cloud.relay.seen.slice(-2).map((seen) => seen.key)).toEqual(["sk-relay-1", "sk-relay-2"]);

    cloud.relay.broke = true;
    const broke = await ask("/chat/completions", { body: { model: "gpt-5.1", messages: [{ role: "user", content: "Hi" }] } });
    expect(broke.status).toBe(403);
    expect(((await broke.json()) as { error: { message: string } }).error.message).toBe("Your Tibum subscription quota has run out. Manage your plan at https://account.tibum.app/billing.");

    // Distinct New API subscription error codes surface accurate messages pointing at the deployment's dashboard_url.
    cloud.relay.broke = false;
    cloud.dashboardUrl = "https://account-staging.tibum.app";
    cloud.relay.key = "sk-relay-3";
    expect((await ask("/models")).status).toBe(200);
    cloud.relay.deny = "subscription_required";
    const noSub = await ask("/chat/completions", { body: { model: "gpt-5.1", messages: [{ role: "user", content: "Hi" }] } });
    expect(noSub.status).toBe(403);
    expect(((await noSub.json()) as { error: { message: string } }).error.message).toBe("A Tibum subscription is required to use Tibum's models. View plans at https://account-staging.tibum.app/plans.");
    cloud.relay.deny = "subscription_model_unavailable";
    const wrongModel = await ask("/chat/completions", { body: { model: "o3-pro", messages: [{ role: "user", content: "Hi" }] } });
    expect(wrongModel.status).toBe(403);
    expect(((await wrongModel.json()) as { error: { message: string } }).error.message).toBe("Model o3-pro is not included in your subscription. View plans at https://account-staging.tibum.app/plans.");
    cloud.relay.deny = undefined;

    const kept = path.join(home, "relay.json");
    expect(JSON.parse(readFileSync(kept, "utf8"))).toMatchObject({ user: FAKE_USER.id, apiKey: "sk-relay-3", dashboardUrl: "https://account-staging.tibum.app" });
    await client().run("account_logout", {});
    expect(existsSync(kept)).toBe(false);
    expect((await ask("/models")).status).toBe(401);
  });
});

describe("omg gen on the account: the relay's pictures and the cloud's free 3D", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  // No Codex here, whatever this computer has (it's looked for on every call): Tibum's models are the defaults.
  let codex: string | undefined;
  beforeEach(() => {
    codex = process.env.OMG_CODEX;
    process.env.OMG_CODEX = "no-codex";
  });
  afterEach(() => {
    if (codex === undefined) delete process.env.OMG_CODEX;
    else process.env.OMG_CODEX = codex;
  });
  const start = async () => {
    engine = await startEngine({ home, modules: [projectModule(), canvasModule(), generateModule()] });
  };
  const game = () => {
    const root = path.join(home, "game");
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, "tibum.json"), "{}\n");
    writeFileSync(path.join(root, "ship.png"), PNG);
    return root;
  };
  const settled = async (present: boolean) => {
    for (let tries = 0; tries < 100 && Boolean(engine.catalog.get("tibum_3d")) !== present; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
  };

  test("signed out there are none; signed in, gen makes them from the account, and they go on signing out", async () => {
    const root = game();
    await start();
    expect(engine.catalog.get("tibum_image")).toBeUndefined();
    await engine.close();

    signIn();
    await start();
    await settled(true);
    const inGame = new EngineClient({ url: engine.url, token: engine.token, cwd: root });
    // The relay's image model and the cloud's free tiers, by the names `gen` takes.
    const listed = (await inGame.run("models", {})).text;
    expect(listed).toContain("tibum/gpt-image-1  gpt-image-1  (default)");
    expect(listed).toContain("tibum/Gen-2.5-Medium  Rodin Gen 2.5 Medium  (default)");
    expect(listed).toContain("tibum/Gen-2.5-High  Rodin Gen 2.5 High");

    // A picture: paid from the credits, so a chat asks first.
    const cost = (media: string, input: Record<string, unknown>) => engine.catalog.get(`gen_${media}`)!.cost!(input, { home, cwd: root, signal: new AbortController().signal, progress: () => {} });
    expect(await cost("image", { prompt: "a ship" })).toEqual({ model: "gpt-image-1", free: false });
    const drawn = await inGame.run("gen_image", { prompt: "a ship", aspectRatio: "3:2" }, { yes: true });
    expect(drawn.text).toContain("Drew it with gpt-image-1, on your Tibum subscription:");
    const drawnFile = (drawn as { files?: string[] }).files?.[0] ?? "";
    expect(drawnFile).toMatch(/\.tibum[\\/]media[\\/]tibum[\\/]image-\d{4}-\d{2}-\d{2}-[0-9a-f]{10}\.png$/);
    expect(readFileSync(drawnFile)).toEqual(PNG);
    // With a reference: the edits API, as a form.
    await inGame.run("gen_image", { prompt: "the ship, red", images: ["ship.png"] }, { yes: true });
    expect(cloud.relay.seen.filter((seen) => seen.path.startsWith("/images/")).map((seen) => [seen.path, seen.key, seen.body?.model, seen.body?.size ?? seen.body?.images])).toEqual([
      ["/images/generations", "sk-relay-1", "gpt-image-1", "1536x1024"],
      ["/images/edits", "sk-relay-1", "gpt-image-1", 1],
    ]);
    // The monthly subscription quota runs out: it says so, and where to manage the plan.
    cloud.relay.broke = true;
    await expect(inGame.run("gen_image", { prompt: "a ship" }, { yes: true })).rejects.toMatchObject({ body: { code: "failed", message: "Your Tibum subscription quota has run out. Manage your plan at https://account.tibum.app/billing.", next: "https://account.tibum.app/billing" } });

    // 3D: free, from pictures, not a prompt.
    await expect(inGame.run("gen_3d", { prompt: "a ship" }, { yes: true })).rejects.toThrow("takes no prompt");
    expect(await cost("3d", { images: ["ship.png"] })).toEqual({ model: "Rodin Gen 2.5 Medium", free: true });
    const made = await inGame.run("gen_3d", { images: ["ship.png"], options: { polycount: 10_000 } }, { yes: true });
    expect(made.text).toContain("Made it with Rodin Gen 2.5 Medium, on Tibum's free daily quota:");
    const glb = (made as { files?: string[] }).files?.[0] ?? "";
    expect(readFileSync(glb).subarray(0, 4).toString()).toBe("glTF");
    expect(cloud.free3d.jobs.map((job) => ({ ...job.body, images: job.body.images.length, key: job.key.length }))).toEqual([{ provider: "cloud-hyper3d", modelId: "Gen-2.5-Medium", images: 1, targetPolycount: 10_000, texture: true, pbr: false, key: 36 }]);
    // Used up for today: it says so before asking the cloud for a job.
    cloud.free3d.remaining = 0;
    await expect(inGame.run("gen_3d", { images: ["ship.png"] }, { yes: true })).rejects.toThrow("Your daily free quota is exhausted");
    expect(cloud.free3d.jobs).toHaveLength(1);

    // Signed out: they go.
    await client().run("account_logout", {});
    await settled(false);
    expect(engine.catalog.get("tibum_image")).toBeUndefined();
    expect(engine.catalog.get("tibum_3d")).toBeUndefined();
  }, 30_000);
});

describe("the account's subscription and usage", () => {
  test("account_subscription, plans, checkout, billing, usage, and post-subscribe model refresh", async () => {
    engine = await startEngine({ home, modules: [] });
    await expect(client().run("account_usage", {})).rejects.toMatchObject({ body: { code: "auth_required" } });
    await expect(client().run("account_subscription", {})).rejects.toMatchObject({ body: { code: "auth_required" } });
    // Public plans work even while signed out.
    const plans = await client().run("account_plans", {});
    expect(plans.text).toContain("Plus");
    expect((plans.data as { plans: { key: string }[] }).plans.map((plan) => plan.key)).toEqual(["7", "8"]);
    await engine.close();

    // Start signed in without a subscription: relay returns no models until subscription activates.
    cloud.dashboardUrl = "https://account-staging.tibum.app";
    cloud.subscription = { account_status: "unavailable", currency: "USD", current: null, payment_issue: null, activation: null, quota: null };
    cloud.relay.models = [];
    signIn();
    engine = await startEngine({ home, modules: [projectModule(), canvasModule(), generateModule()] });
    const unsub = await client().run("account_subscription", {});
    expect(unsub.text).toBe("Not subscribed. View plans at https://account-staging.tibum.app/plans.");
    expect(engine.catalog.get("tibum_image")).toBeUndefined();
    const checkout = await client().run("account_checkout", { plan: "7", browser: false });
    expect(checkout.data).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_7", opened: false });

    // Once Stripe activates the subscription, checking subscription automatically refreshes relay models.
    cloud.subscription = {
      account_status: "active",
      currency: "USD",
      current: { plan_key: "7", plan_name: "Plus", price: 20, duration_unit: "month", duration_value: 1, status: "active", renews_at: "2027-01-05T00:00:00.000Z", cancel_at_period_end: false, managed_by: "stripe" },
      payment_issue: null,
      activation: null,
      quota: { total: 30, used: 4.5, resets_at: "2027-01-05T00:00:00.000Z" },
    };
    cloud.relay.models = RELAY_MODELS;
    const active = await client().run("account_subscription", {});
    expect(active.text).toBe("Plus · $25.50 of $30.00 left · renews 2027-01-05. Manage at https://account-staging.tibum.app/billing.");
    expect(engine.catalog.get("tibum_image")).toBeDefined();

    const portal = await client().run("account_billing", { browser: false });
    expect(portal.data).toEqual({ url: "https://billing.stripe.com/p/session/bps_test_123", opened: false });

    // Concurrent `account_subscription` and `account_usage` share one upstream `/api/billing/subscription` request.
    const hitsBefore = cloud.subscriptionReads;
    cloud.subscriptionDelayMs = 40;
    const [, usage] = await Promise.all([client().run("account_subscription", {}), client().run("account_usage", {})]);
    cloud.subscriptionDelayMs = 0;
    expect(cloud.subscriptionReads - hitsBefore).toBe(1);
    expect(usage.text).toBe(
      [
        "Plus · $25.50 of $30.00 left · renews 2027-01-05. Manage at https://account-staging.tibum.app/billing.",
        "Last 30 days: $0.04 over 2 requests.",
        "  2026-12-05 10:30  gpt-5.1  1,200 in, 300 out  $0.0042",
        "  2026-12-04 09:00  gpt-image-1  40 in, 0 out  $0.04",
      ].join("\n"),
    );
    expect(usage.data).toMatchObject({
      summary: { total_requests: 2, currency: "USD" },
      logs: [{ model: "gpt-5.1", key_name: "tibum" }, { model: "gpt-image-1", key_name: "tibum" }],
      subscription: { current: { plan_name: "Plus" }, quota: { total: 30, used: 4.5 } },
      dashboardUrl: "https://account-staging.tibum.app",
      billingUrl: "https://account-staging.tibum.app/billing",
    });
    // More than a page: it says how to see the rest.
    cloud.usage.logs = Array.from({ length: 25 }, (_, index) => ({ model: "gpt-5.1", in: 10, out: 10, amount: 0.001, at: `2026-12-0${(index % 5) + 1}T00:00:00.000Z` }));
    const second = await client().run("account_usage", { page: 2 });
    expect(second.text.split("\n")).toHaveLength(1 + 5 + 1);
    expect(second.text).toContain("Page 2 of 2: --page for another.");

    // Quota exhausted: every agent reads this error (OpenAI's shape and Anthropic's), and says it.
    cloud.relay.broke = true;
    for (const [pathname, body] of [["/chat/completions", { model: "gpt-5.1", messages: [{ role: "user", content: "Hi" }] }], ["/messages", { model: "claude-sonnet-4-5", max_tokens: 10, messages: [{ role: "user", content: "Hi" }] }]] as const) {
      const refused = await ask(pathname, { body });
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ type: "error", error: { type: "permission_error", message: "Your Tibum subscription quota has run out. Manage your plan at https://account-staging.tibum.app/billing." } });
    }

    // Encoded traversal segments are rejected before forwarding to the relay.
    for (const bad of ["/%2e%2e/admin", "/..%5cadmin", "/%ZZ"]) {
      const denied = await ask(bad, { method: "GET" });
      expect(denied.status).toBe(404);
    }
  });

  test("disabling the built-in tibum provider hides its language and media models without signing out", async () => {
    signIn();
    engine = await startEngine({ home, modules: [projectModule(), providersModule(), generateModule()] });
    expect((await client().run("providers", {})).data).toMatchObject({ tibum: { signedIn: true, enabled: true } });
    expect(piHasKey(home)).toBe(true);
    expect(ownModels(home, "anthropic").map((model) => model.id)).toContain("tibum/claude-sonnet-4-5");
    expect((await client().run("models", { media: "image" })).text).toContain("tibum/gpt-image-1");

    const off = await client().run("provider_enable", { provider: "tibum", enabled: false });
    expect(off.data).toEqual({ provider: "tibum", enabled: false });
    expect((await client().run("providers", {})).data).toMatchObject({ tibum: { signedIn: true, enabled: false } });
    expect(piHasKey(home)).toBe(false);
    expect(ownModels(home, "anthropic")).toEqual([]);
    expect(ownModels(home, "openai")).toEqual([]);
    expect((await client().run("models", { media: "image" })).text).not.toContain("tibum/");
    expect((await client().run("models", { media: "3d" })).text).not.toContain("tibum/");

    // Re-enabling restores both language and media models without re-signing in.
    await client().run("provider_enable", { provider: "tibum", enabled: true });
    expect(piHasKey(home)).toBe(true);
    expect(ownModels(home, "openai").map((model) => model.id)).toContain("tibum/gpt-5.1");
    expect((await client().run("models", { media: "image" })).text).toContain("tibum/gpt-image-1");
  });
});

describe("gateway races, caching, quotas, errors, and LAN locality", () => {
  const makeAccount = (userId: string | undefined) => {
    let current = userId ? { id: userId, name: userId } : undefined;
    return {
      setUser(next: string | undefined) {
        current = next ? { id: next, name: next } : undefined;
      },
      user: () => current,
      accessToken: async () => {
        if (!current) throw new Error("not signed in");
        return "access-1";
      },
    };
  };

  test("forget() ignores in-flight credential, model, Pi, and media syncs and removes persisted caches", async () => {
    const config = new Config(home);
    const account = makeAccount(FAKE_USER.id);
    let releaseModels: (() => void) | undefined;
    const modelsGate = new Promise<void>((resolve) => {
      releaseModels = resolve;
    });
    let releaseCatalog: (() => void) | undefined;
    const catalogGate = new Promise<void>((resolve) => {
      releaseCatalog = resolve;
    });
    const interceptedFetch: typeof fetch = async (input, init) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (target.endsWith("/relay/v1/models")) await modelsGate;
      if (target.endsWith("/v1/cloud/catalog")) await catalogGate;
      return fetch(input, init);
    };
    const gateway = new Gateway({ home, config, account, token: "engine-tok", fetch: interceptedFetch });
    const catalog = new EntryCatalog("0.0.0-test");

    // Start Pi and media syncs while signed in; they pause waiting on relay/catalog.
    const piPromise = gateway.syncPi(home, "http://127.0.0.1:4321");
    const mediaPromise = syncTibumMedia(catalog, gateway);
    await new Promise((resolve) => setTimeout(resolve, 40));

    // Sign out mid-flight: forget() increments generation and clears all persisted files & Pi provider.
    account.setUser(undefined);
    gateway.forget();
    releaseModels?.();
    releaseCatalog?.();
    expect(await piPromise).toBe(false);
    expect(await mediaPromise).toEqual([]);

    expect(existsSync(path.join(home, "relay.json"))).toBe(false);
    expect(existsSync(path.join(home, "relay-models.json"))).toBe(false);
    expect(existsSync(path.join(home, TIBUM_MEDIA_FILE))).toBe(false);
    expect(piProvider(home, TIBUM_PROVIDER)).toBeUndefined();
    expect(catalog.get("tibum_image")).toBeUndefined();
    expect(catalog.get("tibum_3d")).toBeUndefined();
  });

  test("staggered 401 retries reuse an already-rotated relay key instead of re-trading twice", async () => {
    const config = new Config(home);
    const account = makeAccount(FAKE_USER.id);
    const gateway = new Gateway({ home, config, account, token: "engine-tok" });
    const first = await gateway.credential();
    expect(first.apiKey).toBe("sk-relay-1");
    expect(cloud.relay.credentials).toBe(1);

    cloud.relay.key = "sk-relay-2";
    const rotated = await gateway.credential(undefined, first.apiKey);
    expect(rotated.apiKey).toBe("sk-relay-2");
    expect(cloud.relay.credentials).toBe(2);

    // A staggered caller still holding the old key reuses sk-relay-2 without hitting /api/credential again.
    const reused = await gateway.credential(undefined, first.apiKey);
    expect(reused.apiKey).toBe("sk-relay-2");
    expect(cloud.relay.credentials).toBe(2);
  });

  test("persisted relay-models.json and tibum-media.json survive restart within TTL and bypass on --refresh", async () => {
    signIn();
    let catalogHits = 0;
    let quotaHits = 0;
    const countingFetch: typeof fetch = (input, init) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (target.endsWith("/v1/cloud/catalog")) catalogHits++;
      if (target.endsWith("/v1/me/quotas")) quotaHits++;
      return fetch(input, init);
    };
    engine = await startEngine({ home, modules: [projectModule(), generateModule()], fetch: countingFetch });
    for (let tries = 0; tries < 100 && !engine.catalog.get("tibum_3d"); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(engine.catalog.get("tibum_image")).toBeDefined();
    expect(engine.catalog.get("tibum_3d")).toBeDefined();
    const modelHitsAfterFirst = cloud.relay.seen.filter((seen) => seen.path === "/models").length;
    expect(modelHitsAfterFirst).toBe(1);
    expect(catalogHits).toBe(1);
    expect(quotaHits).toBe(1);

    const savedRelay = JSON.parse(readFileSync(path.join(home, "relay-models.json"), "utf8")) as { user?: string; cloud?: string; syncedAt?: number };
    expect(savedRelay.user).toBe(FAKE_USER.id);
    expect(savedRelay.cloud).toBe(cloud.url);
    expect(typeof savedRelay.syncedAt).toBe("number");
    expect(existsSync(path.join(home, TIBUM_MEDIA_FILE))).toBe(true);

    // Restart within TTL: models and media entries load from persisted caches with zero upstream requests.
    await engine.close();
    engine = await startEngine({ home, modules: [projectModule(), generateModule()], fetch: countingFetch });
    for (let tries = 0; tries < 100 && !engine.catalog.get("tibum_3d"); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(engine.catalog.get("tibum_image")).toBeDefined();
    expect(engine.catalog.get("tibum_3d")).toBeDefined();
    expect(cloud.relay.seen.filter((seen) => seen.path === "/models").length).toBe(modelHitsAfterFirst);
    expect(catalogHits).toBe(1);
    expect(quotaHits).toBe(1);

    // Explicit --refresh bypasses persisted caches.
    await client().run("gateway_status", { refresh: true });
    expect(cloud.relay.seen.filter((seen) => seen.path === "/models").length).toBe(modelHitsAfterFirst + 1);
    expect(catalogHits).toBe(2);
    expect(quotaHits).toBe(2);
  });

  test("quotas() deduplicates in-flight calls, caches for TTL, and clears on forget/clearQuotas", async () => {
    const config = new Config(home);
    const account = makeAccount(FAKE_USER.id);
    let quotaHits = 0;
    const countingFetch: typeof fetch = async (input, init) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (target.endsWith("/v1/me/quotas")) {
        quotaHits++;
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      return fetch(input, init);
    };
    const gateway = new Gateway({ home, config, account, token: "engine-tok", fetch: countingFetch });
    const [a, b] = await Promise.all([gateway.quotas(), gateway.quotas()]);
    expect(quotaHits).toBe(1);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);

    // Second read within TTL hits cache.
    await gateway.quotas();
    expect(quotaHits).toBe(1);

    // clearQuotas forces a fresh upstream request.
    gateway.clearQuotas();
    await gateway.quotas();
    expect(quotaHits).toBe(2);
  });

  test("402, 429 (Retry-After), and post-retry 401 are handled cleanly in relayError, gateway.handle, and 3D job polling", async () => {
    expect(parseRetryAfterMs("12")).toBe(12_000);
    const err402 = relayError(402, { error: { message: "Payment required" } }, "https://account.tibum.app");
    expect(err402.code).toBe("failed");
    expect(err402.retryable).toBe(false);
    expect(err402.next).toBe("https://account.tibum.app/billing");

    const err429 = relayError(429, { error: { message: "Slow down" } }, "https://account.tibum.app", "7");
    expect(err429.code).toBe("unavailable");
    expect(err429.retryable).toBe(true);
    expect(err429.message).toContain("7s");

    // Verify gateway.handle() surfaces 402, 429 (preserving Retry-After), and post-retry 401.
    signIn();
    let mode: "402" | "429" | "401-always" | "normal" = "normal";
    const mockFetch: typeof fetch = async (input, init) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (target.includes("/relay/v1/chat/completions")) {
        if (mode === "402") return new Response(JSON.stringify({ error: { message: "Quota empty" } }), { status: 402, headers: { "content-type": "application/json" } });
        if (mode === "429") return new Response(JSON.stringify({ error: { message: "Too many requests" } }), { status: 429, headers: { "content-type": "application/json", "retry-after": "5" } });
        if (mode === "401-always") return new Response(JSON.stringify({ error: { message: "Bad key" } }), { status: 401, headers: { "content-type": "application/json" } });
      }
      return fetch(input, init);
    };
    engine = await startEngine({ home, modules: [], fetch: mockFetch });

    mode = "402";
    const res402 = await ask("/chat/completions", { body: { model: "gpt-5.1", messages: [{ role: "user", content: "Hi" }] } });
    expect(res402.status).toBe(402);
    expect(await res402.json()).toMatchObject({ type: "error", error: { type: "insufficient_quota" } });

    mode = "429";
    const res429 = await ask("/chat/completions", { body: { model: "gpt-5.1", messages: [{ role: "user", content: "Hi" }] } });
    expect(res429.status).toBe(429);
    expect(res429.headers.get("retry-after")).toBe("5");
    expect(await res429.json()).toMatchObject({ type: "error", error: { type: "rate_limit_error" } });

    mode = "401-always";
    const res401 = await ask("/chat/completions", { body: { model: "gpt-5.1", messages: [{ role: "user", content: "Hi" }] } });
    expect(res401.status).toBe(401);
    expect(await res401.json()).toEqual({ type: "error", error: { type: "authentication_error", message: "Tibum's model relay didn't take the account's key. Run `omg account login`." } });
    await engine.close();

    // 3D job polling retries transient 429 (Retry-After: 0) instead of failing the job immediately.
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const root = path.join(home, "game-retry");
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, "tibum.json"), "{}\n");
    writeFileSync(path.join(root, "ship.png"), PNG);
    let injected429 = false;
    const pollRetryFetch: typeof fetch = async (input, init) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!injected429 && /\/v1\/cloud\/jobs\/job-\d+$/.test(target)) {
        injected429 = true;
        return new Response(JSON.stringify({ message: "Rate limited" }), { status: 429, headers: { "content-type": "application/json", "retry-after": "0" } });
      }
      return fetch(input, init);
    };
    engine = await startEngine({ home, modules: [projectModule(), canvasModule(), generateModule()], fetch: pollRetryFetch });
    for (let tries = 0; tries < 100 && !engine.catalog.get("tibum_3d"); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    const inGame = new EngineClient({ url: engine.url, token: engine.token, cwd: root });
    const made = await inGame.run("gen_3d", { images: ["ship.png"] }, { yes: true });
    expect(injected429).toBe(true);
    expect(made.text).toContain("Made it with Rodin Gen 2.5 Medium");
  }, 30_000);

  test("syncTibumMedia preserves existing entries on transient errors and removes them on auth_required", async () => {
    const config = new Config(home);
    const account = makeAccount(FAKE_USER.id);
    let failMode: "none" | "503" | "401" = "none";
    const flakyFetch: typeof fetch = async (input, init) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (failMode !== "none" && (target.includes("/relay/v1/models") || target.endsWith("/v1/cloud/catalog") || target.endsWith("/v1/me/quotas"))) {
        return new Response(JSON.stringify({ error: { message: failMode } }), { status: Number(failMode), headers: { "content-type": "application/json" } });
      }
      return fetch(input, init);
    };
    const gateway = new Gateway({ home, config, account, token: "engine-tok", fetch: flakyFetch });
    const catalog = new EntryCatalog("0.0.0-test");

    expect(await syncTibumMedia(catalog, gateway)).toEqual(["tibum_image", "tibum_3d"]);

    // Transient 503 after cache invalidation preserves both entries.
    failMode = "503";
    gateway.clearModels();
    expect(await syncTibumMedia(catalog, gateway)).toEqual(["tibum_image", "tibum_3d"]);
    expect(catalog.get("tibum_image")).toBeDefined();
    expect(catalog.get("tibum_3d")).toBeDefined();

    // auth_required removes them.
    failMode = "401";
    gateway.clearModels();
    expect(await syncTibumMedia(catalog, gateway)).toEqual([]);
    expect(catalog.get("tibum_image")).toBeUndefined();
    expect(catalog.get("tibum_3d")).toBeUndefined();
  });

  test("initial subscription read syncs models when active subscription disagrees with empty local snapshot", async () => {
    // Engine starts signed in with no relay models yet, then user subscribes before the first account_subscription call.
    cloud.subscription = { account_status: "unavailable", currency: "USD", current: null, payment_issue: null, activation: null, quota: null };
    cloud.relay.models = [];
    signIn();
    engine = await startEngine({ home, modules: [projectModule(), canvasModule(), generateModule()] });
    expect(engine.catalog.get("tibum_image")).toBeUndefined();

    cloud.subscription = {
      account_status: "active",
      currency: "USD",
      current: { plan_key: "7", plan_name: "Plus", price: 20, duration_unit: "month", duration_value: 1, status: "active", renews_at: "2027-01-05T00:00:00.000Z", cancel_at_period_end: false, managed_by: "stripe" },
      payment_issue: null,
      activation: null,
      quota: { total: 30, used: 0, resets_at: "2027-01-05T00:00:00.000Z" },
    };
    cloud.relay.models = RELAY_MODELS;
    await client().run("account_subscription", {});
    expect(engine.catalog.get("tibum_image")).toBeDefined();
  });

  test("GET /api/usage attaches a timeout signal and gateway.cloud classifies timeouts as retryable unavailable", async () => {
    const config = new Config(home);
    const account = makeAccount(FAKE_USER.id);
    let usageHadSignal = false;
    const inspectingFetch: typeof fetch = async (input, init) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (target.includes("/api/usage")) {
        usageHadSignal = Boolean(init?.signal);
      }
      if (target.includes("/api/slow")) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
        });
      }
      return fetch(input, init);
    };
    const gateway = new Gateway({ home, config, account, token: "engine-tok", fetch: inspectingFetch });
    const entries = gatewayEntries(gateway, () => "http://127.0.0.1:4321", { openBrowser: () => true, refreshModels: async () => {} });
    const usageEntry = entries.find((entry) => entry.descriptor.name === "account_usage")!;
    await usageEntry.run({}, { home, signal: new AbortController().signal, progress: () => {} });
    expect(usageHadSignal).toBe(true);

    await expect(gateway.cloud("/api/slow", {}, AbortSignal.timeout(25))).rejects.toMatchObject({ code: "unavailable", retryable: true });
  });

  test("account_checkout and account_billing never launch host browser when called over LAN (lan: true)", async () => {
    const config = new Config(home);
    const account = makeAccount(FAKE_USER.id);
    const gateway = new Gateway({ home, config, account, token: "engine-tok" });
    let openedUrls: string[] = [];
    const entries = gatewayEntries(gateway, () => "http://127.0.0.1:4321", {
      openBrowser: (target) => {
        openedUrls.push(target);
        return true;
      },
      refreshModels: async () => {},
    });
    const checkout = entries.find((entry) => entry.descriptor.name === "account_checkout")!;
    const billing = entries.find((entry) => entry.descriptor.name === "account_billing")!;

    const remoteCheckout = await checkout.run({ plan: "7", browser: true }, { home, signal: new AbortController().signal, progress: () => {}, lan: true });
    const remoteBilling = await billing.run({ browser: true }, { home, signal: new AbortController().signal, progress: () => {}, lan: true });
    expect(openedUrls).toEqual([]);
    expect(remoteCheckout.data).toMatchObject({ opened: false });
    expect(remoteBilling.data).toMatchObject({ opened: false });
  });
});

describe("Tibum Engine: the free router behind the gateway", () => {
  test("picks each provider's newest preferred model, and only OpenRouter's free ones", () => {
    const [openrouter, nvidia, google] = FREE_PROVIDERS;
    // NVIDIA lists embedding and safety models named nemotron too: never a chat route.
    expect(pickModel(nvidia!, ["nvidia/nemotron-3.5-embed-8b", "nvidia/nemotron-3.5-content-safety", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"], "quality")).toBe("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning");
    expect(pickModel(nvidia!, ["nvidia/nemotron-3.5-lightning-30b-a3b", "nvidia/nemotron-3.5-super-vl-120b-a12b"], "quality")).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b");
    // tibum-free-deep: Ultra where there is one, else the provider's best; groq has no deep list and uses quality's.
    expect(pickModel(nvidia!, ["nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-super-vl-120b-a12b"], "deep")).toBe("nvidia/nemotron-3-ultra-550b-a55b");
    expect(pickModel(FREE_PROVIDERS[3]!, ["openai/gpt-oss-120b", "openai/gpt-oss-20b"], "deep")).toBe("openai/gpt-oss-120b");
    expect(pickModel(google!, ["models/gemini-3.6-flash", "models/gemini-3.8-flash", "models/gemini-3.8-flash-lite", "models/gemini-3.8-pro"], "quality")).toBe("gemini-3.8-flash");
    expect(pickModel(google!, ["models/gemini-3.6-flash-lite", "models/gemini-3.8-flash"], "fast")).toBe("gemini-3.6-flash-lite");
    expect(pickModel(openrouter!, ["nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3-ultra-550b-a55b:free", "google/gemma-4-31b-it:free"], "quality")).toBe("nvidia/nemotron-3-ultra-550b-a55b:free");
    expect(pickModel(openrouter!, ["nvidia/nemotron-3-ultra-550b-a55b"], "quality")).toBeUndefined();
    // Nemotron Super VL first, then a numbered GLM (not the moving ~latest alias); a picture needs a model that sees.
    const listed = ["~z-ai/glm-latest:free", "z-ai/glm-5.3:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-31b-it:free"];
    expect(pickModel(openrouter!, listed, "quality")).toBe("nvidia/nemotron-3.5-super-vl:free");
    expect(pickModel(openrouter!, listed.filter((model) => !model.includes("super-vl")), "quality")).toBe("z-ai/glm-5.3:free");
    expect(pickModel(openrouter!, listed.filter((model) => !model.includes("super-vl")), "vision")).toBe("google/gemma-4-31b-it:free");
    // Gemini refuses fields OpenAI takes, and a picture in a tool's answer: the pictures of a run of answers follow it
    // in one of the person's.
    const picture = { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } };
    // A call made by another provider's model has no thought signature: it gets Gemini's placeholder; one that has
    // its own keeps it.
    const own = { id: "b", extra_content: { google: { thought_signature: "real" } } };
    const call = { role: "assistant", content: null, tool_calls: [{ id: "a" }, own] };
    const signedCall = { ...call, tool_calls: [{ id: "a", extra_content: { google: { thought_signature: "skip_thought_signature_validator" } } }, own] };
    expect(google!.adapt!({ model: "tibum-free", stream: true, store: false, prompt_cache_key: "s", metadata: {}, messages: [{ role: "user", content: "look" }, call, { role: "tool", tool_call_id: "a", content: [{ type: "text", text: "Read a.png" }, picture] }, { role: "tool", tool_call_id: "b", content: "no picture" }, { role: "assistant", content: "seen" }] })).toEqual({ model: "tibum-free", stream: true, messages: [
      { role: "user", content: "look" },
      signedCall,
      { role: "tool", tool_call_id: "a", content: [{ type: "text", text: "Read a.png" }, { type: "text", text: "(Its picture follows in the next message.)" }] },
      { role: "tool", tool_call_id: "b", content: "no picture" },
      { role: "user", content: [{ type: "text", text: "The pictures the tools above returned:" }, picture] },
      { role: "assistant", content: "seen" },
    ] });
    expect(geminiBody({ model: "m" })).toEqual({ model: "m" });
  });

  test("signed out, tibum-free answers from the person's own free keys, moving past a rate-limited provider and resting it", async () => {
    const calls: string[] = [];
    const sent: unknown[] = [];
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.startsWith("https://generativelanguage.googleapis.com/v1beta/openai/models")) return Response.json({ data: [{ id: "models/gemini-3.6-flash" }, { id: "models/gemini-3.8-flash" }] });
      if (url.startsWith("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions")) return new Response("slow down", { status: 429, headers: { "retry-after": "60" } });
      if (url.startsWith("https://api.groq.com/openai/v1/models")) return Response.json({ data: [{ id: "openai/gpt-oss-20b" }, { id: "openai/gpt-oss-120b" }, { id: "qwen/qwen3-32b" }] });
      if (url.startsWith("https://api.groq.com/openai/v1/chat/completions")) {
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer groq-key");
        const asked = String(init?.body);
        if (asked.includes("broken") && asked.includes("gpt-oss-120b")) return new Response("down", { status: 500 });
        if (asked.includes("malformed")) return new Response("bad request", { status: 400 });
        // Takes the request and says nothing, as NVIDIA's free endpoints sometimes do for minutes.
        if (asked.includes("hush") && asked.includes("gpt-oss-20b")) return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
        sent.push(JSON.parse(String(init?.body)));
        // What Groq says of its limits: no requests left until a second from now, or 40 tokens a minute.
        const limits: Record<string, string> = asked.includes("spent") ? { "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "1s" } : asked.includes("tight") ? { "x-ratelimit-limit-tokens": "40" } : {};
        return new Response("data: hi\n\ndata: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream", ...limits } });
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;
    engine = await startEngine({ home, modules: [], fetch: fake, routerMs: { streamed: 300, whole: 300, wait: 2000 } });
    expect(piProvider(home, FREE_PROVIDER)).toBeUndefined();
    const none = await ask("/chat/completions", { body: { model: "tibum-free", messages: [] } });
    expect(none.status).toBe(503);
    expect(((await none.json()) as { error: { message: string } }).error.message).toContain("Settings → Providers");

    providerKeys(home).set("google", "google-key");
    providerKeys(home).set("groq", "groq-key");
    expect(piProvider(home, FREE_PROVIDER)).toMatchObject({ name: "Tibum Engine", api: "openai-completions", models: [{ id: "tibum-free", input: ["text", "image"] }, { id: "tibum-free-fast", input: ["text", "image"] }, { id: "tibum-free-deep", input: ["text", "image"] }] });
    const first = await ask("/chat/completions", { body: { model: "tibum-free", stream: true, messages: [{ role: "user", content: "oi" }] } });
    expect(first.status).toBe(200);
    expect(first.headers.get("x-tibum-route")).toBe("groq/openai/gpt-oss-120b");
    expect(await first.text()).toBe("data: hi\n\ndata: [DONE]\n\n");
    expect(sent[0]).toMatchObject({ model: "openai/gpt-oss-120b", stream: true, messages: [{ role: "user", content: "oi" }] });

    // Google said to wait 60 s: the next request goes straight to Groq, with each list read once.
    const second = await ask("/chat/completions", { body: { model: "tibum-free-fast", messages: [] } });
    expect(second.headers.get("x-tibum-route")).toBe("groq/openai/gpt-oss-20b");
    expect(calls.filter((call) => call.includes("generativelanguage") && call.includes("chat/completions"))).toHaveLength(1);
    expect(calls.filter((call) => call.endsWith("/models"))).toHaveLength(2);

    // A screenshot in the conversation wants a model that sees pictures, and Groq's list has none: a model that reads
    // answers without it, told why, rather than none.
    const picture = await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: [{ type: "text", text: "and this?" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] }] } });
    expect(picture.headers.get("x-tibum-route")).toBe("groq/openai/gpt-oss-120b");
    expect(sent.at(-1)).toMatchObject({ messages: [{ role: "user", content: [{ type: "text", text: "and this?" }, { type: "text", text: expect.stringContaining("no free model that sees pictures is available right now") }] }] });

    // One model failing on its own rests alone: the provider's next model answers, and the provider stays.
    const broken = await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: "broken" }] } });
    expect(broken.headers.get("x-tibum-route")).toBe("groq/qwen/qwen3-32b");
    // A request a provider won't take rests nobody: the next request is answered there.
    expect((await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: "malformed" }] } })).status).toBe(503);
    expect((await ask("/chat/completions", { body: { model: "tibum-free-fast", messages: [] } })).headers.get("x-tibum-route")).toBe("groq/openai/gpt-oss-20b");
    // A model that takes the request and stays silent is let go, and rests: the next provider is asked, and later
    // requests go to the provider's other models.
    const hushed = await ask("/chat/completions", { body: { model: "tibum-free-fast", stream: true, messages: [{ role: "user", content: "hush" }] } });
    expect(hushed.status).toBe(503);
    expect(((await hushed.json()) as { error: { message: string } }).error.message).toContain("groq/openai/gpt-oss-20b: no answer in 0 s");
    expect((await ask("/chat/completions", { body: { model: "tibum-free-fast", messages: [] } })).headers.get("x-tibum-route")).toBe("groq/qwen/qwen3-32b");
    // Groq refuses the reasoning another model wrote in an earlier answer: it never gets it.
    await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: "oi" }, { role: "assistant", content: "Olá", reasoning_content: "thinking" }, { role: "user", content: "e aí" }] } });
    expect((sent.at(-1) as { messages: unknown[] }).messages[1]).toEqual({ role: "assistant", content: "Olá" });
    // A provider that says it has no requests left rests until they come back, before it answers 429; with every
    // provider resting, a request waits for the first one back (Groq, in a second; Google rests a minute) and is answered.
    await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: "spent" }] } });
    const before = Date.now();
    const waited = await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: "later" }] } });
    // (its gpt-oss-120b still rests from failing above, so its next model answers)
    expect(waited.headers.get("x-tibum-route")).toBe("groq/qwen/qwen3-32b");
    expect(Date.now() - before).toBeGreaterThanOrEqual(900);
    // A request bigger than all a provider takes in a minute isn't sent there: it would only be refused.
    await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: "tight" }] } });
    const big = await ask("/chat/completions", { body: { model: "tibum-free", messages: [{ role: "user", content: "x".repeat(400) }] } });
    expect(big.status).toBe(503);
    expect(((await big.json()) as { error: { message: string } }).error.message).toContain("is more than its 40 tokens a minute");
  });
});
