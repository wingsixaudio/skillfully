// A kit for testing a plugin against a real hub, from inside this repository or from outside it.
//
// A screen or a skill lives in the store, and so do its tests. The tests of what a screen works out need
// no hub. The ones that ask "what does a hub let the person in front of this screen do" need one, and this
// is what they are written with: a hub started in the test's own process with the simulated devices, a
// superuser who has claimed it, people with roles, and a phone that plays the part of the hub's page with
// the screen open in it.
//
//   import { claimedHub, Phone, SIM_CONSOLE, until } from "<the platform>/testkit/mod.ts";
//
//   const hub = await claimedHub([{ dir: SIM_CONSOLE, mode: "act" }, { dir: myScreen }]);
//   const role = hub.role("Musician", { "my-screen": ["adjust"] });
//   const phone = await Phone.connect(hub, await hub.member("Sam", { roles: [role], slots: { ears: 1 } }), "my-screen");
//
// This file and mod.ts are the whole of what a tool outside this repository may import. What is exported
// here changes only with a note in docs/decisions.md.

import nodeAssert from "node:assert/strict";
import type { CapabilityDef } from "../contract/types.ts";
import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { type Hub, type HubOptions, type PluginConfig, startHub } from "../core/hub.ts";
import type { PluginHost } from "../core/host.ts";
import type { LogEntry } from "../core/log.ts";
import { readTar } from "../core/packages.ts";
import { here } from "../core/paths.ts";

export { ajv } from "../contract/mod.ts";
export { type PretendModel, pretendModel, type Reply, results, says, type Sent, uses } from "./model.ts";
export type { Hub, HubOptions, PluginConfig } from "../core/hub.ts";

const ROOT = here("..", import.meta.url).replace(/\/$/, "");
/** The simulated devices that come with the platform: a soundboard, a switch, and a plan of who is on. */
export const SIM_CONSOLE = `${ROOT}/plugins/sim-console`;
export const SIM_SWITCH = `${ROOT}/plugins/sim-switch`;
export const SIM_PLAN = `${ROOT}/plugins/sim-plan`;
/** The PIN the superuser of a test hub signs in with, and the one everyone else does. */
export const OWNER_PIN = "482915";
export const PIN = "739264";

/**
 * What each kind of device is, as this platform defines it: the definitions a hub hands a screen that draws
 * values it was not written for. By name, such as `console`. No hub is started.
 */
export async function definitions(): Promise<Record<string, CapabilityDef>> {
  const all = await Capabilities.load(CAPABILITIES_DIR);
  return Object.fromEntries(all.list().map((def) => [def.capability, def]));
}

export function assert(condition: unknown, message?: string): asserts condition {
  nodeAssert.ok(condition, message);
}

export function assertEquals<T>(actual: T, expected: T, message?: string): void {
  // Passed only when there is one. An explicit undefined hides the real difference behind a type error.
  if (message === undefined) nodeAssert.deepStrictEqual(actual, expected);
  else nodeAssert.deepStrictEqual(actual, expected, message);
}

export interface Member {
  id: string;
  /** The session token a remembered device would hold. */
  token: string;
}

/** A hub a test started, claimed by a superuser, with what a test does most often close to hand. */
export interface KitHub extends Hub {
  /** The superuser who claimed the hub. */
  owner: Member;
  /** Make a role: what it may do on each screen, by the ids of the screen's abilities. Returns its id. */
  role(name: string, grants: Record<string, string[]>, home?: string): string;
  /** Add a person and sign them in, with these roles and these slots (which bus is their ears, and so on). */
  member(name: string, opts?: { roles?: string[]; slots?: Record<string, string | number> }): Promise<Member>;
  /**
   * Give this hub an agent that thinks with a pretend model, and switch it on. `roles` are what the agent
   * itself may do: it never does for a person more than both it and that person may. Returns the agent's id.
   */
  agentWith(model: { address: string }, opts?: { name?: string; roles?: string[] }): string;
  /** Fetch one of the hub's pages or API paths as a signed-in person. The superuser unless told otherwise. */
  get(path: string, as?: Member | null, init?: RequestInit): Promise<Response>;
  post(
    path: string,
    body: unknown,
    as?: Member | null,
  ): Promise<{ status: number; body: Record<string, unknown> }>;
}

