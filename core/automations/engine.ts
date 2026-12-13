// Running the rules.
//
// The engine listens to every change on every device and on the hub's own device. For each change it
// looks only at the rules that read the value that changed, works out which triggers went from false to
// true, and for each of those checks the rule's condition and starts its steps. It never polls, and a
// change that no rule reads costs one lookup.
//
// What keeps it safe:
//   - A rule runs only if a superuser approved its exact text, and it is on. The engine reads the database.
//   - A trigger fires only on false to true. Unknown to true never fires, so starting the hub, turning a
//     rule on, or a device coming back sets nothing off.
//   - Every write goes through the same door a person's does, under the rule's own name, and is in the log.
//   - A chain of rules setting each other off stops at 8 deep. A rule that runs too often is stopped.
//   - Pause all stops every rule. A group's pause stops that group.
//
// Nothing in a rule is run as code. The engine reads data and does the few things this file knows how to do.

import type { Sets, Value, Values } from "../../contract/mod.ts";
import type { Capabilities } from "../capabilities.ts";
import type { Devices } from "../devices.ts";
import { HUB_DEVICE, type HubDevice } from "../hub_device.ts";
import type { Kept } from "../kept.ts";
import { type Log, newId } from "../log.ts";
import type { Cause, SetContext, Source } from "../source.ts";
import {
  type CAct,
  compile,
  type Compiled,
  type CStep,
  type CTrigger,
  waitsIn,
  type World,
} from "./compile.ts";
import { Catalog } from "./catalog.ts";
import { Links, MAX_DEPTH } from "./links.ts";
import { Names } from "./naming.ts";
import { Saved } from "./saved.ts";
import { copiesOf } from "./ranges.ts";
import {
  asksTheTime,
  asNumber,
  type At,
  type CCond,
  evaluate,
  firstUnknown,
  type Read,
  reads,
  same,
  type Tri,
} from "./evaluate.ts";
import { GROUP, LIMITS, type Rule, savedNames, type Scale } from "./format.ts";
import type { KeptRule, RuleStore } from "./store.ts";
import {
  conditionWords,
  eachWords,
  parts,
  type RuleParts,
  sentence,
  shown,
  stepWords,
  triggerWords,
} from "./words.ts";

const RATE_WINDOW_MS = 10_000;
/** Why the hub is acting: its own name in the log, never a person's. */
const HUB = { actor: "hub", via: "automation" };

/** A number moved from one range onto another. What falls outside the first is held at its nearer end. */
export function scaleOf(n: number, scale: Scale): number {
  const t = Math.min(1, Math.max(0, (n - scale.in[0]) / (scale.in[1] - scale.in[0])));
  return scale.out[0] + t * (scale.out[1] - scale.out[0]);
}

/** Timings a test may shorten. */
/** How far apart the steps of a fade are sent, in milliseconds. The device's own pacing keeps the newest. */
const FADE_STEP_MS = 33;
/**
 * A meter not heard from for this long reads as unknown. A device sends its meters many times a second, so
 * one that has gone quiet this long has stopped saying, and a rule must not act on how loud something was.
 */
const METER_FRESH_MS = 2000;
/**
 * How long after a fade ends its last step may still be on its way to the device and back. For that long,
 * a fade that takes over the same value knows that step as the hub's own and not as someone else's hand.
 */
const FADE_ECHO_MS = 2000;
/** How far back the hub looks, when it starts, for schedules that came and went while it was off. */
const MISSED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface AutomationTuning {
  /** What time it is. A test says. */
  now?: () => Date;
  /** One of a rule's "seconds", in milliseconds. A test makes them short. */
  secondMs?: number;
}

/** One timer for everything that waits: a `for`, a wait between steps. */
class Clock {
  #items: { at: number; fn: () => void }[] = [];
  #timer?: ReturnType<typeof setTimeout>;
  #stopped = false;

  after(ms: number, fn: () => void): () => void {
    // Once stopped, nothing more is timed: a run that is being wound up must not set the clock going again.
    if (this.#stopped) return () => {};
    const item = { at: performance.now() + ms, fn };
    let i = this.#items.length;
    while (i > 0 && this.#items[i - 1].at > item.at) i--;
    this.#items.splice(i, 0, item);
    if (i === 0) this.#arm();
    return () => {
      const at = this.#items.indexOf(item);
      if (at < 0) return;
      this.#items.splice(at, 1);
      if (at === 0) this.#arm();
    };
  }
  #arm(): void {
    clearTimeout(this.#timer);
    const next = this.#items[0];
    if (!next) return;
    this.#timer = setTimeout(() => {
      const now = performance.now();
      while (this.#items.length && this.#items[0].at <= now) this.#items.shift()!.fn();
      this.#arm();
    }, Math.max(0, next.at - performance.now()));
  }
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#items = [];
  }
}

/** A rule made ready to run: its copies, and what is wrong with any of them. */
interface Settled {
  copies: { label: string; compiled: Compiled }[];
  problems: string[];
  missing: string[];
}
interface Run {
  /** The steps it is doing: the rule's own, or, in the while form, the ones for when its condition stops. */
  steps: CStep[];
  traceid: string;
  depth: number;
  cancelled?: string;
  /** Ends a wait early. */
  wake?: () => void;
  /** It is waiting for a condition, and is to look again whenever something that condition reads changes. */
  waiting?: boolean;
}
interface Firing {
  why: string;
  cause?: Cause;
  /** Left out, the rule's own steps. */
  steps?: CStep[];
}
/** A value on its way somewhere over time. */
interface Fade {
  live: Live;
  actor: string;
  traceid: string;
  /** Where it is going. */
  to: number;
  end(): void;
}
/** What meters last read, by device and then name, and when each was heard. */
type Heard = Map<string, Map<string, { level: number; at: number }>>;
/** What a trigger remembers between looks. */
interface Memory {
  was: Tri;
  /**
   * For "changes": what the value last was, when the hub could vouch for it. For "at": the minute it last
   * fired. For "time": the date and time it last fired for, or let go by.
   */
  last?: Value;
  /** For "time": the wait under way for its moment. Calling it calls the wait off. */
  pending?: () => void;
}
/** A rule about to run after its moment, waiting to see whether someone calls it off. */
interface Late {
  /** When it will run, by the clock. */
  runs: number;
  why: string;
  /** Call it off. */
  stop: () => void;
}
/** How far ahead of its moment a "time" trigger is given a timer. Before that, the minute's look is enough. */
const TIME_AHEAD_MS = 90_000;
/** How long a rule that is running late waits for someone to call it off, in the rule's seconds. */
const LATE_WAIT = 15;
/** Where the hub keeps which time each "time" trigger last fired for, by rule. */
const TIMED = "automations.timed.";
interface Live {
  /** What this copy is live under: the rule's ID, or with for_each the ID and which copy. */
  key: string;
  /** Which copy of a rule with for_each this is: "bus 3". */
  copy?: string;
  kept: KeptRule;
  c: Compiled;
  memory: Memory[];
  /** When each run of the last ten seconds began. */
  runs: number[];
  run?: Run;
  queue: Firing[];
  skipped: { minute: number; count: number };
  /** The while form: what its condition last was, when the hub could tell. */
  during?: boolean;
  /** The while form with `hold`: since when its condition has been false though it still counts as true. */
  quiet?: number;
  /** Calls off the look that is due when it has been false for long enough. */
  letGo?: () => void;
  /** Some part of it asks what time it is, so it is looked at again every minute. */
  clocked: boolean;
  /** A relative link: where each of its values is meant to be, which may be past what the device holds. */
  known?: Map<string, number>;
  /** A relative link: where each of its values was last seen to be. */
  seen?: Map<string, number>;
  /** The link form: what it last sent to each value and when, to know its own work coming back. */
  sent?: Map<string, { value: Value; at: number }>;
  /** The follow form: the minute it last said in the log that it followed. */
  told?: string;
  /** It missed its moment and is about to run late, unless someone calls it off. */
  late?: Late;
}

