// What a rule is allowed to say.
//
// A rule is one JSON document. It is data. The hub reads it, checks every part of it here, and only then
// works out what it would do. Nothing in a rule is ever run as code, and a word the hub does not know is
// refused, not skipped: a misspelled "rise_past" must not turn into a rule that quietly never fires.
//
// A rule takes one of four forms, told apart by its first word:
//   when     when something happens, if conditions hold, do a list of steps. With no `when`, it runs
//            only when it is run.
//   while    do one list of steps when a condition becomes true, and another when it stops.
//   follow   keep one value equal to another, whenever that one changes.
//   link     keep several values equal to each other: whichever one is changed, the rest are set to match.
//
// This file knows the shape only. Whether the devices and values a rule names exist is compile.ts.

import type { Value } from "../../contract/mod.ts";

/** Which numbers a part of a name in braces stands for: every one from..to, or the ones listed. */
export type Span = { from: number; to: number } | number[];
export interface Ref {
  key: string;
  /** A device's ID. Left out when only one device has this kind of value. */
  device?: string;
  /**
   * Makes this one name stand for many values: `console/input/{input}/mute` with `{ input: { from: 1, to: 8 } }`
   * is eight of them. Allowed where many values make sense: what a link holds, what a step sets, what a
   * trigger watches. See ranges.ts.
   */
  range?: Record<string, Span>;
}
/** The right-hand side of a compare: a plain value, or another value read at that moment. */
export type Operand = Value | Ref;
export const COMPARES = ["is", "is_not", ">", ">=", "<", "<=", "between"] as const;
export type Compare = typeof COMPARES[number];

export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Day = typeof DAYS[number];
/** A span of the day, by the hub's own clock. Past midnight when `to` is earlier than `from`. */
export interface Window {
  from: string;
  to: string;
  /** The days it starts on. Left out, every day. */
  days?: Day[];
}
/** One range of numbers mapped onto another. What falls outside `in` is held at its nearer end. */
export interface Scale {
  in: [number, number];
  out: [number, number];
}

export type Condition =
  | { time: Window }
  | { all: Condition[]; for?: number }
  | { any: Condition[]; for?: number }
  | { not: Condition; for?: number }
  | (Ref & { for?: number } & { [C in Compare]?: C extends "between" ? [Operand, Operand] : Operand });

export type Trigger =
  | (Ref & { rises_past: number; within?: number })
  | (Ref & { falls_past: number; within?: number })
  | (Ref & { becomes: Value })
  | (Ref & { changes: true })
  /** So many seconds before the date and time this value holds. */
  | (Ref & { before: number })
  /** So many seconds after the date and time this value holds. */
  | (Ref & { after: number })
  | { holds: Condition; for?: number }
  | { at: string; days?: Day[] };

export type Step =
  | { wait: number }
  /** Steps done at the same moment. The next step waits for all of them. */
  | { together: Step[] }
  /** Go on when this becomes true. If it has not by then, the run stops there. */
  | { wait_until: Condition; timeout: number }
  /** One list of steps or the other, by what is true at that moment. */
  | { if: Condition; then: Step[]; else?: Step[] }
  /** Remember what these values hold now, under a name. Kept by the hub, across a restart. */
  | { save: Ref[]; as: string }
  /** Put back what was saved under that name, for those of these values that were saved. */
  | { restore: Ref[]; saved_as: string; over?: number }
  | (Ref & {
    value?: Value;
    from?: Ref;
    scale?: Scale;
    add?: number;
    multiply?: number;
    /** Flip something that is on or off. */
    toggle?: true;
    min?: number;
    max?: number;
    /** Get there over this many seconds, not at once. */
    over?: number;
  });

export type Mode = "single" | "restart" | "queue";