/**
 * Start a hub with these plugin folders and claim it. Each screen is then given every device here that it
 * could use, which is what a superuser does once after setting up. Pass `approve: false` to leave every
 * screen with nothing, as it is on a hub nobody has set up. Stop it with `hub.stop()` when the test is done.
 */
export async function claimedHub(
  plugins: PluginConfig[],
  opts: { dbPath?: string; approve?: boolean } & Partial<HubOptions> = {},
): Promise<KitHub> {
  const { dbPath = ":memory:", approve = true, ...more } = opts;
  const hub = await startHub({ dbPath, plugins, ...more });
  await [...hub.hosts.values()][0]?.whenReady();
  const claimed = await hub.accounts.claim(hub.accounts.claimCode, "Owner", OWNER_PIN, "test");
  if (!claimed.ok) throw new Error(claimed.message);
  const owner = { id: claimed.person.id, token: claimed.token };
  if (approve) {
    for (const { manifest } of hub.screens.values()) {
      const fits = [...hub.hosts.values()].filter((h) =>
        Object.keys(h.manifest.capabilities).some((cap) => cap in manifest.uses || "any" in manifest.uses)
      );
      hub.approvals.set(owner.id, manifest.id, fits.map((h) => h.id));
    }
  }
  const base = `http://127.0.0.1:${hub.port}`;
  const headers = (as: Member | null | undefined, more?: HeadersInit, json = false): Headers => {
    const h = new Headers(more);
    if (as) h.set("cookie", `sk_session=${as.token}`);
    if (json) h.set("content-type", "application/json");
    return h;
  };
  return Object.assign(hub, {
    owner,
    role(name: string, grants: Record<string, string[]>, home?: string): string {
      // Held to what the screens here offer, so a test that names an ability a screen does not have fails
      // where the mistake is.
      const saved = hub.accounts.saveRole(
        owner.id,
        { name, grants, ...(home ? { home } : {}) },
        (plugin, ability) => hub.screening.abilityExists(plugin, ability),
      );
      if (!saved.ok) throw new Error(saved.message);
      return saved.role.id;
    },
    agentWith(model: { address: string }, opts: { name?: string; roles?: string[] } = {}): string {
      const made = hub.agent.make(owner.id, opts.name ?? "Robin");
      if (!made.ok) throw new Error(made.message);
      const steps = [
        hub.accounts.setRoles(owner.id, made.person.id, opts.roles ?? []),
        // A key shaped like one. Nothing but the pretend model is ever sent it.
        hub.agent.setKey(owner.id, "sk-test-key-0123456789"),
        hub.agent.set(owner.id, { address: model.address }),
        hub.agent.turn(owner.id, true),
      ];
      for (const step of steps) if (!step.ok) throw new Error(step.message);
      return made.person.id;
    },
    async member(name: string, opts: { roles?: string[]; slots?: Record<string, string | number> } = {}) {
      const added = hub.accounts.addPerson(owner.id, name);
      if (!added.ok) throw new Error(added.message);
      const id = added.person.id;
      hub.accounts.setRoles(owner.id, id, opts.roles ?? []);
      hub.accounts.setSlots(owner.id, id, opts.slots ?? {});
      const invite = await hub.accounts.invite(owner.id, id);
      if (!invite.ok) throw new Error(invite.message);
      const joined = await hub.accounts.join(invite.code, PIN, "test", `test-${id}`);
      if (!joined.ok) throw new Error(joined.message);
      return { id, token: joined.token };
    },
    get: (path: string, as: Member | null = owner, init: RequestInit = {}) =>
      fetch(base + path, { redirect: "manual", ...init, headers: headers(as, init.headers) }),
    async post(path: string, body: unknown, as: Member | null = owner) {
      const res = await fetch(base + path, {
        method: "POST",
        headers: headers(as, undefined, true),
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
  });
}

/** The first driver the test loaded. In most tests that is the simulated board. */
export const board = (hub: Hub): PluginHost => [...hub.hosts.values()][0];

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until(what: string, pred: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting until ${what}`);
    await sleep(15);
  }
}

/** Every entry of one type in the hub's log, oldest first. */
export const ofType = (hub: Hub, type: string): LogEntry[] => hub.log.read({ type, limit: 5000 });

// deno-lint-ignore no-explicit-any
type Msg = any;

/** Plays the part of the hub's shell page on a signed-in person's phone, connected on behalf of one screen. */
export class Phone {
  messages: Msg[] = [];
  /** Values by driver id. */
  values: Record<string, Record<string, unknown>> = {};
  plugins: Msg[] = [];
  hello: Msg = null;
  closed: number | null = null;
  #ws: WebSocket;
  #acks = new Map<number, (m: Msg) => void>();
  /**
   * How long this phone waits for the hub to answer something it asked, in milliseconds. A hub says nothing
   * at all to some requests a person is not allowed, so a test of one sets this low and looks for
   * `unanswered` in what comes back. Nothing asked is ever left waiting for good.
   */
  patience = 10000;
  #ref = 0;

  private constructor(ws: WebSocket, readonly id: string) {
    this.#ws = ws;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      this.messages.push(m);
      if (m.type === "hello") this.hello = m;
      if (m.type === "hello" || m.type === "plugins") this.plugins = m.plugins;
      // A full state is the whole of what this phone is told about that device, and takes the place of what it had.
      if (m.type === "state") {
        if (m.full) this.values[m.plugin] = { ...m.values };
        else Object.assign(this.values[m.plugin] ??= {}, m.values);
      }
      if (["ack", "ack-many", "log", "docs", "doc-ack", "pictures", "meter-history"].includes(m.type)) {
        this.#acks.get(m.ref)?.(m);
      }
    };
    ws.onclose = (e) => {
      this.closed = e.code;
      this.#giveUp();
    };
  }

  /** What this phone has been told about the simulated board. */
  get state(): Record<string, unknown> {
    return this.values["sim-console"] ?? {};
  }

  /** Connect as a person. Give a name to have a musician made for the occasion. */
  /**
   * A screen that asks for the values it shows is played here as one that shows everything its person may
   * see, so a test reads what that is. Pass `shows: false` to say nothing, and ask with `watch` yourself.
   */
  static async connect(
    hub: KitHub,
    who: Member | string,
    screen = "one-fader",
    opts: { shows?: boolean } = {},
  ): Promise<Phone> {
    const member = typeof who === "string" ? await hub.member(who) : who;
    const asks = hub.screens.get(screen)?.manifest.values === "asked" && opts.shows !== false;
    return await new Promise((resolve, reject) => {
      // deno-lint-ignore no-explicit-any
      const ws = new (WebSocket as any)(`ws://127.0.0.1:${hub.port}/ws?screen=${screen}`, {
        headers: { cookie: `sk_session=${member.token}` },
      }) as WebSocket;
      const phone = new Phone(ws, member.id);
      if (asks) {
        ws.addEventListener("message", (e) => {
          const m = JSON.parse(e.data);
          if (m.type === "hello") {
            phone.watch(Object.fromEntries(m.plugins.map((p: { id: string }) => [p.id, ["**"]])));
          }
        });
      }
      ws.onopen = () => resolve(phone);
      ws.onerror = () => reject(new Error("the phone could not connect"));
    });
  }

  #ask(m: Msg): Promise<Msg> {
    const ref = ++this.#ref;
    return new Promise((resolve) => {
      // What the hub never answers comes back as that, said plainly, and not as a test that never ends.
      const silence = () => {
        this.#acks.delete(ref);
        resolve({ type: m.type, ref, ok: false, unanswered: true });
      };
      const timer = setTimeout(silence, this.patience);
      this.#waiting.set(ref, { timer, silence });
      this.#acks.set(ref, (answer) => {
        clearTimeout(timer);
        this.#waiting.delete(ref);
        this.#acks.delete(ref);
        resolve(answer);
      });
      this.#ws.send(JSON.stringify({ ...m, ref }));
    });
  }
  #waiting = new Map<number, { timer: ReturnType<typeof setTimeout>; silence: () => void }>();
  /** The connection is gone: nothing still asked will be answered now. */
  #giveUp(): void {
    for (const [ref, w] of [...this.#waiting]) {
      clearTimeout(w.timer);
      this.#waiting.delete(ref);
      w.silence();
    }
  }

  /** Ask how loud a device's meters were: each as one summary, or one of them in steps. */
  history(asked: Record<string, unknown> = {}, plugin = "sim-console"): Promise<Msg> {
    return this.#ask({ type: "meter-history", plugin, ...asked });
  }

  /** Ask for the pictures a device's driver ships, by the paths its notes give. */
  pictures(images: unknown, plugin = "sim-console"): Promise<Msg> {
    return this.#ask({ type: "pictures", plugin, images });
  }

  set(key: string, value: unknown, plugin = "sim-console"): Promise<Msg> {
    return this.#ask({ type: "set", plugin, key, value });
  }

  /** Set many values as one act, or with `first` ask what doing so would change. */
  setMany(values: Record<string, unknown>, first = false, plugin = "sim-console"): Promise<Msg> {
    return this.#ask({ type: "set-many", plugin, values, ...(first ? { try: true } : {}) });
  }

  /** Say which values this screen is showing. Nothing answers but the values themselves. */
  watch(keys: unknown): void {
    this.#ws.send(JSON.stringify({ type: "watch", keys }));
  }

  log(limit = 50): Promise<Msg> {
    return this.#ask({ type: "log", limit });
  }

  /** The documents the hub keeps for this screen, as this person is given them. */
  /** Ask for this screen's documents: all of them, their names alone, or the ones named. */
  docs(only: { names?: unknown; ids?: unknown } = {}): Promise<Msg> {
    return this.#ask({ type: "docs", ...only });
  }

  putDoc(id: unknown, doc: unknown): Promise<Msg> {
    return this.#ask({ type: "doc-put", id, doc });
  }

  removeDoc(id: unknown): Promise<Msg> {
    return this.#ask({ type: "doc-remove", id });
  }

  /** Say something to the hub's agent: open the conversation, run a question, stop, or start over. */
  agent(what: "open" | "run" | "stop" | "new", input?: unknown): void {
    this.#ws.send(JSON.stringify({ type: "agent", do: what, ...(input === undefined ? {} : { input }) }));
  }
  /** Ask the agent a question the way a screen does. */
  ask(content: string, more: Record<string, unknown> = {}): void {
    this.agent("run", { messages: [{ id: crypto.randomUUID(), role: "user", content }], ...more });
  }
  /** Every AG-UI event this phone has been told, in order. */
  get heard(): Msg[] {
    return this.messages.filter((m) => m.type === "agent").map((m) => m.event);
  }
  /** The runs that have ended, each as its last event: finished, or failed with a reason. */
  get ended(): Msg[] {
    return this.heard.filter((e) => e.type === "RUN_FINISHED" || e.type === "RUN_ERROR");
  }
  /** What the agent is waiting on this person's yes or no for, from the run that ended last. */
  get asked(): Msg[] {
    return this.ended.at(-1)?.outcome?.interrupts ?? [];
  }
  /** Say yes or no to everything the agent is waiting on, the way the page's buttons do. */
  answer(approved: boolean): void {
    this.agent("run", {
      resume: this.asked.map((i) => ({ interruptId: i.id, status: "resolved", payload: { approved } })),
    });
  }
  /** Everything the agent has said in words, run together. */
  get said(): string {
    return this.heard.filter((e) => e.type === "TEXT_MESSAGE_CONTENT").map((e) => e.delta ?? "").join("");
  }

  close(): Promise<void> {
    if (this.closed !== null) return Promise.resolve();
    return new Promise((resolve) => {
      this.#ws.onclose = (e) => {
        this.closed = e.code;
        this.#giveUp();
        resolve();
      };
      this.#ws.close();
    });
  }
}

/** A .tar archive of these files. type "2" makes each a link instead of a file. */
export function tar(files: Record<string, string>, type = "0"): Uint8Array {
  const enc = new TextEncoder();
  const blocks: Uint8Array[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = enc.encode(text);
    const head = new Uint8Array(512);
    head.set(enc.encode(name).subarray(0, 100), 0);
    head.set(enc.encode("0000644\0"), 100);
    head.set(enc.encode(body.length.toString(8).padStart(11, "0") + "\0"), 124);
    head[156] = type.charCodeAt(0);
    head.set(enc.encode("ustar\0"), 257);
    const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
    padded.set(body);
    blocks.push(head, padded);
  }
  blocks.push(new Uint8Array(1024));
  const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of blocks) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

export async function gzipped(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A package like this one, with its files changed: a newer version of a module, or a broken one. */
export async function repacked(
  packed: Uint8Array,
  change: (files: Record<string, string>) => void,
): Promise<Uint8Array> {
  const stream = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  const files: Record<string, string> = {};
  for (const f of readTar(new Uint8Array(await new Response(stream).arrayBuffer()))) {
    files[f.path] = new TextDecoder().decode(f.data);
  }
  change(files);
  return await gzipped(tar(files));
}