/** How a rule stands, for a page. */
export interface RuleView {
  id: string;
  name: string;
  group?: string;
  /** on, off, test, stopped, or waiting: on, and a device it names is not on this hub. */
  state: string;
  stopped?: string;
  sentence: string;
  /** The same words in parts, for a page that shows each trigger and step on a line of its own. */
  parts: RuleParts;
  /** Why it cannot run as it is: something it names is gone or changed. */
  problems: string[];
  missing: string[];
  reads: string[];
  writes: string[];
  /** The same as values, to check against what someone may see and change. */
  touches: { reads: At[]; writes: At[] };
  rate: number;
  lastRan?: string;
  active: boolean;
  /** When it is about to run late: the date and time it will. Someone may call it off before then. */
  late?: string;
  approvedBy: string;
  approvedAt: string;
  hash: string;
  rule: Rule;
}

/** A saved set, for the page that lists them. */
export interface SavedView {
  name: string;
  at?: string;
  /** The rule that last saved under this name: its name, or its id when the rule is gone. */
  by?: string;
  count: number;
  /** The first of what it holds, in words. */
  values: string[];
  usedBy: string[];
}
/** How many of a saved set's values are sent to the page. */
const SAVED_SHOWN = 12;

export class Automations {
  #live = new Map<string, Live>();
  /** Device, then value name, to the rules that have to look when it changes. */
  #watching = new Map<string, Map<string, Set<Live>>>();
  /** Since when each part that says `for` has been true. */
  #since = new WeakMap<object, number>();
  /**
   * What the meters that live rules read last read, by device and then name, and when. Only the newest of
   * each, only for a meter some live rule names, and never written down.
   */
  #heard: Heard = new Map();
  #clock = new Clock();
  #paused = false;
  #pausedGroups = new Set<string>();
  #views = new Map<string, RuleView>();
  /** Each rule as it was last settled, kept for as long as the rule and what it could name stay the same. */
  #settled = new Map<string, { hash: string; result: Settled }>();
  #ids = "";
  #out?: ReturnType<HubDevice["extend"]>;
  #second: number;
  #stopped = false;
  #leftAlone = false;
  /** Fades under way, by device and value. A newer fade of the same value takes the place of an older one. */
  #fades = new Map<string, Fade>();
  /** Fades that ended a moment ago, by device and value: whose they were, and until when their last step may come back. */
  #faded = new Map<string, { actor: string; traceid: string; until: number }[]>();
  #clockNow: () => Date;

