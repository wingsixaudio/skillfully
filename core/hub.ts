// The hub. Drivers on one side, screens on the other, people and the log in the middle.
//
// The hub's own code knows about plugins, capabilities, values, commands,
// people, roles and the log. It does not know what any device is or what any
// screen is for: those arrive as capability definitions, drivers and screens.
//
// This file puts the parts together and answers the door:
//   devices.ts   the drivers a hub runs, each started from the hub's one record of it
//   screens.ts   the screens, who may use each, and the phones connected through them
//   admin.ts     a superuser's tools
//   accounts.ts  people, roles and signing in

import * as fs from "node:fs/promises";
import { backup, DatabaseSync } from "node:sqlite";
import type { SkillManifest } from "../contract/mod.ts";
import { Accounts } from "./accounts.ts";
import { adminApi } from "./admin.ts";
import { Config } from "./config.ts";
import { Documents } from "./documents.ts";
import { Approvals } from "./approvals.ts";
import { Links } from "./links.ts";
import { Capabilities, CAPABILITIES_DIR } from "./capabilities.ts";
import { Devices, type DriverChoices } from "./devices.ts";
import type { PluginHost } from "./host.ts";
import { HUB_DEVICE, HubDevice } from "./hub_device.ts";
import { Automations, type AutomationTuning } from "./automations/engine.ts";
import { RuleStore } from "./automations/store.ts";
import { cookieOf, go, json, outcome, readJson, refuse, setCookie, TYPES } from "./http.ts";
import { Kept } from "./kept.ts";
import { Log } from "./log.ts";
import { adminPage, authPage, fontFile, notePage, pageFile, pagePolicy, shellPage } from "./pages.ts";
import { realPath } from "./paths.ts";
import { inspectPlugin } from "./plugins.ts";
import { Starter } from "./starter.ts";
import { PluginGateway } from "./process.ts";
import { serve } from "./serve.ts";
import { Registry } from "./registry.ts";
import { type Screen, Screens } from "./screens.ts";
import { ScreensAdded } from "./screens_added.ts";
import { Skills } from "./skills.ts";
import { bringToShape } from "./shape.ts";
import { Agent } from "./agent.ts";
import { Engine, type EngineTuning } from "./engine.ts";
import { MeterHistory, type MeterHistoryTuning } from "./meter_history.ts";
import { Talks } from "./talk.ts";
import { Themes, THEMES_DIR } from "./themes.ts";
import { Updates, type UpdatesOptions } from "./update.ts";
import { Store } from "./store.ts";

/** One plugin folder to start the hub with. What is chosen here for a driver is used the first time the hub sees it. */
export interface PluginConfig extends DriverChoices {
  dir: string;
}

export interface HubOptions {
  /** SQLite file for the log, the people list and what the hub holds for each driver. */
  dbPath: string;
  plugins: PluginConfig[];
  hostname?: string;
  port?: number;
  capabilitiesDir?: string;
  /** Where the themes that ship with the hub are. The hub's own folder of them unless a test says. */
  themesDir?: string;
  /** Where this hub keeps the devices a superuser adds. Without it, none can be added while it runs. */
  dataDir?: string;
  /**
   * What this hub comes with: the list (starter.json) and the folder its packages are in. Any it has never
   * had are put in place as it starts. Without it, a hub comes with nothing but what `plugins` names.
   */
  starter?: { file: string; dir: string };
  /** Where the plugin store's list is published. Without it, this hub does not use a store. */
  storeUrl?: string;
  /**
   * The public keys the store signs its list with. With them, only a signed list is read. Without them
   * the list is nobody's word: things can be added from it, and it answers nothing in advance.
   */
  storeKeys?: string[];
  /** How often the store's list is read again, in seconds. Five minutes unless told otherwise. */
  storeEverySeconds?: number;
  /** How this hub is kept up to date: where its versions live and which one is running. */
  updates?: Omit<UpdatesOptions, "backup" | "log">;
  /** Timings of the agent's engine a test may shorten. */
  engine?: EngineTuning;
  /** Timings of the rules a test may shorten. */
  automations?: AutomationTuning;
  /** How what meters read is summarized and for how long it is kept, for a test to shorten. */
  meters?: MeterHistoryTuning;
  /** Start with every rule left alone: none fires and none can be run. */
  noAutomations?: boolean;
}

