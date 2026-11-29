// The link form: several values kept equal to each other, or the same distances apart.
//
// Apart from the rest of the engine because it shares almost nothing with it. A link has no triggers, no
// steps and no runs: it reacts to one of its values changing by setting the others. What it needs from the
// engine is small and is spelled out in LinkHost.

import type { Reported, Value, Values } from "../../contract/mod.ts";
import { newId } from "../log.ts";
import type { Cause, Source } from "../source.ts";
import type { Compiled } from "./compile.ts";
import { asNumber, type At, type CCond, type Tri } from "./evaluate.ts";

/** How deep automations may set each other off before the hub calls it a loop. */
export const MAX_DEPTH = 8;
/** How long after a link sets a value the same value arriving from the device is taken as that set. */
const LINK_ECHO_MS = 2000;

/** The part of a live rule a link uses and keeps. */
export interface Linked {
  kept: { id: string; state: string };
  c: Compiled;
  /** What it last sent to each value and when, to know its own work coming back. */
  sent?: Map<string, { value: Value; at: number }>;
  /** A relative link: where each of its values is meant to be, which may be past what the device holds. */
  known?: Map<string, number>;
  /** A relative link: where each of its values was last seen to be. */
  seen?: Map<string, number>;
  /** The minute it last said in the log that it linked. */
  told?: string;
}

/** What a link asks of the engine it is part of. */
export interface LinkHost<L extends Linked> {
  source(id: string): Source | undefined;
  /** The least and most a value can hold, where its device says. */
  limits(source: Source, key: string): { min?: number; max?: number } | undefined;
  read(at: At): Value | undefined;
  paused(live: L): boolean;
  holds(live: L, cond: CCond): Tri;
  halt(live: L, why: string): void;
  log(type: string, live: L, run: { traceid: string } | undefined, data: Record<string, unknown>): void;
  /** Note that the rule did something just now. */
  ran(live: L): void;
  name(at: At): string;
}

/** A link joins plain values. A list is not one, so to a link it is not there. */
const plain = (v: Reported | undefined): Value | undefined => (Array.isArray(v) ? undefined : v);

export class Links<L extends Linked> {
  constructor(private host: LinkHost<L>) {}

  /**
   * Keep several values equal to each other. When one of them is changed by anyone but this rule, the rest
   * are set to match, all at once. What this rule set coming back from the device is not a change to pass
   * on, so nothing goes round: one move by a person is one set of each other value, however many there are.
   */
  changed(live: L, changed?: { device: string; values: Values; cause?: Cause }): void {
    const members = live.c.link!;
    if (!changed) return;
    if (live.c.relative) return this.#relative(live, changed);
    const moved = members.find((m) => m.device === changed.device && m.key in changed.values);
    if (!moved) return;
    const me = `automation/${live.kept.id}`;
    if (changed.cause?.actor === me) return;
    const value = changed.values[moved.key];
    // A device that reports back without saying why: what this rule just sent it, arriving, is still its own.
    const sent = (live.sent ??= new Map<string, { value: Value; at: number }>());
    const echo = sent.get(`${moved.device}\n${moved.key}`);
    // Only when nothing says who changed it: a person setting the same value is a person, not an echo.
    if (!changed.cause && echo && echo.value === value && performance.now() - echo.at < LINK_ECHO_MS) return;
    if (this.host.paused(live)) return;
    if (live.c.cond && this.host.holds(live, live.c.cond) !== true) return;
    const depth = (changed.cause?.depth ?? 0) + 1;
    if (depth > MAX_DEPTH) {
      return this.host.halt(
        live,
        `Loop detected: automations triggered each other more than ${MAX_DEPTH} levels deep.`,
      );
    }
    const others = members.filter((m) => m !== moved).flatMap((m) => {
      const source = this.host.source(m.device);
      return source && !Array.isArray(value) && source.state.get(m.key) !== value
        ? [{ m, source, value }]
        : [];
    });
    this.#send(live, changed, others, depth);
  }