export interface Rule {
  kind: "automation";
  name: string;
  note?: string;
  /** Rules of one group are paused together. */
  group?: string;
  /** Any one of these fires the rule. With none, it runs only when it is run. */
  when?: Trigger[];
  if?: Condition;
  /** The steps. Left out only in the follow form. */
  do?: Step[];
  mode?: Mode;
  /** The while form, in place of `when`: `do` when this becomes true, `otherwise` when it stops. */
  while?: Condition;
  otherwise?: Step[];
  /**
   * With `while`: once true, it counts as true until it has stayed false for this many seconds. What is
   * loud stops between words; a rule that holds on does not let go at each gap.
   */
  hold?: number;
  /** A run in the middle of its steps stops the moment this is true. */
  cancel_when?: Condition;
  /** The follow form, in place of `when` and `do`: `set` is kept equal to this value. */
  follow?: Ref;
  set?: Ref;
  scale?: Scale;
  min?: number;
  max?: number;
  /** The link form, in place of everything but `if`: these values are kept equal, whichever is changed. */
  link?: Ref[];
  /** With `link`: the values keep their distances. Moving one by 3 moves each of the others by 3. */
  relative?: true;
  /**
   * Makes this one rule many: a copy for each number, every copy on its own. `{ bus: { from: 1, to: 16 } }`
   * with `{bus}` in its keys is sixteen rules under one name and one approval. See ranges.ts.
   */
  for_each?: Record<string, Span>;
}

export const LIMITS = {
  bytes: 64 * 1024,
  name: 60,
  note: 300,
  triggers: 8,
  conditions: 64,
  depth: 6,
  steps: 32,
  waitSeconds: 600,
  overSeconds: 600,
  forSeconds: 3600,
  /** How far before or after a time a value holds a rule may wait: thirty days. A slip of the hand is longer. */
  leadSeconds: 30 * 24 * 3600,
  queue: 10,
  linked: 256,
  /** The most values one name with a range may stand for, and the most steps done together. */
  ranged: 256,
  /** The most copies one rule may be made into with for_each. */
  copies: 64,
};

export const RULE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const GROUP = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}(\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}){1,11}$/;
const DEVICE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A part of a name that a range fills in. */
export const PLACE = /\{([a-z][a-z0-9_]{0,23})\}/g;
const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isValue = (v: unknown): v is Value =>
  typeof v === "string"
    ? v.length <= 500
    : typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Minutes after midnight, from "HH:MM". */