export interface Hub {
  port: number;
  log: Log;
  accounts: Accounts;
  /** The agent: who it is to the hub, and whether it is switched on. */
  agent: Agent;
  /** How the agent answers what it is asked. */
  engine: Engine;
  /** The documents the hub keeps for screens. */
  documents: Documents;
  /** Keeping the hub's own code up to date. */
  updates: Updates;
  /** Everything about screens and the people at them. */
  screening: Screens;
  /** Which accounts are which of the people a device knows. */
  links: Links;
  /** The colors the hub can be shown in, and which is chosen. */
  themes: Themes;
  /** Which connections each screen may use. */
  approvals: Approvals;
  capabilities: Capabilities;
  config: Config;
  /** The drivers, and what the hub holds for each. */
  devices: Devices;
  /** The plugin store, as this hub reads it. */
  store: Store;
  /** The hub's own device: tags, and how each driver is doing. */
  hubDevice: HubDevice;
  /** The rules the hub runs by itself, and where they are kept. */
  automations: Automations;
  rules: RuleStore;
  /** What each meter read, as short summaries. */
  meterHistory: MeterHistory;
  /** Drivers, by id. */
  hosts: Map<string, PluginHost>;
  screens: Map<string, Screen>;
  skills: Map<string, { manifest: SkillManifest; dir: string }>;
  /** The same skills, with how one is added, replaced and taken away. */
  skillsKept: Skills;
  /** How a screen is added to this hub, replaced and taken away. */
  screensAdded: ScreensAdded;
  /** What this hub comes with, and what of it was put in place. */
  starter: Starter;
  stop(): Promise<void>;
}

