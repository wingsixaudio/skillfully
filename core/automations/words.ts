// A rule as a sentence.
//
// Whoever approves a rule reads this, not the JSON. It says what sets the rule off, what has to hold, and
// what it then does, with every value named the way people know it.

import type { Value } from "../../contract/mod.ts";
import type { Compiled, CStep, CTrigger } from "./compile.ts";
import type { At, CCond, COperand } from "./evaluate.ts";

/** What people call a value. */
export type Namer = (at: At) => string;

export const shown = (v: Value): string =>
  typeof v === "boolean" ? (v ? "on" : "off") : typeof v === "string" ? `"${v}"` : String(v);
const seconds = (n: number): string => (n === 1 ? "1 second" : `${n} seconds`);
/** A length of time in the largest unit that says it exactly: 360 is 6 minutes, 90 is 90 seconds. */
function span(n: number): string {
  for (
    const [size, one, many] of [[86400, "day", "days"], [3600, "hour", "hours"], [
      60,
      "minute",
      "minutes",
    ]] as const
  ) {
    if (n >= size && n % size === 0) return `${n / size} ${n / size === 1 ? one : many}`;
  }
  return seconds(n);
}
const HOW: Record<string, string> = {
  is: "is",
  is_not: "is not",
  ">": "is above",
  ">=": "is at least",
  "<": "is below",
  "<=": "is at most",
};

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const onDays = (days?: number[]) =>
  !days || days.length === 7 ? "" : ` on ${days.map((d) => DAY_NAMES[d]).join(", ")}`;
const scaled = (x?: { in: [number, number]; out: [number, number] }) =>
  x ? `, scaled from ${x.in[0]} to ${x.in[1]} onto ${x.out[0]} to ${x.out[1]}` : "";

export function conditionWords(c: CCond, name: Namer): string {
  if (c.how === "time") return `the time is from ${clock(c.from)} to ${clock(c.to)}${onDays(c.days)}`;
  const held = c.for !== undefined ? ` for ${seconds(c.for)}` : "";
  if (c.how === "all" || c.how === "any") {
    const parts = c.of.map((inner) => conditionWords(inner, name));
    const joined = parts.join(c.how === "all" ? " and " : " or ");
    return (c.of.length > 1 && (held || c.how === "any") ? `(${joined})` : joined) + held;
  }
  if (c.how === "not") return `not (${conditionWords(c.of, name)})${held}`;
  const o = (x: COperand) => ("at" in x ? name(x.at) : shown(x.value));
  if (c.how === "between") return `${name(c.at)} is from ${o(c.with[0])} to ${o(c.with[1])}${held}`;
  return `${name(c.at)} ${HOW[c.how]} ${o(c.with[0])}${held}`;
}

export function triggerWords(t: CTrigger, name: Namer): string {
  switch (t.how) {
    case "rises":
    case "falls": {
      const near = t.within !== undefined ? `, landing within ${t.within} of it` : "";
      return `${name(t.at)} ${t.how === "rises" ? "rises" : "falls"} past ${t.mark}${near}`;
    }
    case "becomes":
      return `${name(t.at)} becomes ${shown(t.value)}`;
    case "changes":
      return `${name(t.at)} changes`;
    case "at":
      return `the clock reaches ${clock(t.minute)}${onDays(t.days)}`;
    case "time":
      return t.offset === 0
        ? `it is the time of ${name(t.at)}`
        : `it is ${span(Math.abs(t.offset))} ${t.offset < 0 ? "before" : "after"} ${name(t.at)}`;
    default:
      return conditionWords(t.cond, name) + (t.for !== undefined ? ` for ${seconds(t.for)}` : "");
  }
}

export function stepWords(s: CStep, name: Namer): string {
  if ("wait" in s) return `wait ${seconds(s.wait)}`;
  if ("save" in s || "restore" in s) {
    const names = [...new Set(("save" in s ? s.save : s.restore).map(name))];
    const what = names.length > 3
      ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
      : names.join(", ");
    return "save" in s
      ? `save ${what} as "${s.as}"`
      : `restore ${what} from "${s.as}"` + (s.over !== undefined ? ` over ${seconds(s.over)}` : "");
  }
  if ("until" in s) return `wait until ${conditionWords(s.until, name)} (up to ${seconds(s.timeout)})`;
  if ("branch" in s) {
    const side = (steps: CStep[]) => steps.map((x) => stepWords(x, name)).join(", then ");
    return `if ${conditionWords(s.branch, name)} (${side(s.then)})` +
      (s.else.length ? ` otherwise (${side(s.else)})` : "");
  }
  if ("together" in s) {
    // Written out from one name with a range, they are said once, by that name. Otherwise each is said.
    if (s.of) return stepWords(s.together[0], name);
    const each = s.together.map((x) => stepWords(x, name));
    return `at once: ${each.slice(0, -1).join(", ")} and ${each.at(-1)}`;
  }
  if (s.does === "press") return `press ${name(s.at)}`;
  if (s.does === "toggle") return `toggle ${name(s.at)}`;
  const limits = [
    ...(s.min !== undefined ? [`at least ${s.min}`] : []),
    ...(s.max !== undefined ? [`at most ${s.max}`] : []),
  ];
  const limit = limits.length ? ` (${limits.join(", ")})` : "";
  const over = s.over !== undefined ? ` over ${seconds(s.over)}` : "";
  switch (s.does) {
    case "set":
      return `${over ? "fade" : "set"} ${name(s.at)} to ${shown(s.value)}${limit}${over}`;
    case "from":
      return `copy ${name(s.from)} into ${name(s.at)}${scaled(s.scale)}${limit}${over}`;
    case "add":
      return (s.by < 0 ? `take ${-s.by} from ${name(s.at)}` : `add ${s.by} to ${name(s.at)}`) + limit + over;
    default:
      return `multiply ${name(s.at)} by ${s.by}${limit}${over}`;
  }
}