export const minuteOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** Check a rule's shape. Says every problem it finds, each with where it is. */
export function checkRule(candidate: unknown): { ok: true; rule: Rule } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const say = (where: string, what: string) => {
    if (problems.length < 20) problems.push(`${where}: ${what}`);
  };
  /** Refuse any word that is not one of these. */
  const only = (where: string, o: Record<string, unknown>, allowed: string[]) => {
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) say(where, `unknown field "${k}"`);
    }
  };
  /**
   * A name, and the range that goes with it where one is allowed. `places` are names in braces it may use
   * without a range of its own, because the step it is part of has them.
   */
  // Parts in braces that the whole rule fills in, a copy at a time. They may be used in any key.
  const each = isObject(candidate) && isObject(candidate.for_each) ? Object.keys(candidate.for_each) : [];
  const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 99999;
  /** How many numbers a span stands for, saying what is wrong with it when something is. */
  const spanCount = (where: string, span: unknown): number => {
    if (Array.isArray(span)) {
      if (!span.length || !span.every(whole) || new Set(span).size !== span.length) {
        say(where, "must list whole numbers from 1, each once");
      }
      return span.length || 1;
    }
    if (!isObject(span)) {
      say(where, "must be { from, to } or a list of numbers");
      return 1;
    }
    only(where, span, ["from", "to"]);
    if (!whole(span.from) || !whole(span.to) || (span.from as number) > (span.to as number)) {
      say(where, "from and to must be whole numbers from 1, with from no more than to");
      return 1;
    }
    return (span.to as number) - (span.from as number) + 1;
  };
  const ref = (where: string, o: Record<string, unknown>, ranged = false, places: string[] = []) => {
    const named = typeof o.key === "string" ? [...o.key.matchAll(PLACE)].map((m) => m[1]) : [];
    if (typeof o.key !== "string" || !KEY.test(o.key.replace(PLACE, "1"))) {
      say(where, "key must be a value's name, such as tag/flag/live");
    }
    if (o.device !== undefined && (typeof o.device !== "string" || !DEVICE.test(o.device))) {
      say(where, "device must be a device's ID");
    }
    if (o.range === undefined) {
      const loose = named.filter((n) => !places.includes(n) && !each.includes(n));
      if (loose.length) {
        say(
          where,
          ranged
            ? `{${loose[0]}} needs a range`
            : `a range is not allowed here, so {${loose[0]}} cannot be used`,
        );
      }
      return;
    }
    if (!ranged) return say(where, "a range is not allowed here");
    if (!isObject(o.range)) {
      return say(`${where}.range`, "must be { name: { from, to } } or { name: [numbers] }");
    }
    let count = 1;
    for (const [name, span] of Object.entries(o.range)) {
      if (!named.includes(name)) say(`${where}.range`, `the key has no {${name}}`);
      if (each.includes(name)) say(`${where}.range`, `{${name}} is already filled in by for_each`);
      count *= spanCount(`${where}.range.${name}`, span);
    }
    for (const n of named) {
      if (!(n in o.range) && !each.includes(n)) say(`${where}.range`, `{${n}} needs a range`);
    }
    if (count > LIMITS.ranged) {
      say(`${where}.range`, `stands for ${count} values; the most is ${LIMITS.ranged}`);
    }
  };
  const refOnly = (where: string, v: unknown, ranged = false, places: string[] = []) => {
    if (!isObject(v)) return say(where, "must be a value as { key }");
    only(where, v, ranged ? ["key", "device", "range"] : ["key", "device"]);
    ref(where, v, ranged, places);
  };
  const operand = (where: string, v: unknown) => {
    if (isValue(v)) return;
    if (isObject(v)) return refOnly(where, v);
    say(where, "must be a number, text, true or false, or another value as { key }");
  };
  const seconds = (where: string, v: unknown, most: number) => {
    if (!isNumber(v) || v <= 0 || v > most) say(where, `must be a number of seconds above 0, up to ${most}`);
  };
  const days = (where: string, v: unknown) => {
    if (v === undefined) return;
    if (!Array.isArray(v) || !v.length || v.some((d) => !DAYS.includes(d)) || new Set(v).size !== v.length) {
      say(where, `must be a list of days, each once: ${DAYS.join(", ")}`);
    }
  };
  const clock = (where: string, v: unknown) => {
    if (typeof v !== "string" || !CLOCK.test(v)) say(where, 'must be a time of day such as "08:45"');
  };
  const scale = (where: string, v: unknown) => {
    const pair = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(isNumber);
    if (!isObject(v) || !pair(v.in) || !pair(v.out)) {
      return say(where, "must be { in: [low, high], out: [low, high] }");
    }
    only(where, v, ["in", "out"]);
    if ((v.in as number[])[0] === (v.in as number[])[1]) say(where, "the two ends of in must differ");
  };
  const limits = (where: string, o: Record<string, unknown>) => {
    for (const k of ["min", "max"]) if (k in o && !isNumber(o[k])) say(`${where}.${k}`, "must be a number");
    if (isNumber(o.min) && isNumber(o.max) && o.min > o.max) say(where, "min must not be greater than max");
  };

  let count = 0;
  const condition = (where: string, c: unknown, depth: number): void => {
    if (!isObject(c)) return say(where, "must be a condition");
    if (++count > LIMITS.conditions) {
      if (count === LIMITS.conditions + 1) say(where, `a rule holds up to ${LIMITS.conditions} conditions`);
      return;
    }
    if (depth > LIMITS.depth) return say(where, `conditions nest up to ${LIMITS.depth} deep`);
    if ("time" in c) {
      only(where, c, ["time"]);
      if (!isObject(c.time)) return say(`${where}.time`, "must be { from, to } as times of day");
      only(`${where}.time`, c.time, ["from", "to", "days"]);
      clock(`${where}.time.from`, c.time.from);
      clock(`${where}.time.to`, c.time.to);
      if (c.time.from === c.time.to) say(`${where}.time`, "from and to must differ");
      return days(`${where}.time.days`, c.time.days);
    }
    if (c.for !== undefined) seconds(`${where}.for`, c.for, LIMITS.forSeconds);
    const group = ["all", "any", "not"].filter((k) => k in c);
    if (group.length) {
      if (group.length > 1) return say(where, "use only one of all, any or not");
      only(where, c, [group[0], "for"]);
      if (group[0] === "not") return condition(`${where}.not`, c.not, depth + 1);
      const list = c[group[0]];
      if (!Array.isArray(list) || !list.length) return say(where, `${group[0]} needs a list of conditions`);
      return list.forEach((inner, i) => condition(`${where}.${group[0]}[${i}]`, inner, depth + 1));
    }
    only(where, c, ["key", "device", "for", ...COMPARES]);
    ref(where, c);
    const compares = COMPARES.filter((k) => k in c);
    if (compares.length !== 1) return say(where, `use exactly one of ${COMPARES.join(", ")}`);
    const how = compares[0];
    if (how === "between") {
      const pair = c.between;
      if (!Array.isArray(pair) || pair.length !== 2) {
        return say(where, "between takes a low and a high value");
      }
      return pair.forEach((p, i) => operand(`${where}.between[${i}]`, p));
    }
    operand(`${where}.${how}`, c[how]);
    if (how !== "is" && how !== "is_not" && typeof c[how] === "boolean") {
      say(`${where}.${how}`, "compares numbers, not true or false");
    }
  };

  const trigger = (where: string, t: unknown): void => {
    if (!isObject(t)) return say(where, "must be a trigger");
    if ("holds" in t) {
      only(where, t, ["holds", "for"]);
      if (t.for !== undefined) seconds(`${where}.for`, t.for, LIMITS.forSeconds);
      return condition(`${where}.holds`, t.holds, 1);
    }
    if ("at" in t) {
      only(where, t, ["at", "days"]);
      clock(`${where}.at`, t.at);
      return days(`${where}.days`, t.days);
    }
    const kinds = ["rises_past", "falls_past", "becomes", "changes", "before", "after"].filter((k) => k in t);
    only(where, t, ["key", "device", "range", "within", ...kinds.slice(0, 1)]);
    if (kinds.length !== 1) {
      return say(
        where,
        "use exactly one of rises_past, falls_past, becomes, changes, before, after, holds or at",
      );
    }
    ref(where, t, true);
    const kind = kinds[0];
    if ((kind === "rises_past" || kind === "falls_past") && !isNumber(t[kind])) {
      say(`${where}.${kind}`, "must be a number");
    }
    if (kind === "becomes" && !isValue(t.becomes)) {
      say(`${where}.becomes`, "must be a number, text, true or false");
    }
    if (kind === "changes" && t.changes !== true) say(`${where}.changes`, "must be true");
    if (kind === "before" || kind === "after") {
      const n = t[kind];
      if (!isNumber(n) || n < 0 || n > LIMITS.leadSeconds) {
        say(`${where}.${kind}`, `must be a number of seconds from 0 to ${LIMITS.leadSeconds}`);
      }
    }
    if (t.within !== undefined) {
      if (kind !== "rises_past" && kind !== "falls_past") {
        say(`${where}.within`, "goes with rises_past or falls_past");
      } else if (!isNumber(t.within) || t.within <= 0) say(`${where}.within`, "must be a number above 0");
    }
  };

  /** `within` says what this step is part of: steps done together, or one side of an if. */
  const step = (where: string, s: unknown, within: "" | "together" | "if" = ""): void => {
    if (!isObject(s)) return say(where, "must be a step");
    const inside = within === "together";
    if ("wait" in s) {
      only(where, s, ["wait"]);
      if (inside) say(where, "a wait cannot be one of the steps done together");
      return seconds(`${where}.wait`, s.wait, LIMITS.waitSeconds);
    }
    if ("wait_until" in s) {
      only(where, s, ["wait_until", "timeout"]);
      if (inside) say(where, "a wait cannot be one of the steps done together");
      seconds(`${where}.timeout`, s.timeout, LIMITS.waitSeconds);
      return condition(`${where}.wait_until`, s.wait_until, 1);
    }
    if ("save" in s || "restore" in s) {
      const saving = "save" in s;
      only(where, s, saving ? ["save", "as"] : ["restore", "saved_as", "over"]);
      if (inside) return say(where, "save and restore cannot be among the steps done together");
      const list = saving ? s.save : s.restore, name = saving ? s.as : s.saved_as;
      if (!Array.isArray(list) || !list.length || list.length > LIMITS.ranged) {
        say(`${where}.${saving ? "save" : "restore"}`, `must be a list of 1 to ${LIMITS.ranged} values`);
      } else list.forEach((v, i) => refOnly(`${where}.${saving ? "save" : "restore"}[${i}]`, v, true));
      if (typeof name !== "string" || !GROUP.test(name)) {
        say(
          `${where}.${saving ? "as" : "saved_as"}`,
          "must be a name in lowercase letters, numbers and dashes, up to 40",
        );
      }
      if (!saving && s.over !== undefined) seconds(`${where}.over`, s.over, LIMITS.overSeconds);
      return;
    }
    if ("then" in s || "else" in s) {
      only(where, s, ["if", "then", "else"]);
      if (inside) return say(where, "an if cannot be one of the steps done together");
      if (within === "if") return say(where, "an if cannot be inside another if");
      condition(`${where}.if`, s.if, 1);
      for (const side of ["then", "else"]) {
        if (side === "else" && s.else === undefined) continue;
        const list = s[side];
        if (!Array.isArray(list) || !list.length || list.length > LIMITS.steps) {
          say(`${where}.${side}`, `must be a list of 1 to ${LIMITS.steps} steps`);
        } else list.forEach((x, i) => step(`${where}.${side}[${i}]`, x, "if"));
      }
      return;
    }
    if ("together" in s) {
      only(where, s, ["together"]);
      if (inside) return say(where, "steps done together cannot hold more steps done together");
      if (!Array.isArray(s.together) || s.together.length < 2 || s.together.length > LIMITS.ranged) {
        return say(`${where}.together`, `must be a list of 2 to ${LIMITS.ranged} steps`);
      }
      return s.together.forEach((x, i) => step(`${where}.together[${i}]`, x, "together"));
    }
    only(where, s, [
      "key",
      "device",
      "range",
      "value",
      "from",
      "scale",
      "add",
      "multiply",
      "toggle",
      "min",
      "max",
      "over",
    ]);
    // A range on a step done together with others would be a list inside a list. It is written out, or the
    // step stands alone.
    ref(where, s, !inside);
    const does = ["value", "from", "add", "multiply", "toggle"].filter((k) => k in s);
    if (does.length > 1) return say(where, "use only one of value, from, add, multiply or toggle");
    if ("toggle" in s && s.toggle !== true) say(`${where}.toggle`, "must be true");
    if ("value" in s && !isValue(s.value)) say(`${where}.value`, "must be a number, text, true or false");
    // What it copies from may use the same parts in braces: each value copied from the one that matches it.
    if ("from" in s) refOnly(`${where}.from`, s.from, false, isObject(s.range) ? Object.keys(s.range) : []);
    for (const k of ["add", "multiply"]) {
      if (k in s && !isNumber(s[k])) say(`${where}.${k}`, "must be a number");
    }
    limits(where, s);
    const numeric = does.length > 0 && does[0] !== "toggle" &&
      !(does[0] === "value" && typeof s.value !== "number");
    if (("min" in s || "max" in s) && !numeric) say(where, "min and max go with a number");
    if ("scale" in s) {
      if (!("from" in s)) say(where, "scale goes with from");
      scale(`${where}.scale`, s.scale);
    }
    if ("over" in s) {
      seconds(`${where}.over`, s.over, LIMITS.overSeconds);
      if (!numeric) say(where, "over goes with a number");
    }
  };
  const steps = (where: string, list: unknown) => {
    if (!Array.isArray(list) || !list.length || list.length > LIMITS.steps) {
      return say(where, `must be a list of 1 to ${LIMITS.steps} steps`);
    }
    list.forEach((x, i) => step(`${where}[${i}]`, x));
  };

  if (!isObject(candidate)) return { ok: false, problems: ["(root): a rule is a JSON object"] };
  const r = candidate;
  const form = "link" in r ? "link" : "follow" in r ? "follow" : "while" in r ? "while" : "when";
  const shared = ["kind", "name", "note", "group", "for_each"];
  if (r.for_each !== undefined) {
    if (!isObject(r.for_each) || !each.length) {
      say("for_each", "must be { name: { from, to } } or { name: [numbers] }");
    } else {
      let copies = 1;
      const text = JSON.stringify({ ...r, for_each: undefined });
      for (const [name, span] of Object.entries(r.for_each)) {
        if (!/^[a-z][a-z0-9_]{0,23}$/.test(name)) {
          say("for_each", `${name} must be a short name in lowercase`);
        } else if (!text.includes(`{${name}}`)) {
          say(`for_each.${name}`, `no key uses {${name}}, so every copy would be the same`);
        }
        copies *= spanCount(`for_each.${name}`, span);
      }
      if (copies > LIMITS.copies) say("for_each", `makes ${copies} copies; the most is ${LIMITS.copies}`);
    }
  }
  only(
    "(root)",
    r,
    form === "link"
      ? [...shared, "if", "link", "relative"]
      : form === "follow"
      ? [...shared, "if", "follow", "set", "scale", "min", "max"]
      : form === "while"
      ? [...shared, "while", "hold", "do", "otherwise", "mode", "cancel_when"]
      : [...shared, "if", "when", "do", "mode", "cancel_when"],
  );
  if (r.kind !== "automation") say("kind", 'must be "automation"');
  if (typeof r.name !== "string" || !r.name.trim() || r.name.length > LIMITS.name) {
    say("name", `must be 1 to ${LIMITS.name} characters`);
  }
  if (r.note !== undefined && (typeof r.note !== "string" || r.note.length > LIMITS.note)) {
    say("note", `must be text, up to ${LIMITS.note} characters`);
  }
  if (r.group !== undefined && (typeof r.group !== "string" || !GROUP.test(r.group))) {
    say("group", "must be lower-case letters, numbers and dashes, up to 40");
  }
  if (r.if !== undefined) condition("if", r.if, 1);
  if (form === "link") {
    if (r.relative !== undefined && r.relative !== true) say("relative", "must be true");
    // One name with a range is already several values, so a link may be written as a single one.
    const several = Array.isArray(r.link) && r.link.some((v) => isObject(v) && v.range !== undefined);
    if (!Array.isArray(r.link) || r.link.length < (several ? 1 : 2) || r.link.length > LIMITS.linked) {
      say("link", `must be a list of 2 to ${LIMITS.linked} values`);
    } else {
      r.link.forEach((v, i) => refOnly(`link[${i}]`, v, true));
      const seen = new Set<string>();
      for (const v of r.link) {
        if (!isObject(v)) continue;
        const one = `${v.device ?? ""}\n${v.key}\n${JSON.stringify(v.range ?? null)}`;
        if (seen.has(one)) say("link", `${v.key} is listed more than once`);
        seen.add(one);
      }
    }
  } else if (form === "follow") {
    refOnly("follow", r.follow);
    refOnly("set", r.set);
    if (r.scale !== undefined) scale("scale", r.scale);
    limits("(root)", r);
  } else {
    if (form === "while") {
      condition("while", r.while, 1);
      if (r.hold !== undefined) seconds("hold", r.hold, LIMITS.forSeconds);
    } else if (r.when !== undefined) {
      if (!Array.isArray(r.when) || r.when.length > LIMITS.triggers) {
        say("when", `must be a list of up to ${LIMITS.triggers} triggers`);
      } else r.when.forEach((t, i) => trigger(`when[${i}]`, t));
    }
    steps("do", r.do);
    if (r.otherwise !== undefined) steps("otherwise", r.otherwise);
    if (r.cancel_when !== undefined) condition("cancel_when", r.cancel_when, 1);
    if (r.mode !== undefined && !["single", "restart", "queue"].includes(r.mode as string)) {
      say("mode", "must be single, restart or queue");
    }
  }
  return problems.length ? { ok: false, problems } : { ok: true, rule: candidate as unknown as Rule };
}

/** The names a rule saves under or restores from, each once. */
export function savedNames(rule: Rule): string[] {
  const names = new Set<string>();
  const walk = (steps: Step[] | undefined) => {
    for (const s of steps ?? []) {
      if ("save" in s) names.add(s.as);
      else if ("restore" in s) names.add(s.saved_as);
      else if ("then" in s) (walk(s.then), walk(s.else));
    }
  };
  walk(rule.do);
  walk(rule.otherwise);
  return [...names];
}