  constructor(
    private deps: {
      devices: Devices;
      hubDevice: HubDevice;
      capabilities: Capabilities;
      log: Log;
      store: RuleStore;
      kept: Kept;
    },
    tuning: AutomationTuning = {},
  ) {
    this.#saved = new Saved(deps.kept);
    this.#names = new Names(deps);
    this.#catalog = new Catalog(deps, this.#names);
    // What a link needs of the engine: to read and set values, to know when to hold off, and to say what it did.
    this.#links = new Links<Live>({
      source: (id) => deps.devices.source(id),
      limits: (source, key) => deps.capabilities.resolve(source.capabilities, key) ?? undefined,
      read: (at) => this.#read(at),
      paused: (live) => this.#isPaused(live),
      holds: (live, cond) => this.#is(live, cond),
      halt: (live, why) => this.#halt(live, why),
      log: (type, live, run, data) => this.#log(type, live, run, data),
      ran: (live) => {
        const at = new Date().toISOString();
        deps.store.ran(live.kept.id, at);
        const view = this.#views.get(live.kept.id);
        if (view) view.lastRan = at;
      },
      name: (at) => this.#name(at),
    });
    this.#second = tuning.secondMs ?? 1000;
    this.#clockNow = tuning.now ?? (() => new Date());
  }

  /**
   * Begin: read what was approved, and listen. Nothing fires because of this. `leftAlone` is for a hub
   * started to get out of trouble: the rules are listed and none is live.
   */
  start(leftAlone = false): void {
    this.#leftAlone = leftAlone;
    const { devices, hubDevice, store, kept } = this.deps;
    try {
      const held = JSON.parse(kept.get("automations.paused") ?? "{}");
      this.#paused = held.all === true;
      for (const g of Array.isArray(held.groups) ? held.groups : []) {
        if (typeof g === "string" && GROUP.test(g)) this.#pausedGroups.add(g);
      }
    } catch { /* nothing kept that can be read: nothing is paused */ }
    this.#out = hubDevice.extend("automation", { set: (key, value, ctx) => this.#set(key, value, ctx) });
    this.refresh();
    store.onChange(() => this.refresh());
    // What a rule could name changed: a device came or went, or a tag did. Every rule is settled again.
    devices.onReplaced(() => this.refresh(true));
    hubDevice.onTags(() => this.refresh(true));
    devices.onChange((source, values, cause) => this.#changed(source, values, cause));
    devices.onMeters((source, values) => this.#hears(source, values));
    devices.onHealth((source) => this.#health(source));
    this.#missed();
    this.#timedAll();
    // Once a minute, on the minute: schedules, and anything that asks what time it is.
    const everyMinute = () => {
      if (this.#stopped) return;
      this.tick();
      this.#clock.after(60_000 - (Date.now() % 60_000) + 20, everyMinute);
    };
    this.#clock.after(60_000 - (Date.now() % 60_000) + 20, everyMinute);
  }

  stop(): void {
    this.#stopped = true;
    for (const live of this.#live.values()) this.#cancel(live, "Hub shut down");
    this.#clock.stop();
  }

  // --- What the hub knows that a rule can name ---

  #world(): World {
    const { devices, hubDevice, capabilities, store } = this.deps;
    const part = (at: At, kind: string) => at.device === HUB_DEVICE && at.key.startsWith(`${kind}/`);
    return {
      sources: () => devices.sources(),
      vocabulary: capabilities,
      choices: (at) => part(at, "tag/choice") ? hubDevice.tag(at.key.split("/")[2])?.options : undefined,
      exists: (at) => {
        if (at.device !== HUB_DEVICE) return undefined;
        const [kind, what, name] = at.key.split("/");
        if (kind === "tag") return hubDevice.tag(name)?.kind === what;
        if (kind === "device") return !!devices.hosts.get(name);
        if (kind === "automation" && ["run", "enabled", "active"].includes(what)) return !!store.get(name);
        return undefined;
      },
    };
  }

  #read: Read = (at) => {
    const source = this.deps.devices.source(at.device);
    if (at.meter) {
      const heard = source?.status === "running" ? this.#heard.get(at.device)?.get(at.key) : undefined;
      return heard && performance.now() - heard.at <= METER_FRESH_MS ? heard.level : undefined;
    }
    const held = source && source.status === "running" ? source.state.get(at.key) : undefined;
    // A rule reads plain values. A list is not one, so to a rule it is not there.
    return Array.isArray(held) ? undefined : held;
  };

  #names: Names;
  #catalog: Catalog;
  #links: Links<Live>;
  #saved: Saved;
  #name = (at: At): string => this.#names.name(at);
  #nameEach = (at: At): string => this.#names.nameEach(at);

  /** The values a rule could name, for the page where one is chosen. See catalog.ts. */
  values(q: Parameters<Catalog["values"]>[0]): ReturnType<Catalog["values"]> {
    return this.#catalog.values(q);
  }

  /** Why a rule cannot be approved as written: what it names that this hub does not have. */
  check = (id: string, rule: Rule): string[] => {
    const { problems, missing } = this.#settle(id, rule, this.#world());
    return [...problems, ...missing.map((d) => `there is no device called ${d} on this hub`)];
  };

  /**
   * A rule made ready to run: one copy of it, or with for_each one for each number. What is wrong with any
   * copy is wrong with the rule, and it runs only when every copy can.
   */
  #settle(id: string, rule: Rule, world: World): Settled {
    const each = copiesOf(rule).map((c) => ({ label: c.label, ...compile(id, rule, world, c.filling) }));
    const unique = (list: string[]) => [...new Set(list)];
    const problems = unique(each.flatMap((c) => c.problems));
    const ready = each.every((c) => c.compiled);
    return {
      copies: ready ? each.map((c) => ({ label: c.label, compiled: c.compiled! })) : [],
      // Many copies can be wrong in the same way. A few say it, with how many more there are.
      problems: problems.length > 6
        ? [...problems.slice(0, 5), `and ${problems.length - 5} more like these`]
        : problems,
      missing: unique(each.flatMap((c) => c.missing)),
    };
  }

  /** A rule in words and what it can touch: the whole of it, every copy counted. */
  #told(rule: Rule, settled: Settled): {
    sentence: string;
    parts: RuleParts;
    touches: { reads: At[]; writes: At[] };
  } & {
    reads: string[];
    writes: string[];
  } {
    const first = settled.copies[0]?.compiled;
    const name = rule.for_each ? this.#nameEach : this.#name;
    const every = (pick: (c: Compiled) => At[]) => {
      const seen = new Map<string, At>();
      for (const c of settled.copies) {
        for (const at of pick(c.compiled)) seen.set(`${at.device}\n${at.key}`, at);
      }
      return [...seen.values()];
    };
    const reads = every((c) => c.reads), writes = every((c) => c.writes);
    return {
      sentence: first ? eachWords(rule.for_each) + sentence(first, name) : "",
      parts: first ? parts(first, name, rule.for_each) : { when: [], steps: [], otherwise: [] },
      reads: [...new Set(reads.map(name))],
      writes: [...new Set(writes.map(name))],
      touches: { reads, writes },
    };
  }

  /** A rule as a sentence, and what it can touch, whether or not it is approved. */
  describe(
    id: string,
    rule: Rule,
  ): {
    sentence: string;
    reads: string[];
    writes: string[];
    touches: { reads: At[]; writes: At[] };
    problems: string[];
  } {
    const settled = this.#settle(id, rule, this.#world());
    return {
      ...this.#told(rule, settled),
      problems: [
        ...settled.problems,
        ...settled.missing.map((d) => `there is no device called ${d} on this hub`),
      ],
    };
  }

  // --- Which rules are live ---

  /**
   * Read what is approved and work out again what each rule reads. A rule that is as it was keeps what its
   * triggers remember, so approving one rule does not make another forget where it stood.
   */
  refresh(worldChanged = false): void {
    if (this.#stopped) return;
    const world = this.#world();
    const all = this.deps.store.kept();
    // A rule can name another rule, so a rule coming or going changes what the rest could name too.
    const ids = all.map((k) => k.id).join(" ");
    if (worldChanged || ids !== this.#ids) this.#settled.clear();
    this.#ids = ids;
    const before = this.#live, heard = this.#heard;
    this.#live = new Map();
    this.#watching = new Map();
    this.#heard = new Map();
    this.#views = new Map();
    const values: Sets = { "automation/paused": this.#paused };
    const groups = new Set<string>();
    for (const kept of all) {
      let settled = this.#settled.get(kept.id);
      if (!settled || settled.hash !== kept.hash) {
        this.#settled.set(
          kept.id,
          settled = { hash: kept.hash, result: this.#settle(kept.id, kept.rule, world) },
        );
      }
      const { copies, problems, missing } = settled.result;
      const compiled = copies[0]?.compiled;
      if (kept.rule.group) groups.add(kept.rule.group);
      // Each copy is live under a name of its own. A rule with no for_each is its one copy, under its ID.
      const keyOf = (label: string) => (label ? `${kept.id}#${label}` : kept.id);
      const were = [...before].filter(([, l]) => l.kept.id === kept.id).map(([, l]) => l);
      const runs = !this.#leftAlone && (kept.state === "on" || kept.state === "test") && compiled &&
        !missing.length;
      const told = this.#told(kept.rule, settled.result);
      this.#views.set(kept.id, {
        id: kept.id,
        name: kept.rule.name,
        ...(kept.rule.group ? { group: kept.rule.group } : {}),
        state: kept.state === "on" && compiled && missing.length ? "waiting" : kept.state,
        ...(kept.stopped ? { stopped: kept.stopped } : {}),
        ...told,
        problems,
        missing,
        rate: kept.rate,
        ...(kept.lastRan ? { lastRan: kept.lastRan } : {}),
        active: false,
        approvedBy: kept.approvedBy,
        approvedAt: kept.approvedAt,
        hash: kept.hash,
        rule: kept.rule,
      });
      values[`automation/enabled/${kept.id}`] = kept.state === "on";
      values[`automation/enabled/${kept.id}/title`] = kept.rule.name;
      values[`automation/active/${kept.id}`] = !!runs &&
        were.some((w) => !!w.run && w.kept.hash === kept.hash);
      if (!runs) {
        for (const was of were) this.#cancel(was, "Disabled");
        continue;
      }
      // A copy there is no longer, because the rule was changed to make fewer, stops.
      for (const was of were) {
        if (!copies.some((c) => keyOf(c.label) === was.key)) this.#cancel(was, "Rule changed");
      }
      for (const { label, compiled } of copies) {
        this.#enliven(kept, keyOf(label), label, compiled, before, heard);
      }
    }
    for (const was of before.values()) {
      if (!this.deps.store.get(was.kept.id)) this.#cancel(was, "Rule removed");
    }
    for (const g of new Set([...groups, ...this.#pausedGroups])) {
      values[`automation/paused/${g}`] = this.#pausedGroups.has(g);
    }
    const gone = [...this.deps.hubDevice.state.keys()].filter((k) =>
      k.startsWith("automation/") && !(k in values)
    );
    this.#out?.drop(gone);
    this.#out?.put(values);
  }

  /** Make one copy of a rule live, or let it carry on as it was. */
  #enliven(
    kept: KeptRule,
    key: string,
    label: string,
    compiled: Compiled,
    before: Map<string, Live>,
    heard: Heard,
  ): void {
    // The meters it reads are listened for from now on. What one was last heard to read is not forgotten.
    for (const at of compiled.reads) {
      if (!at.meter) continue;
      let keys = this.#heard.get(at.device);
      if (!keys) this.#heard.set(at.device, keys = new Map());
      if (!keys.has(at.key)) {
        keys.set(at.key, heard.get(at.device)?.get(at.key) ?? { level: 0, at: -Infinity });
      }
    }
    const was = before.get(key);
    // The same rule, naming the same things: it carries on as it was, timers and all.
    const same = was && was.kept.hash === kept.hash &&
      (was.c === compiled || JSON.stringify(was.c) === JSON.stringify(compiled));
    if (was && !same) this.#cancel(was, "Rule changed");
    const live: Live = same ? was : {
      kept,
      key,
      ...(label ? { copy: label } : {}),
      c: compiled,
      memory: [],
      runs: [],
      queue: [],
      skipped: { minute: 0, count: 0 },
      clocked: [
        ...compiled.triggers.flatMap((t) => (t.how === "holds" ? [t.cond] : [])),
        compiled.cond,
        compiled.during,
        compiled.cancel,
      ]
        .some((c) => c && asksTheTime(c)),
    };
    // A relative link has to know where its values are before one of them moves.
    if (compiled.relative) this.#links.known(live);
    live.kept = kept;
    if (!same) {
      // A rule that is new here starts by noting how things stand. Noting is not firing.
      live.memory = compiled.triggers.map((t) => this.#note(live, t));
      if (compiled.cond) this.#is(live, compiled.cond);
      if (compiled.during) live.during = this.#is(live, compiled.during) ?? undefined;
    }
    this.#live.set(key, live);
    for (const at of this.#watched(compiled)) {
      let keys = this.#watching.get(at.device);
      if (!keys) this.#watching.set(at.device, keys = new Map());
      let rules = keys.get(at.key);
      if (!rules) keys.set(at.key, rules = new Set());
      rules.add(live);
    }
  }

  /** The values a rule has to be told about: what its triggers read, and anything timed with `for`. */
  #watched(c: Compiled): At[] {
    const out: At[] = [];
    for (const t of c.triggers) {
      if (t.how === "holds") reads(t.cond, out);
      else if (t.how !== "at") out.push(t.at);
    }
    const timed = (n: CCond): boolean =>
      n.for !== undefined ||
      (n.how === "all" || n.how === "any" ? n.of.some(timed) : n.how === "not" && timed(n.of));
    if (c.cond && timed(c.cond)) reads(c.cond, out);
    if (c.during) reads(c.during, out);
    if (c.cancel) reads(c.cancel, out);
    for (const waited of waitsIn([...c.steps, ...c.otherwise])) reads(waited, out);
    if (c.follow) out.push(c.follow.from);
    if (c.link) out.push(...c.link);
    return out;
  }

  views(): RuleView[] {
    const running = new Set([...this.#live.values()].filter((l) => l.run).map((l) => l.kept.id));
    const late = new Map(
      [...this.#live.values()].flatMap((
        l,
      ) => (l.late ? [[l.kept.id, new Date(l.late.runs).toISOString()]] : [])),
    );
    return [...this.#views.values()].map((v) => ({
      ...v,
      active: running.has(v.id),
      ...(late.has(v.id) ? { late: late.get(v.id) } : {}),
    }));
  }

  /** Call off a rule that is about to run late. Says why not when there is nothing to call off. */
  cancelLate(id: string, who: { actor?: string; via: string }): string | null {
    const waiting = [...this.#live.values()].filter((l) => l.kept.id === id && l.late);
    if (!waiting.length) return "This automation is not waiting to run late.";
    for (const live of waiting) {
      const { why } = live.late!;
      live.late!.stop();
      live.late = undefined;
      this.#log("late_cancelled", live, undefined, { why, by: who.actor ?? null, via: who.via });
    }
    return null;
  }
  /**
   * What save steps have kept: each name, when it was last saved and by which rule, what it holds, and the
   * approved rules that save under it or restore from it.
   */
  savedSets(): SavedView[] {
    const users = new Map<string, string[]>();
    for (const v of this.#views.values()) {
      for (const name of savedNames(v.rule)) users.set(name, [...(users.get(name) ?? []), v.name]);
    }
    return this.#saved.all().map((set) => ({
      name: set.name,
      ...(set.at ? { at: set.at } : {}),
      ...(set.by ? { by: this.#views.get(set.by)?.name ?? set.by } : {}),
      count: set.values.length,
      values: set.values.slice(0, SAVED_SHOWN).map((v) => `${this.#name(v)}: ${shown(v.value)}`),
      usedBy: users.get(set.name) ?? [],
    }));
  }

  /** Remove a saved set no approved rule names. Says why not when it cannot. */
  forget(name: string, who: { actor?: string; via: string }): string | null {
    const set = this.savedSets().find((s) => s.name === name);
    if (!set) return "Saved values not found.";
    if (set.usedBy.length) return `Used by ${set.usedBy.join(", ")}.`;
    this.#saved.remove(name);
    this.deps.log.append({
      type: "skillfully.automation.saved_removed",
      source: "core",
      subject: `${HUB_DEVICE}:automation/saved/${name}`,
      actor: who.actor,
      via: who.via,
      data: { name, values: set.count },
    });
    return null;
  }
  get paused(): { all: boolean; groups: Record<string, boolean> } {
    const groups: Record<string, boolean> = {};
    for (const v of this.#views.values()) if (v.group) groups[v.group] = this.#pausedGroups.has(v.group);
    return { all: this.#paused, groups };
  }

  // --- Time ---

  /** Has this part been true for as long as it says? Counting starts when it becomes true and ends when it stops. */
  #held(live: Live): (c: object & { for?: number }, now: Tri) => Tri {
    return (c, now) => {
      if (now !== true) {
        this.#since.delete(c);
        return now;
      }
      const t = performance.now();
      let since = this.#since.get(c);
      if (since === undefined) {
        this.#since.set(c, since = t);
        // Looked at again the moment it has been true long enough.
        this.#clock.after(
          c.for! * this.#second + 1,
          () => this.#live.get(live.key) === live && this.#look(live),
        );
      }
      return t - since >= c.for! * this.#second;
    };
  }

  // --- Triggers ---

  /** A condition's answer now, with every timed part of it keeping its time. */
  #is(live: Live, c: CCond): Tri {
    return evaluate(c, this.#read, this.#held(live), this.#clockNow);
  }

  /** How a trigger stands now. */
  #now(live: Live, t: CTrigger): Tri {
    // A schedule is fired by the clock, once, and is never something that is true.
    if (t.how === "at" || t.how === "time") return false;
    if (t.how === "holds") {
      const now = this.#is(live, t.cond);
      return t.for !== undefined ? this.#held(live)(t, now) : now;
    }
    const value = this.#read(t.at);
    if (t.how === "becomes") return value === undefined ? null : same(value, t.value);
    if (t.how === "changes") return value === undefined ? null : false;
    const n = asNumber(value);
    return n === null ? null : t.how === "rises" ? n >= t.mark : n <= t.mark;
  }
  #note(live: Live, t: CTrigger): Memory {
    const was = this.#now(live, t);
    return t.how === "changes" ? { was, last: this.#read(t.at) } : { was };
  }

  /** Look at a rule's triggers again. Whichever went from false to true fires. */
  #look(live: Live, changed?: { device: string; values: Values; cause?: Cause }): void {
    if (this.#stopped) return;
    // A run waiting for a condition looks at it again now.
    if (live.run?.waiting) live.run.wake?.();
    if (live.c.follow) return this.#follow(live, changed);
    if (live.c.link) return this.#links.changed(live, changed);
    // Anything in its condition that is being timed keeps its time, whether or not a trigger fires.
    if (live.c.cond) this.#is(live, live.c.cond);
    if (live.c.cancel && live.run && this.#is(live, live.c.cancel) === true) {
      this.#cancel(live, "Cancel condition became true");
    }
    if (live.c.during) {
      // The while form acts on the two edges of its condition. While the hub cannot tell, it waits.
      const now = this.#is(live, live.c.during);
      if (now === null) return;
      if (live.c.hold !== undefined && live.during === true) {
        if (now) {
          live.letGo?.();
          live.quiet = live.letGo = undefined;
        } else {
          // It has stopped, and still counts as true until it has stayed stopped for as long as the rule
          // holds on. It is looked at again the moment that is up.
          const t = performance.now(), wait = live.c.hold * this.#second;
          if (live.quiet === undefined) {
            live.quiet = t;
            live.letGo = this.#clock.after(
              wait + 1,
              () => this.#live.get(live.key) === live && this.#look(live),
            );
          }
          if (t - live.quiet < wait) return;
          live.quiet = live.letGo = undefined;
        }
      }
      const was = live.during;
      live.during = now;
      if (was === undefined || was === now) return;
      const steps = now ? live.c.steps : live.c.otherwise;
      if (!steps.length) return this.#cancel(live, "Condition no longer true");
      this.#fire(live, {
        why: now ? "Condition became true" : "Condition no longer true",
        cause: changed?.cause,
        steps,
      });
      return;
    }
    let fired: CTrigger | undefined;
    live.c.triggers.forEach((t, i) => {
      const memory = live.memory[i];
      if (t.how === "at") return;
      // The time it waits for may just have moved.
      if (t.how === "time") return this.#timed(live, t, i);
      if (t.how === "changes") {
        const value = this.#read(t.at);
        const told = changed?.device === t.at.device && t.at.key in changed.values;
        if (told && value !== undefined && memory.last !== undefined && !same(value, memory.last)) {
          fired ??= t;
        }
        memory.last = value;
        memory.was = value === undefined ? null : false;
        return;
      }
      const now = this.#now(live, t);
      const edge = memory.was === false && now === true;
      memory.was = now;
      if (!edge) return;
      if ((t.how === "rises" || t.how === "falls") && t.within !== undefined) {
        // Passing the mark by a long way is someone jumping past it, not playing through it.
        const n = asNumber(this.#read(t.at))!;
        if (Math.abs(n - t.mark) > t.within) return;
      }
      fired ??= t;
    });
    if (fired) this.#fire(live, { why: triggerWords(fired, this.#name), cause: changed?.cause });
  }

  /**
   * Is this the fade's own doing? Its own steps are, and so is the last step of a fade of the same value that
   * ended a moment ago, which can still be on its way back when the next fade has begun.
   */
  #ownTo(id: string, fade: Fade, by?: { actor?: string; traceid?: string }): boolean {
    if (!by) return false;
    if (by.actor === fade.actor && by.traceid === fade.traceid) return true;
    const now = performance.now();
    return !!this.#faded.get(id)?.some((f) =>
      f.actor === by.actor && f.traceid === by.traceid && now < f.until
    );
  }

  #changed(source: Source, values: Values, cause?: Cause): void {
    if (this.#fades.size) {
      // Anyone else setting a value that is on its way somewhere ends its fade there. A person always wins.
      for (const key in values) {
        const id = `${source.id}\n${key}`, fade = this.#fades.get(id);
        if (fade && !this.#ownTo(id, fade, cause)) fade.end();
      }
    }
    const keys = this.#watching.get(source.id);
    if (!keys) return;
    let rules: Set<Live> | undefined;
    for (const key in values) {
      const reading = keys.get(key);
      if (!reading) continue;
      if (!rules) rules = new Set(reading);
      else for (const live of reading) rules.add(live);
    }
    if (!rules) return;
    const changed = { device: source.id, values, cause };
    // Every rule looks at the same moment before any of them acts on it.
    for (const live of rules) if (this.#live.get(live.key) === live) this.#look(live, changed);
  }

  /**
   * What a device's meters read, a few times a second. The ones a live rule reads are noted, and those rules
   * look again. A hub with no such rule does nothing here but find that out.
   */
  #hears(source: Source, values: Record<string, number>): void {
    const heard = this.#heard.get(source.id);
    if (!heard) return;
    const now = performance.now(), keys = this.#watching.get(source.id);
    let rules: Set<Live> | undefined;
    for (const key in values) {
      const slot = heard.get(key);
      if (!slot) continue;
      slot.level = values[key];
      slot.at = now;
      const reading = keys?.get(key);
      if (reading) { for (const live of reading) (rules ??= new Set()).add(live); }
    }
    if (!rules) return;
    const changed = { device: source.id, values };
    for (const live of rules) if (this.#live.get(live.key) === live) this.#look(live, changed);
  }

  /** A device went away or came back. What rules knew of it is forgotten or noted afresh. Nothing fires. */
  #health(source: Source): void {
    if (!this.#watching.has(source.id)) return;
    for (const live of this.#live.values()) {
      live.c.triggers.forEach((t, i) => {
        const read: At[] = t.how === "holds" ? reads(t.cond) : t.how === "at" ? [] : [t.at];
        if (read.some((at) => at.device === source.id)) live.memory[i] = this.#note(live, t);
      });
    }
  }

  // --- The clock: schedules, and conditions that ask the time ---

  /**
   * What happens each minute. A schedule set for this minute fires, once: if the clock goes back over the
   * same minute, as it does when daylight saving ends, it does not fire again. Then every rule that asks
   * what time it is looks again. The hub calls this on the minute. A test calls it whenever it likes.
   */
  tick(now: Date = this.#clockNow()): void {
    if (this.#stopped) return;
    const minute = now.getHours() * 60 + now.getMinutes(), day = now.getDay();
    const stamp = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${minute}`;
    for (const live of [...this.#live.values()]) {
      live.c.triggers.forEach((t, i) => {
        if (t.how !== "at" || t.minute !== minute || (t.days && !t.days.includes(day))) return;
        if (live.memory[i].last === stamp) return;
        live.memory[i].last = stamp;
        if (this.#live.get(live.key) === live) this.#fire(live, { why: triggerWords(t, this.#name) });
      });
      if (live.clocked && this.#live.get(live.key) === live) this.#look(live);
    }
    this.#timedAll();
    this.deps.kept.set("automations.minute", String(now.getTime()));
  }

  // --- A moment before or after a time that a value holds ---

  #timedAll(): void {
    for (const live of [...this.#live.values()]) {
      live.c.triggers.forEach((t, i) => t.how === "time" && this.#timed(live, t, i));
    }
  }

  /** Which time each of a rule's "time" triggers last fired for, as the hub keeps it across a restart. */
  #timedKept(live: Live): Record<string, string> {
    try {
      const kept = JSON.parse(this.deps.kept.get(TIMED + live.key) ?? "{}");
      return kept && typeof kept === "object" ? kept : {};
    } catch {
      return {};
    }
  }

  /** This time is dealt with: fired for, or let go by. It is not fired for again, even after a restart. */
  #timedDone(live: Live, t: CTrigger & { how: "time" }, i: number, held: string): void {
    live.memory[i].last = held;
    const kept = this.#timedKept(live);
    kept[`${t.at.device}\n${t.at.key}\n${t.offset}`] = held;
    this.deps.kept.set(TIMED + live.key, JSON.stringify(kept));
  }

  /**
   * Look at the time a trigger waits for, and wait for its moment. Called when the value changes, every
   * minute, and when the hub starts, so a moved time moves the wait and a long wait needs no long timer.
   * A moment already gone by runs late while the time itself is still ahead, and is missed after that.
   */
  #timed(live: Live, t: CTrigger & { how: "time" }, i: number): void {
    const memory = live.memory[i];
    if (!memory || this.#live.get(live.key) !== live || live.kept.state === "off") return;
    const held = this.#read(t.at);
    const time = typeof held === "string" && held ? Date.parse(held) : NaN;
    memory.last ??= this.#timedKept(live)[`${t.at.device}\n${t.at.key}\n${t.offset}`];
    // Nothing to wait for, or this time is dealt with already.
    if (Number.isNaN(time) || memory.last === held) {
      memory.pending?.();
      memory.pending = undefined;
      return;
    }
    const now = this.#clockNow().getTime(), due = time + t.offset * 1000;
    const fire = () => {
      memory.pending = undefined;
      if (this.#live.get(live.key) !== live || this.#read(t.at) !== held) return;
      live.late = undefined;
      this.#timedDone(live, t, i, held as string);
      this.#fire(live, { why: triggerWords(t, this.#name) });
    };
    if (now < due) {
      memory.pending?.();
      memory.pending = due - now <= TIME_AHEAD_MS ? this.#clock.after(due - now, fire) : undefined;
      return;
    }
    if (live.late) return; // already counting down to a late run
    const why = triggerWords(t, this.#name);
    if (t.offset < 0 && now < time && !this.#isPaused(live)) {
      // Late, but the time it leads up to is still ahead: run, after giving someone the chance to call it off.
      const wait = Math.max(0, Math.min(LATE_WAIT * this.#second, time - now - 1000));
      const stop = this.#clock.after(wait, fire);
      live.late = {
        runs: now + wait,
        why,
        stop: () => {
          stop();
          this.#timedDone(live, t, i, held as string);
        },
      };
      this.#log("late", live, undefined, {
        why,
        at: new Date(due).toISOString(),
        runs: new Date(now + wait).toISOString(),
      });
      return;
    }
    // The time itself has come, or it was a moment after a time: it is not run late.
    this.#timedDone(live, t, i, held as string);
    this.#log("missed", live, undefined, { why, at: new Date(due).toISOString() });
  }

  /**
   * Schedules that came and went while the hub was off are not run late: a walk-in cue an hour after the
   * doors opened helps nobody. Each is written to the log as missed, so that someone can see it was.
   */
  #missed(): void {
    const last = Number(this.deps.kept.get("automations.minute")), now = this.#clockNow().getTime();
    if (!Number.isFinite(last) || last <= 0 || now - last < 120_000) return;
    const from = Math.max(last, now - MISSED_WINDOW_MS);
    for (const live of this.#live.values()) {
      for (const t of live.c.triggers) {
        if (t.how !== "at") continue;
        // Each day in the gap, at that minute: was it after the hub was last seen and before now?
        for (const day = new Date(from); day.getTime() <= now; day.setDate(day.getDate() + 1)) {
          const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, t.minute);
          if (at.getTime() <= from || at.getTime() > now - 60_000) continue;
          if (t.days && !t.days.includes(at.getDay())) continue;
          this.#log("missed", live, undefined, { why: triggerWords(t, this.#name), at: at.toISOString() });
          break;
        }
      }
    }
  }

  // --- The follow form ---

  /**
   * Keep one value equal to another. Each time the followed value changes, the other is set to it, shaped
   * on the way if the rule says so. There is no run and no limit on how often: the device takes what it
   * can and keeps the newest. Nothing is set when the hub starts, only when the followed value moves.
   */
  #follow(live: Live, changed?: { device: string; values: Values; cause?: Cause }): void {
    const f = live.c.follow!;
    if (!changed || changed.device !== f.from.device || !(f.from.key in changed.values)) return;
    if (this.#isPaused(live)) return;
    if (live.c.cond && this.#is(live, live.c.cond) !== true) return;
    let value = this.#read(f.from);
    if (value === undefined) return;
    if (f.scale) {
      const n = asNumber(value);
      if (n === null) return;
      value = scaleOf(n, f.scale);
    }
    if (f.min !== undefined || f.max !== undefined) {
      const n = asNumber(value);
      if (n === null) return;
      value = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n));
    }
    const source = this.deps.devices.source(f.to.device);
    if (!source || source.state.get(f.to.key) === value) return;
    const depth = (changed.cause?.depth ?? 0) + 1;
    if (depth > MAX_DEPTH) {
      return this.#halt(
        live,
        `Loop detected: automations triggered each other more than ${MAX_DEPTH} levels deep.`,
      );
    }
    const traceid = changed.cause?.traceid ?? newId();
    // Said once a minute at most, however often the value moves: that it followed, or would have.
    const stamp = `${Math.floor(Date.now() / 60_000)} ${live.kept.state}`;
    const first = live.told !== stamp;
    live.told = stamp;
    if (live.kept.state === "test") {
      if (first) {
        this.#log("would", live, { traceid }, { writes: [{ device: f.to.device, key: f.to.key, value }] });
      }
      return;
    }
    if (first) {
      const at = new Date().toISOString();
      this.deps.store.ran(live.kept.id, at);
      const view = this.#views.get(live.kept.id);
      if (view) view.lastRan = at;
    }
    source.set(f.to.key, value, { actor: `automation/${live.kept.id}`, via: "automation", traceid, depth })
      .then(
        (r) => {
          if (r.ok || !first) return;
          this.#log("failed", live, { traceid }, { doing: `set ${this.#name(f.to)}`, why: r.error.message });
        },
      );
  }

  // --- Firing ---

  #log(type: string, live: Live, run: { traceid: string } | undefined, data: Record<string, unknown>): void {
    if (this.#stopped) return;
    this.deps.log.append({
      type: `skillfully.automation.${type}`,
      source: "core",
      subject: `${HUB_DEVICE}:automation/enabled/${live.kept.id}`,
      actor: `automation/${live.kept.id}`,
      via: "automation",
      ...(run ? { traceid: run.traceid } : {}),
      data: { name: live.c.name, ...(live.copy ? { copy: live.copy } : {}), ...data },
    });
  }

  /** It was set off and did not run. Written once a minute for each rule, with how often. */
  #skip(live: Live, why: string): string {
    const minute = Math.floor(Date.now() / 60_000);
    if (live.skipped.minute === minute) live.skipped.count++;
    else {
      this.#log("skipped", live, undefined, {
        why,
        ...(live.skipped.count ? { alsoBefore: live.skipped.count } : {}),
      });
      live.skipped = { minute, count: 0 };
    }
    return why;
  }

  #isPaused(live: Live): boolean {
    return this.#paused || (!!live.c.group && this.#pausedGroups.has(live.c.group));
  }

  /** Set a rule off. Says in words why it did not run, or nothing when it did. */
  #fire(live: Live, firing: Firing): string | null {
    if (this.#stopped) return "The hub is stopping.";
    if (this.#isPaused(live)) return this.#skip(live, "Automations are paused.");
    const depth = (firing.cause?.depth ?? 0) + 1;
    if (depth > MAX_DEPTH) {
      this.#halt(
        live,
        `Loop detected: automations triggered each other more than ${MAX_DEPTH} levels deep.`,
      );
      return "Stopped: loop detected.";
    }
    if (live.c.cond) {
      const holds = this.#is(live, live.c.cond);
      if (holds !== true) {
        const unknown = holds === null ? firstUnknown(live.c.cond, this.#read) : undefined;
        return this.#skip(
          live,
          unknown ? `Condition unknown: ${this.#name(unknown)} has no value.` : "Condition not met.",
        );
      }
    }
    if (live.c.cancel && this.#is(live, live.c.cancel) === true) {
      return this.#skip(live, "Cancel condition already true.");
    }
    const steps = firing.steps ?? live.c.steps;
    if (live.run) {
      if (live.c.mode === "single") return this.#skip(live, "Already running.");
      if (live.c.mode === "queue") {
        if (live.queue.length >= LIMITS.queue) return this.#skip(live, `Run queue full (${LIMITS.queue}).`);
        live.queue.push(firing);
        return null;
      }
      this.#cancel(live, "Restarted by a new trigger");
    }
    const now = performance.now();
    live.runs = live.runs.filter((t) => now - t < RATE_WINDOW_MS);
    if (live.runs.length >= live.kept.rate) {
      this.#halt(live, `Rate limit exceeded: ${live.kept.rate} runs in 10 seconds.`);
      return "Stopped: rate limit exceeded.";
    }
    live.runs.push(now);
    const run: Run = { steps, traceid: firing.cause?.traceid ?? newId(), depth };
    const at = new Date().toISOString();
    this.deps.store.ran(live.kept.id, at);
    const view = this.#views.get(live.kept.id);
    if (view) view.lastRan = at;
    const read: Record<string, Value | null> = {};
    for (const a of live.c.reads) read[`${a.device}:${a.key}`] = this.#read(a) ?? null;
    this.#log("fired", live, run, { why: firing.why, depth, read });
    if (live.kept.state === "test") {
      this.#log("would", live, run, { writes: this.#would(steps) });
      return null;
    }
    live.run = run;
    this.#out?.put({ [`automation/active/${live.kept.id}`]: true });
    void this.#steps(live, run);
    return null;
  }

  /** The value a step would send right now, or why it cannot say. */
  #valueOf(s: CAct): { value: Value } | { problem: string } {
    let value: Value;
    if (s.does === "press") return { value: true };
    if (s.does === "toggle") {
      const held = this.#read(s.at);
      return typeof held === "boolean" ? { value: !held } : { problem: `${this.#name(s.at)} is unknown` };
    }
    if (s.does === "set") value = s.value;
    else if (s.does === "from") {
      const from = this.#read(s.from);
      if (from === undefined) return { problem: `${this.#name(s.from)} is unknown` };
      value = from;
      if (s.scale) {
        const n = asNumber(from);
        if (n === null) return { problem: `${this.#name(s.from)} is not a number` };
        value = scaleOf(n, s.scale);
      }
    } else {
      const held = asNumber(this.#read(s.at));
      if (held === null) return { problem: `${this.#name(s.at)} is unknown` };
      value = s.does === "add" ? held + s.by : held * s.by;
    }
    if (typeof value === "number") {
      if (s.min !== undefined) value = Math.max(s.min, value);
      if (s.max !== undefined) value = Math.min(s.max, value);
    }
    return { value };
  }

  /**
   * Move a value to where it is going over some seconds: a step every thirtieth of a second, the last one
   * exactly on the mark. The run that asked does not wait for it. It ends early if anyone else sets the
   * value, if the rule is cancelled or paused, or if the device stops taking it.
   */
  #fade(live: Live, run: Run, at: At, from: number, to: number, seconds: number): void {
    const id = `${at.device}\n${at.key}`;
    this.#fades.get(id)?.end();
    const total = seconds * this.#second, began = performance.now();
    const actor = `automation/${live.kept.id}`;
    let over = false, wait: (() => void) | undefined;
    const fade: Fade = {
      live,
      actor,
      traceid: run.traceid,
      to,
      end: () => {
        if (over) return;
        over = true;
        wait?.();
        if (this.#fades.get(id) === fade) this.#fades.delete(id);
        // Its last step may not be back from the device yet. Whatever fades this value next is told whose it was.
        const now = performance.now();
        const lately = (this.#faded.get(id) ?? []).filter((f) => f.until > now);
        lately.push({ actor, traceid: run.traceid, until: now + FADE_ECHO_MS });
        this.#faded.set(id, lately);
      },
    };
    const step = () => {
      if (over) return;
      const t = Math.min(1, (performance.now() - began) / total);
      const source = this.deps.devices.source(at.device);
      if (!source) return fade.end();
      // Someone else has just asked for this value and not been answered yet. It is theirs: the fade ends.
      const asking = source.asking?.(at.key);
      if (asking && !this.#ownTo(id, fade, asking)) return fade.end();
      const value = t >= 1 ? to : from + (to - from) * t;
      source.set(at.key, value, { actor, via: "automation", traceid: run.traceid, depth: run.depth }).then(
        (r) => {
          if (r.ok || over) return;
          fade.end();
          this.#log("failed", live, run, { doing: `fade ${this.#name(at)} to ${to}`, why: r.error.message });
        },
      );
      if (t >= 1) return fade.end();
      wait = this.#clock.after(Math.min(FADE_STEP_MS, total), step);
    };
    this.#fades.set(id, fade);
    // The first step is one step's time in, not at the start: at the start the value is already where it is,
    // and setting it to that is a message to the device and a line in the log that say nothing.
    wait = this.#clock.after(Math.min(FADE_STEP_MS, total), step);
  }

  /** What a rule in Test would have sent. Waits are not waited for, and nothing is sent. */
  #would(steps: CStep[]): unknown[] {
    const one = (s: CAct) => {
      const v = this.#valueOf(s);
      return {
        device: s.at.device,
        key: s.at.key,
        ..."value" in v ? { value: v.value } : { problem: v.problem },
        ...("over" in s && s.over !== undefined ? { over: s.over } : {}),
      };
    };
    // What is done together is listed flat: each is a write of its own.
    return steps.flatMap((s): unknown[] =>
      "wait" in s
        ? [{ wait: s.wait }]
        : "save" in s
        ? [{ save: s.save.map((m) => ({ device: m.device, key: m.key })), as: s.as }]
        : "restore" in s
        ? this.#saved.of(s.as, s.restore).map(({ at, value }) => ({
          device: at.device,
          key: at.key,
          value,
          ...(s.over !== undefined ? { over: s.over } : {}),
        }))
        : "until" in s
        ? [{ wait_until: conditionWords(s.until, this.#name), timeout: s.timeout }]
        : "branch" in s
        // Which side it would take is not known until it gets there, so both are listed.
        ? [{ if: conditionWords(s.branch, this.#name), then: this.#would(s.then), else: this.#would(s.else) }]
        : "together" in s
        ? s.together.map(one)
        : [one(s)]
    );
  }

  /** Do one thing to one value. Says why not when it could not. A fade is started and left to run. */
  async #act(live: Live, run: Run, s: CAct): Promise<string | undefined> {
    const v = this.#valueOf(s);
    const source = this.deps.devices.source(s.at.device);
    if ("problem" in v) return v.problem;
    if (!source) return `${s.at.device} is not on this hub`;
    if ("over" in s && s.over !== undefined && typeof v.value === "number") {
      const from = asNumber(this.#read(s.at));
      if (from === null) return `${this.#name(s.at)} is unknown`;
      this.#fade(live, run, s.at, from, v.value, s.over);
      return undefined;
    }
    const r = await source.set(s.at.key, v.value, {
      actor: `automation/${live.kept.id}`,
      via: "automation",
      traceid: run.traceid,
      depth: run.depth,
    });
    return r.ok ? undefined : r.error.message;
  }

  /** Wait for a time, or less if the run is woken. */
  #pause(run: Run, ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const cancel = this.#clock.after(ms, resolve);
      run.wake = () => {
        cancel();
        resolve();
      };
    }).then(() => void (run.wake = undefined));
  }

  /**
   * Do a list of steps in order. Says why when one could not be done, and nothing when all were, or when the
   * run was cancelled on the way. `count` is told each time one of these steps is finished.
   */
  async #each(
    live: Live,
    run: Run,
    steps: CStep[],
    count: () => void = () => {},
  ): Promise<string | undefined> {
    for (const s of steps) {
      if (run.cancelled) return undefined;
      if ("wait" in s) {
        await this.#pause(run, s.wait * this.#second);
      } else if ("until" in s) {
        // Looked at again each time something it reads changes (#look), and once more when time is up.
        const until = performance.now() + s.timeout * this.#second;
        while (!run.cancelled && this.#is(live, s.until) !== true) {
          const left = until - performance.now();
          if (left <= 0) {
            return `Timed out after ${s.timeout} s waiting until ${conditionWords(s.until, this.#name)}`;
          }
          run.waiting = true;
          await this.#pause(run, left);
          run.waiting = false;
        }
      } else if ("save" in s) {
        // A value the hub is in the middle of moving is saved as where it is going. Part of the way there
        // is nowhere anyone put it, and putting that back later would leave it short.
        const listed = s.save.map((at) => ({
          at,
          value: this.#fades.get(`${at.device}\n${at.key}`)?.to ?? this.#read(at),
        }));
        if (!this.#saved.put(s.as, listed, live.kept.id, this.#clockNow())) {
          return `Nothing to save as "${s.as}": none of those values is known`;
        }
      } else if ("restore" in s) {
        if (!this.#saved.has(s.as)) return `Nothing is saved as "${s.as}"`;
        // All at once, like any steps done together. A value that was not saved is left where it is.
        const back = this.#saved.of(s.as, s.restore).map(({ at, value }): CAct => ({
          at,
          does: "set",
          value,
          ...(s.over !== undefined && typeof value === "number" ? { over: s.over } : {}),
        }));
        const why = (await Promise.all(back.map((x) => this.#act(live, run, x)))).find((w) =>
          w !== undefined
        );
        if (why !== undefined) return why;
      } else if ("branch" in s) {
        const now = this.#is(live, s.branch);
        // Unknown means no: when the hub cannot tell which side is right, it does neither.
        if (now === null) return `Cannot tell whether ${conditionWords(s.branch, this.#name)}`;
        const why = await this.#each(live, run, now ? s.then : s.else);
        if (why !== undefined) return why;
      } else {
        // Steps done together are all asked for at once, and the next step waits for every one of them.
        // The first that could not be done is the reason the run stops. The rest were still asked for.
        const why = "together" in s
          ? (await Promise.all(s.together.map((x) => this.#act(live, run, x)))).find((w) => w !== undefined)
          : await this.#act(live, run, s);
        if (why !== undefined) return why;
      }
      if (!run.cancelled) count();
    }
    return undefined;
  }

  async #steps(live: Live, run: Run): Promise<void> {
    const began = performance.now();
    let done = 0;
    const failed = await this.#each(live, run, run.steps, () => done++);
    const ms = Math.round(performance.now() - began);
    if (failed !== undefined) {
      this.#log("failed", live, run, {
        step: done + 1,
        of: run.steps.length,
        doing: stepWords(run.steps[done], this.#name),
        why: failed,
        ms,
      });
    } else if (run.cancelled) {
      this.#log("cancelled", live, run, { why: run.cancelled, done, of: run.steps.length, ms });
    } else this.#log("finished", live, run, { steps: done, ms });
    if (live.run !== run) return;
    live.run = undefined;
    this.#out?.put({ [`automation/active/${live.kept.id}`]: false });
    const next = this.#live.get(live.key) === live ? live.queue.shift() : undefined;
    if (next) this.#fire(live, next);
  }

  /** Stop a rule in the middle of its steps. What it already did is not undone. */
  #cancel(live: Live, why: string): void {
    live.queue = [];
    for (const fade of [...this.#fades.values()]) if (fade.live === live) fade.end();
    if (!live.run) return;
    live.run.cancelled = why;
    live.run.wake?.();
  }

  /** The hub turns a rule off, with the reason. A person turns it back on. */
  #halt(live: Live, why: string): void {
    this.#cancel(live, "Stopped by the hub");
    this.deps.store.setState(live.kept.id, "stopped", HUB, why);
  }

  // --- The hub device's side: run, on and off, pause ---

  #keepPaused(): void {
    this.deps.kept.set(
      "automations.paused",
      JSON.stringify({ all: this.#paused, groups: [...this.#pausedGroups].sort() }),
    );
  }

  /** Pause every rule, or one group's. Rules in the middle of their steps stop there. */
  pause(on: boolean, who: { actor?: string; via: string }, group?: string): void {
    if (group ? this.#pausedGroups.has(group) === on : this.#paused === on) return;
    if (group) on ? this.#pausedGroups.add(group) : this.#pausedGroups.delete(group);
    else this.#paused = on;
    this.#keepPaused();
    this.deps.log.append({
      type: on ? "skillfully.automation.paused" : "skillfully.automation.resumed",
      source: "core",
      subject: `${HUB_DEVICE}:automation/paused${group ? `/${group}` : ""}`,
      actor: who.actor,
      via: who.via,
      data: group ? { group } : {},
    });
    for (const live of this.#live.values()) {
      if (!this.#isPaused(live)) continue;
      this.#cancel(live, "Automations paused");
      // What triggers remember is noted afresh when rules resume, so nothing fires for what happened meanwhile.
    }
    if (!on) {
      for (const live of this.#live.values()) {
        if (!group || live.c.group === group) live.memory = live.c.triggers.map((t) => this.#note(live, t));
      }
    }
    this.#out?.put({ [`automation/paused${group ? `/${group}` : ""}`]: on });
  }

  /** Run a rule now, as if a trigger had fired. Says in words why it did not, or nothing when it did. */
  run(id: string, ctx: SetContext & { traceid: string }): string | null {
    // Every copy of it runs. What is said when one did not is the first reason there was.
    const copies = [...this.#live.values()].filter((l) => l.kept.id === id);
    const live = copies[0];
    if (!live) {
      const view = this.#views.get(id);
      return this.#leftAlone
        ? "Automations are disabled for this session."
        : !view
        ? "Rule not found."
        : view.state === "waiting"
        ? `${view.name} is waiting for ${view.missing.join(", ")}.`
        : `${view.name} is ${view.state === "stopped" ? "stopped" : "disabled"}.`;
    }
    if (live.c.follow) return `${live.c.name} follows a value. There is nothing to run.`;
    if (live.c.link) return `${live.c.name} links values. There is nothing to run.`;
    const whys = copies.map((copy) =>
      this.#fire(copy, {
        why: "Run manually",
        cause: { actor: ctx.actor, via: ctx.via, traceid: ctx.traceid, depth: ctx.depth ?? 0 },
      })
    );
    const why = whys.find((w) => w !== null);
    return why === undefined ? null : `${live.c.name} did not run. ${why}`;
  }

  #set(
    key: string,
    value: Value,
    ctx: SetContext & { traceid: string },
  ): { ok: true; value: Value } | { ok: false; code: string; message: string } {
    const [, what, name] = key.split("/");
    const who = { actor: ctx.actor ?? "unknown", via: ctx.via };
    if (what === "paused") {
      if (name !== undefined && !(name in this.paused.groups) && !this.#pausedGroups.has(name)) {
        return { ok: false, code: "unknown_key", message: `Group not found: ${name}` };
      }
      this.pause(value === true, who, name);
      return { ok: true, value };
    }
    if (what === "run") {
      const why = this.run(name, ctx);
      return why === null ? { ok: true, value: true } : { ok: false, code: "skipped", message: why };
    }
    if (what === "enabled") {
      const r = this.deps.store.setState(name, value === true ? "on" : "off", who);
      return r.ok ? { ok: true, value } : { ok: false, code: "unknown_key", message: r.message };
    }
    return { ok: false, code: "read_only", message: `${key} cannot be set` };
  }

  /** How each trigger and each part of the condition stands right now, for the page that shows a rule live. */
  live(id: string): { triggers: Line[]; condition: Line[]; steps: string[] } | null {
    const view = this.#views.get(id);
    return view ? this.standing(id, view.rule) : null;
  }

  /**
   * How any rule would stand right now, approved or not: each trigger and each part of its condition with
   * what it reads, and what its steps would send. Nothing is sent and nothing is remembered.
   */
  standing(
    id: string,
    rule: Rule,
  ): { triggers: Line[]; condition: Line[]; steps: string[]; would: unknown[] } | null {
    const { compiled } = compile(id, rule, this.#world());
    if (!compiled) return null;
    const answer = (t: Tri) => (t === null ? "unknown" : t ? "true" : "false");
    const value = (at: At) => {
      const v = this.#read(at);
      return v === undefined ? "unknown" : shown(v);
    };
    const now = (c: CCond) => answer(evaluate(c, this.#read, undefined, this.#clockNow));
    const lines = (c: CCond, depth: number, out: Line[]): Line[] => {
      if (c.how === "time") out.push({ depth, words: conditionWords(c, this.#name), is: now(c) });
      else if (c.how === "all" || c.how === "any" || c.how === "not") {
        const words = c.how === "all" ? "All of:" : c.how === "any" ? "Any of:" : "Not:";
        out.push({
          depth,
          words: words + (c.for !== undefined ? ` (for ${c.for} seconds)` : ""),
          is: now(c),
        });
        for (const inner of c.how === "not" ? [c.of] : c.of) lines(inner, depth + 1, out);
      } else {
        out.push({
          depth,
          words: conditionWords(c, this.#name),
          reads: value(c.at),
          is: now({ ...c, for: undefined }),
        });
      }
      return out;
    };
    // What sets it off, in whichever form it is written: triggers, a condition's two edges, or a value moving.
    const triggers: Line[] = compiled.link
      ? compiled.link.map((m) => ({
        depth: 0,
        words: `${this.#name(m)} changes`,
        reads: value(m),
        is: "false",
      }))
      : compiled.follow
      ? [{
        depth: 0,
        words: `${this.#name(compiled.follow.from)} changes`,
        reads: value(compiled.follow.from),
        is: "false",
      }]
      : compiled.during
      ? lines(compiled.during, 0, [])
      : compiled.triggers.map((t) => ({
        depth: 0,
        words: triggerWords(t, this.#name),
        ...(t.how === "holds" || t.how === "at" ? {} : { reads: value(t.at) }),
        is: t.how === "holds" ? now(t.cond) : answer(this.#now({} as Live, t)),
      }));
    return {
      triggers,
      condition: [
        ...(compiled.cond ? lines(compiled.cond, 0, []) : []),
        ...(compiled.cancel
          ? [{ depth: 0, words: "Stops if:", is: now(compiled.cancel) }, ...lines(compiled.cancel, 1, [])]
          : []),
      ],
      steps: [
        ...compiled.steps.map((s) => stepWords(s, this.#name)),
        ...compiled.otherwise.map((s) => `when it stops: ${stepWords(s, this.#name)}`),
        ...(compiled.follow || compiled.link ? [sentence(compiled, this.#name)] : []),
      ],
      would: this.#would(compiled.steps),
    };
  }
}

/** One line of a rule shown live: what it says, what it reads now, and whether it is true. */
export interface Line {
  depth: number;
  words: string;
  reads?: string;
  is: string;
}