  /**
   * A link that keeps distances: moving one of its numbers by some amount moves each of the others by the
   * same amount. The rule keeps where each value is meant to be, which may be past what the device can
   * hold. So a value pushed against its limit stays there, and comes off it again only once the move that
   * put it there has been undone: the distances come back as they were.
   */
  #relative(live: L, changed: { device: string; values: Values; cause?: Cause }): void {
    const members = live.c.link!;
    const id = (m: At) => `${m.device}\n${m.key}`;
    const known = this.known(live);
    // Where each was last seen to be, which is what a move is measured from. Where it is meant to be may be
    // further, past its limit, and a person taking hold of it there moves it from where it is.
    const seen = (live.seen ??= new Map(known));
    const me = `automation/${live.kept.id}`;
    const here = members.filter((m) => m.device === changed.device && m.key in changed.values);
    const moved = here.flatMap((m) => {
      const now = asNumber(plain(changed.values[m.key]));
      const sent = live.sent?.get(id(m));
      // What this rule set, coming back, is not a move. A device that reports back without saying why is
      // known by the value: what was just sent to it, arriving.
      const own = changed.cause
        ? changed.cause.actor === me
        : sent !== undefined && sent.value === now && performance.now() - sent.at < LINK_ECHO_MS;
      return now === null || own ? [] : [{ m, now, was: seen.get(id(m)) }];
    });
    for (const m of here) {
      const now = asNumber(plain(changed.values[m.key]));
      if (now !== null) seen.set(id(m), now);
    }
    for (const { m, now } of moved) known.set(id(m), now);
    // Several changed at once, a scene recalled at the device: those are their places now. Nothing is passed on.
    if (moved.length !== 1 || moved[0].was === undefined) return;
    const by = moved[0].now - moved[0].was;
    if (!by || this.host.paused(live)) return;
    if (live.c.cond && this.host.holds(live, live.c.cond) !== true) return;
    const depth = (changed.cause?.depth ?? 0) + 1;
    if (depth > MAX_DEPTH) {
      return this.host.halt(
        live,
        `Loop detected: automations triggered each other more than ${MAX_DEPTH} levels deep.`,
      );
    }
    const testing = live.kept.state === "test";
    const others = members.filter((m) => m !== moved[0].m).flatMap((m) => {
      const source = this.host.source(m.device);
      const from = known.get(id(m));
      if (!source || from === undefined) return [];
      const meant = from + by;
      if (!testing) known.set(id(m), meant);
      const range = this.host.limits(source, m.key);
      const value = Math.min(range?.max ?? Infinity, Math.max(range?.min ?? -Infinity, meant));
      return source.state.get(m.key) !== value ? [{ m, source, value }] : [];
    });
    this.#send(live, changed, others, depth);
  }

  /** Where each value of a relative link is meant to be. Begun from where they are. */
  known(live: L): Map<string, number> {
    if (live.known) return live.known;
    const known = (live.known = new Map<string, number>());
    for (const m of live.c.link ?? []) {
      const now = asNumber(this.host.read(m));
      if (now !== null) known.set(`${m.device}\n${m.key}`, now);
    }
    return known;
  }

  /** Set what a link worked out, all at once, and say so in the log once a minute at most. */
  #send(
    live: L,
    changed: { cause?: Cause },
    others: { m: At; source: Source; value: Value }[],
    depth: number,
  ): void {
    if (!others.length) return;
    const me = `automation/${live.kept.id}`;
    const sent = (live.sent ??= new Map<string, { value: Value; at: number }>());
    const traceid = changed.cause?.traceid ?? newId();
    // Said once a minute at most, however often the values move: that it linked them, or would have.
    const stamp = `${Math.floor(Date.now() / 60_000)} ${live.kept.state}`;
    const first = live.told !== stamp;
    live.told = stamp;
    if (live.kept.state === "test") {
      if (first) {
        this.host.log("would", live, { traceid }, {
          writes: others.map(({ m, value }) => ({ device: m.device, key: m.key, value })),
        });
      }
      return;
    }
    if (first) {
      this.host.ran(live);
    }
    const now = performance.now();
    for (const { m, source, value } of others) {
      sent.set(`${m.device}\n${m.key}`, { value, at: now });
      source.set(m.key, value, { actor: me, via: "automation", traceid, depth }).then((r) => {
        if (r.ok || !first) return;
        this.host.log("failed", live, { traceid }, {
          doing: `set ${this.host.name(m)}`,
          why: r.error.message,
        });
      });
    }
  }
}