/** What a rule is copied for, before its sentence: "For each bus 1 to 16". Nothing when it is one rule. */
export function eachWords(each?: Record<string, { from: number; to: number } | number[]>): string {
  const spans = Object.entries(each ?? {}).map(([name, span]) =>
    `each ${name} ${Array.isArray(span) ? span.join(", ") : `${span.from} to ${span.to}`}`
  );
  return spans.length ? `For ${spans.join(" and ")}: ` : "";
}

/** The whole rule as a sentence, in whichever of its four forms it is written. */
export function sentence(c: Compiled, name: Namer): string {
  const list = (steps: CStep[]) => steps.map((s) => stepWords(s, name)).join(", then ");
  if (c.link) {
    // Every one of them is in what the rule can set, listed beside this. Here, enough to know the rule by.
    // Values written out from one name with a range are said once, by that name.
    const names = [...new Set(c.link.map(name))];
    if (c.relative) {
      const which = names.length > 3
        ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
        : names.length > 1
        ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
        : `${names[0]} (${c.link.length} values)`;
      return `${which} move together: changing any one moves the ${
        c.link.length === 2 ? "other" : "others"
      } by the same amount` + (c.cond ? `, while ${conditionWords(c.cond, name)}` : "") + ".";
    }
    if (names.length === 1) {
      return `${names[0]} are linked (${c.link.length} values): changing any one sets the others to match` +
        (c.cond ? `, while ${conditionWords(c.cond, name)}` : "") + ".";
    }
    const shown = names.slice(0, 3);
    const more = names.length - shown.length;
    const all = more > 0
      ? `${shown.join(", ")} and ${more} more`
      : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
    return `${all} are linked: changing any one sets the ${
      c.link.length === 2 ? "other" : "others"
    } to match` +
      (c.cond ? `, while ${conditionWords(c.cond, name)}` : "") + ".";
  }
  if (c.follow) {
    const limits = [
      ...(c.follow.min !== undefined ? [`at least ${c.follow.min}`] : []),
      ...(c.follow.max !== undefined ? [`at most ${c.follow.max}`] : []),
    ];
    return `${name(c.follow.to)} follows ${name(c.follow.from)}${scaled(c.follow.scale)}` +
      (limits.length ? ` (${limits.join(", ")})` : "") +
      (c.cond ? `, while ${conditionWords(c.cond, name)}` : "") + ".";
  }
  const stops = c.cancel ? ` It stops if ${conditionWords(c.cancel, name)}.` : "";
  if (c.during) {
    const ends = c.hold !== undefined ? `When that has ended for ${seconds(c.hold)}` : "When that ends";
    return `As soon as ${conditionWords(c.during, name)}: ${list(c.steps)}.` +
      (c.otherwise.length ? ` ${ends}: ${list(c.otherwise)}.` : "") + stops;
  }
  // Triggers written out from one name with a range read the same, and are said once, as any of them.
  const said = [
    ...new Set(
      c.triggers.map((t) =>
        ("at" in t && t.at.of && t.at.of.count > 1 ? "any of " : "") + triggerWords(t, name)
      ),
    ),
  ];
  const when = said.length ? "When " + said.join(", or when ") : "When it is run";
  const cond = c.cond ? `, if ${conditionWords(c.cond, name)}` : "";
  return `${when}${cond}: ${list(c.steps)}.${stops}`;
}

/**
 * The same words as the sentence, in parts, for a page that shows a rule one line to each thing: what sets it
 * off, what has to hold, and each step it takes. A rule that keeps one value with another (follow or link)
 * is one line, `whole`, as its sentence has it.
 */
export interface RuleParts {
  /** What it is copied for: "For each bus 1 to 16". */
  each?: string;
  /** What sets it off, one line to each. Empty for a rule that runs only when it is run. */
  when: string[];
  /** It acts as soon as this holds, and again when it stops holding, instead of when something happens. */
  during?: string;
  /** What has to hold when it is set off. */
  only_if?: string;
  /** What it does, one line to each step, in order. */
  steps: string[];
  /** What it does when what it acts during stops holding. */
  otherwise: string[];
  /** What stops a run that is under way. */
  stops?: string;
  /** A rule that keeps one value with another, in one line. */
  whole?: string;
}

export function parts(
  c: Compiled,
  name: Namer,
  each?: Record<string, { from: number; to: number } | number[]>,
): RuleParts {
  const out: RuleParts = { when: [], steps: [], otherwise: [] };
  const copies = eachWords(each).replace(/: $/, "");
  if (copies) out.each = copies;
  if (c.link || c.follow) {
    out.whole = sentence(c, name);
    return out;
  }
  if (c.cancel) out.stops = conditionWords(c.cancel, name);
  out.steps = c.steps.map((s) => stepWords(s, name));
  if (c.during) {
    out.during = conditionWords(c.during, name) +
      (c.hold !== undefined ? `, and for ${seconds(c.hold)} after it stops` : "");
    out.otherwise = c.otherwise.map((s) => stepWords(s, name));
    return out;
  }
  out.when = [
    ...new Set(
      c.triggers.map((t) =>
        ("at" in t && t.at.of && t.at.of.count > 1 ? "any of " : "") + triggerWords(t, name)
      ),
    ),
  ];
  if (c.cond) out.only_if = conditionWords(c.cond, name);
  return out;
}