export async function startHub(opts: HubOptions): Promise<Hub> {
  const db = new DatabaseSync(opts.dbPath);
  // Before any part reads a row: older data is brought up to date, and newer data is refused.
  let shaped;
  try {
    shaped = bringToShape(db);
  } catch (err) {
    db.close();
    throw err;
  }
  const log = new Log(db);
  const accounts = new Accounts(db, log);
  const approvals = new Approvals(db, log);
  const capabilities = await Capabilities.load(opts.capabilitiesDir ?? CAPABILITIES_DIR);
  const gateway = await PluginGateway.open();
  // The skills: the ones in the plugin folders the hub is started with, and where a superuser adds more.
  const skillsKept = new Skills({ db, capabilities, log, dataDir: opts.dataDir?.replace(/[\\/]$/, "") });
  const skills = skillsKept.all;

  if (shaped.from !== shaped.to) {
    log.append({ type: "skillfully.hub.data", source: "core", data: { from: shaped.from, to: shaped.to } });
  }
  log.append({
    type: "skillfully.hub.started",
    source: "core",
    data: {
      shape: shaped.to,
      plugins: opts.plugins.map((p) => p.dir),
      capabilities: capabilities.list().map((c) => c.capability),
    },
  });

  const dataDir = opts.dataDir?.replace(/[\\/]$/, "");
  const addedDir = dataDir ? `${dataDir}/plugins` : undefined;
  if (addedDir) await fs.mkdir(addedDir, { recursive: true });
  // Scratch files the runtime writes for the hub to read. Nothing in here is kept. A hub with nowhere to
  // write still refuses what a driver was not allowed. It just cannot hear what was refused, to ask about it.
  const runDir = dataDir
    ? `${dataDir}/run`
    : await Deno.makeTempDir({ prefix: "skillfully-run-" }).catch(() => undefined);
  if (runDir) await fs.mkdir(runDir, { recursive: true });

  const registry = new Registry(db);
  const devices: Devices = new Devices({
    log,
    gateway,
    capabilities,
    registry,
    runDir,
    dataDir,
    addedRoot: addedDir ? `${await realPath(addedDir)}/` : undefined,
  });
  // What is decided about each device is also kept as text, for people and agents to read and propose from.
  const kept = new Kept(db);
  // The agent: an account of its own, and the key it reaches a model with.
  const agent = new Agent(db, kept, accounts, log);
  const config = new Config(dataDir, {
    ids: () => [...devices.hosts.keys()],
    record: (id) => registry.get(id),
    known: (id) => devices.known(id),
    failed: (id, message) =>
      log.append({ type: "skillfully.config.unwritten", source: "core", subject: id, data: { message } }),
    make: {
      control: (id, on, who) => {
        devices.setMode(id, on ? "act" : "listen", who);
        screens.tellPlugins();
      },
      power: async (id, on, who) => {
        await devices.setPower(id, on, who);
        screens.tellPlugins();
      },
      settings: (id, settings, changed, who) => devices.setSettings(id, settings, changed, who),
      reach: (id, now, said, who) => devices.answer(id, now, said, who),
    },
    kept: { get: () => kept.get("config.trust"), set: (value) => kept.set("config.trust", value) },
    note: (type, who, data) => log.append({ type, source: "core", ...who, data }),
  });
  registry.onChange((id, before, after) => config.recordChanged(id, before, after));
  const documents = new Documents(dataDir);
  const screens: Screens = new Screens({
    accounts,
    approvals,
    capabilities,
    devices,
    documents,
    log,
  });
  const hosts = devices.hosts;
  // Only drivers say who they know. The hub's own device holds no people.
  const links = new Links(db, log, { accounts, capabilities, sources: () => [...hosts.values()] });
  const themes = await Themes.load(opts.themesDir ?? THEMES_DIR, kept, log);
  // The hub's own device: tags, and how each driver is doing. A connection like any other, under its own id.
  const hubDevice = new HubDevice({ db, log, capabilities, dataDir });
  devices.attach(hubDevice);
  devices.onHealth((source) => {
    if (source !== hubDevice) hubDevice.watch(source);
  });
  devices.onReplaced((id) => {
    const host = hosts.get(id);
    if (host) hubDevice.watch(host);
    else if (id !== HUB_DEVICE) hubDevice.forget(id);
  });
  const taken = (id: string) => id === HUB_DEVICE || hosts.has(id) || screens.all.has(id) || skills.has(id);
  // The screens a superuser added, and where another is kept.
  const screensAdded = new ScreensAdded({ db, capabilities, log, screens, approvals, accounts, dataDir });

  // A plugin that cannot be loaded is logged and left out. It never stops the hub.
  for (const cfg of opts.plugins) {
    try {
      const { manifest, dir } = await inspectPlugin(cfg.dir, capabilities);
      if (taken(manifest.id)) throw new Error(`a plugin called ${manifest.id} is already loaded`);
      if (manifest.kind === "screen") screens.all.set(manifest.id, { manifest, dir });
      else if (manifest.kind === "skill") skills.set(manifest.id, { manifest, dir });
      else devices.adopt(manifest, dir, cfg);
    } catch (err) {
      log.append({
        type: "skillfully.plugin.refused",
        source: "core",
        subject: cfg.dir,
        data: { message: String((err as Error).message).slice(0, 800) },
      });
    }
  }
  // What the hub comes with, for any of it this hub has never had. After what is already here was loaded,
  // so nothing of the same name is put in twice.
  const starter = new Starter({
    db,
    log,
    screens,
    screensAdded,
    skills: skillsKept,
    taken,
    from: opts.starter,
  });
  await starter.seed();
  for (const host of hosts.values()) hubDevice.watch(host);
  await devices.startAll();
  await config.start();
  // The rules. They start once every driver has been started, and nothing fires because the hub did.
  const rules = new RuleStore(db, log, dataDir);
  const automations = new Automations(
    { devices, hubDevice, capabilities, log, store: rules, kept },
    opts.automations,
  );
  automations.start(opts.noAutomations === true);
  if (opts.noAutomations) log.append({ type: "skillfully.automation.left", source: "core", data: {} });

  // The newest signed list this hub has read from this store is remembered, so an older one is refused.
  const newest = `store.newest ${opts.storeUrl ?? ""}`;
  const store = new Store(opts.storeUrl, opts.storeKeys, {
    get: () => kept.get(newest),
    set: (made) => kept.set(newest, made),
  }, opts.storeEverySeconds);
  // What meters read is summarized as it arrives. The readings themselves go no further than this.
  const meterHistory = new MeterHistory(db, capabilities, opts.meters);
  devices.onMeters((source, values) => meterHistory.hear(source, values));
  screens.metersKept = meterHistory;
  const engine = new Engine(
    {
      accounts,
      agent,
      automations,
      capabilities,
      log,
      meters: meterHistory,
      rules,
      screens,
      // Read each time a run starts, so a skill added or taken away is there or gone for the next question.
      skills: () => [...skills.values()],
    },
    opts.engine,
  );
  screens.talks = new Talks({ agent, engine });
  const updates = new Updates({
    running: null,
    restart: () => {},
    ...opts.updates,
    // The whole of what the hub knows, copied while it runs, as one file that opens on its own.
    backup: (to) => backup(db, to),
    log,
  });
  const admin = adminApi({
    accounts,
    links,
    agent,
    approvals,
    config,
    automations,
    devices,
    engine,
    hubDevice,
    rules,
    screens,
    screensAdded,
    starter,
    skills: skillsKept,
    store,
    taken,
    themes,
    updates,
    log,
    capabilities,
  });

  const publicRule = (superuser: boolean) => {
    const p = accounts.policy();
    const r = (superuser && p.superuser) || p;
    return { kind: r.kind, minLength: r.minLength, mixed: r.mixed };
  };

  const catalog = () => ({
    capabilities: capabilities.list(),
    plugins: [
      ...[...hosts.values()].map((h) => ({
        kind: "driver",
        ...screens.describe(h),
        description: h.manifest.description ?? "",
        version: h.manifest.version,
        license: h.manifest.license ?? null,
        permissions: h.manifest.permissions ?? {},
        limits: h.manifest.limits ?? {},
        restarts: h.restarts,
      })),
      ...[...screens.all.values(), ...skills.values()].map(({ manifest: m }) => ({
        kind: m.kind,
        id: m.id,
        name: m.name,
        description: m.description ?? "",
        version: m.version,
        license: m.license ?? null,
        uses: m.uses ?? {},
        ...(m.kind === "screen" ? { abilities: m.abilities, roles: m.roles ?? [] } : {}),
      })),
    ],
  });

  const server = await serve(
    { hostname: opts.hostname ?? "127.0.0.1", port: opts.port ?? 0 },
    async (req, sender) => {
      const url = new URL(req.url);
      const origin = `${url.protocol}//${url.host}`;
      const secure = url.protocol === "https:";
      const path = url.pathname;
      const token = cookieOf(req);
      const session = await accounts.session(token);
      const me = session?.person;
      const device = (req.headers.get("user-agent") ?? "unknown device").slice(0, 120);
      // A page with the bar may show a screen beside it, such as Ask, and carry its messages to the hub.
      const framesPolicy = pagePolicy(
        origin,
        `frame-src ${origin}; connect-src ${origin} ${origin.replace(/^http/, "ws")}`,
      );
      const html = async (body: Promise<string>, policy = pagePolicy(origin)) =>
        new Response(await body, {
          headers: {
            "content-type": TYPES[".html"],
            "content-security-policy": policy,
            "cache-control": "no-store",
          },
        });
      const from = sender.address;

      // --- A screen's connection, opened by the hub's shell page on the screen's behalf ---
      if (path === "/ws") {
        if (req.headers.get("upgrade") !== "websocket") {
          return new Response("expected a WebSocket", { status: 400 });
        }
        // Only the hub's own pages may connect from a browser. A sandboxed screen has no origin of its own and is refused here.
        const pageOrigin = req.headers.get("origin");
        if (pageOrigin !== null && pageOrigin !== origin) return new Response("refused", { status: 403 });
        if (!me) return new Response("sign in first", { status: 401 });
        const screen = screens.all.get(url.searchParams.get("screen") ?? "")?.manifest;
        if (!screen) return new Response("unknown screen", { status: 404 });
        return screens.connect(req, me, screen);
      }

      // --- A screen's own files. Code, not secrets: served to anyone, locked down by policy. ---
      // The sandbox header gives the page no origin, so it cannot read the hub's API, open its own
      // connection or touch the page around it. connect-src 'none' closes the network.
      // The one thing it may load that is not its own is the hub's colors, so a screen looks like the hub
      // around it and follows a change of them.
      const file = /^\/screens\/([a-z0-9][a-z0-9-]{1,62})\/([A-Za-z0-9_./-]+)$/.exec(path);
      if (req.method === "GET" && file) {
        const found = screens.all.get(file[1]);
        const ext = file[2].slice(file[2].lastIndexOf("."));
        if (found && TYPES[ext] && !file[2].includes("..")) {
          try {
            const real = await realPath(`${found.dir}/${file[2]}`);
            if (real.startsWith(found.dir + "/") && !real.endsWith("/plugin.json")) {
              const own = `${origin}/screens/${file[1]}/`;
              return new Response(new Uint8Array(await fs.readFile(real)), {
                headers: {
                  "content-type": TYPES[ext],
                  "content-security-policy":
                    `default-src 'none'; script-src 'unsafe-inline' ${own}; style-src 'unsafe-inline' ${own} ${origin}/_hub/tokens.css; img-src data: ${own}; font-src ${own} ${origin}/_hub/fonts/; connect-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`,
                  "x-content-type-options": "nosniff",
                },
              });
            }
          } catch { /* fall through to 404 */ }
        }
        return new Response("not found", { status: 404 });
      }

      // --- The hub's colors, with the chosen theme's over them. Asked for again each time, so a change of
      // theme shows on the next load of any page or screen. ---
      if (req.method === "GET" && path === "/_hub/tokens.css") {
        return new Response(await themes.sheet(), {
          headers: {
            "content-type": TYPES[".css"],
            "cache-control": "no-cache",
            "x-content-type-options": "nosniff",
          },
        });
      }

      // --- The hub's typeface, for its own pages and for any screen ---
      if (req.method === "GET" && path.startsWith("/_hub/fonts/")) {
        return (await fontFile(path.slice("/_hub/fonts/".length))) ?? refuse(404, "not found");
      }

      // --- The scripts and styles of the hub's own pages ---
      if (req.method === "GET" && path.startsWith("/_hub/")) {
        return (await pageFile(path.slice("/_hub/".length))) ?? new Response("not found", { status: 404 });
      }

      // --- Signing in and out ---
      if (path === "/auth/me" && req.method === "GET") {
        return json(
          {
            claimed: accounts.claimed(),
            rule: publicRule(false),
            superuserRule: publicRule(true),
            ...(me
              ? {
                person: {
                  id: me.id,
                  name: me.name,
                  superuser: accounts.isSuperuser(me),
                  mustChange: me.mustChange,
                },
                screens: screens.of(me).map((m) => ({
                  id: m.id,
                  name: m.name,
                  // One that opens beside other screens: the page a screen is shown in needs to know where it lives.
                  ...(m.opens === "beside" ? { beside: `/screens/${m.id}/${m.entry}` } : {}),
                })),
                home: screens.homeFor(me) ?? null,
              }
              : {}),
          },
          200,
          { "cache-control": "no-store" },
        );
      }
      if (req.method === "POST" && path.startsWith("/auth/")) {
        const b = await readJson(req, origin);
        if (b instanceof Response) return b;
        if (path === "/auth/claim") {
          const r = await accounts.claim(b.code, b.name, b.secret, device);
          return r.ok ? json({ ok: true }, 200, setCookie(r.token, secure)) : outcome(r);
        }
        if (path === "/auth/signin") {
          const r = await accounts.signIn(b.name, b.secret, device, from);
          return r.ok ? json({ ok: true }, 200, setCookie(r.token, secure)) : outcome(r);
        }
        if (path === "/auth/join") {
          const r = await accounts.join(b.code, b.secret, device, from);
          return r.ok ? json({ ok: true }, 200, setCookie(r.token, secure)) : outcome(r);
        }
        if (path === "/auth/signout") {
          if (session) accounts.lock(session.person.id, session.id);
          if (token) await accounts.signOut(token);
          if (me) screens.drop(me.id);
          return json({ ok: true }, 200, setCookie("", secure, true));
        }
        if (path === "/auth/secret") {
          if (!me) return refuse(401, "Session expired. Sign in again.");
          return outcome(await accounts.changeSecret(me.id, b.current, b.next));
        }
        return refuse(404, "Not found.");
      }

      // --- A superuser's tools ---
      if (path.startsWith("/admin/api/")) {
        if (!me) return refuse(401, "Session expired. Sign in again.");
        if (!accounts.isSuperuser(me)) return refuse(403, "Requires a superuser.");
        return await admin(req, path.slice("/admin/api/".length), me, origin, session!.id);
      }

      if (req.method !== "GET") return new Response("not found", { status: 404 });

      // --- Pages ---
      if (path === "/setup") return accounts.claimed() ? go("/signin") : html(authPage("setup"));
      if (path === "/signin") {
        return !accounts.claimed() ? go("/setup") : me ? go("/") : html(authPage("signin"));
      }
      if (path === "/join") return html(authPage("join"));
      if (!accounts.claimed()) return go("/setup");
      if (!me) return path.startsWith("/api/") ? refuse(401, "Sign in required.") : go("/signin");

      if (path === "/account") return html(authPage("account"), framesPolicy);
      if (me.mustChange && !path.startsWith("/api/")) return go("/account");
      // One page, with a place at each address under it: Home, Devices, Screens, People, Hub.
      if (path === "/admin" || path.startsWith("/admin/")) {
        return accounts.isSuperuser(me) ? html(adminPage(), framesPolicy) : go("/");
      }
      if (path === "/") {
        const to = screens.homeFor(me);
        // A superuser with no screen that has anything to show has setting up to do.
        if (!to && accounts.isSuperuser(me)) return go("/admin");
        return to ? go(`/s/${to}`) : html(
          notePage(
            "Nothing here yet",
            accounts.isSuperuser(me)
              ? 'No screen is installed. You can still manage <a href="/admin">people and devices</a>.'
              : "You are signed in, but nobody has given you a screen yet. Ask whoever runs this hub.",
          ),
        );
      }
      const shell = /^\/s\/([a-z0-9][a-z0-9-]{1,62})$/.exec(path);
      if (shell) {
        const screen = screens.all.get(shell[1])?.manifest;
        if (!screen || screens.accessFor(me, screen).empty) return go("/");
        // The frame may also hold the screen, and may open the one connection the screen speaks through.
        return html(
          shellPage(screen),
          framesPolicy,
        );
      }

      // --- Read-only views of the hub ---
      if (path === "/api/catalog") return json(catalog());
      if (path === "/api/log" || path === "/api/state") {
        if (!accounts.isSuperuser(me)) return refuse(403, "Requires a superuser.");
        if (path === "/api/state") {
          const host = hosts.get(url.searchParams.get("plugin") ?? "");
          return host ? json(Object.fromEntries(host.state)) : json({ error: "unknown plugin" }, 404);
        }
        return json(log.read({
          limit: Number(url.searchParams.get("limit") ?? 100),
          type: url.searchParams.get("type") ?? undefined,
          traceid: url.searchParams.get("traceid") ?? undefined,
          newest: true,
        }));
      }
      return new Response("not found", { status: 404 });
    },
  );

  return {
    port: server.port,
    log,
    accounts,
    agent,
    engine,
    documents,
    updates,
    screening: screens,
    links,
    themes,
    approvals,
    capabilities,
    config,
    devices,
    store,
    hubDevice,
    automations,
    rules,
    meterHistory,
    hosts,
    screens: screens.all,
    skills,
    skillsKept,
    screensAdded,
    starter,
    async stop() {
      automations.stop();
      meterHistory.stop();
      updates.stop();
      await engine.stop();
      screens.closeAll();
      await devices.stop();
      await config.settled();
      await hubDevice.settled();
      await server.close();
      await gateway.close();
      if (!dataDir && runDir) await fs.rm(runDir, { recursive: true }).catch(() => {});
      log.append({ type: "skillfully.hub.stopped", source: "core" });
      db.close();
    },
  };
}
