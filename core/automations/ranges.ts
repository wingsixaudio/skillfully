// One name standing for many values.
//
// A name with a range, `console/input/{input}/mute` with `{ input: { from: 1, to: 8 } }`, is a short way of
// writing eight names. This file writes them out. What comes back is a rule with no ranges in it, exactly
// the rule someone would have had to type, so nothing after this needs to know ranges exist: the same
// checks, the same reach worked out for approval, the same engine.
//
//   in a link      each value it stands for is one of the linked values
//   on a trigger   any one of them sets the rule off
//   on a step      the step is done to every one of them at the same moment (`together`)
//
// A step that copies may use the same parts in braces in what it copies from: each value is copied from the
// one that matches it.
//
// What each written-out name came from is remembered beside it, so that a rule is still read back to people
// as "Mute (input 1 to 8)" and not as eight lines.

import { PLACE, type Ref, type Rule, type Span, type Step, type Trigger } from "./format.ts";

/** Where a written-out value came from: the name with its parts in braces, and what they stood for. */
export interface Ranged {
  device?: string;
  key: string;
  range: Record<string, Span>;
  /** How many values the name stands for. */
  count: number;
  /** The parts that for_each filled in for this copy of the rule. Said as "each bus" where the whole rule is. */
  each?: string[];
}
/** For each value written out from a range, the range it came from. Keyed by the object, not by its name. */
export type Origins = WeakMap<object, Ranged>;

const numbers = (span: Span): number[] =>
  Array.isArray(span) ? span : Array.from({ length: span.to - span.from + 1 }, (_, i) => span.from + i);

/** Every way of filling in the parts, in the order written: the last part named turns fastest. */
function fillings(range: Record<string, Span>): Record<string, number>[] {
  let out: Record<string, number>[] = [{}];
  for (const [name, span] of Object.entries(range)) {
    out = out.flatMap((sofar) => numbers(span).map((n) => ({ ...sofar, [name]: n })));
  }
  return out;
}
const fill = (key: string, with_: Record<string, number>): string =>
  key.replace(PLACE, (whole, name) => (name in with_ ? String(with_[name]) : whole));

/** Every name a name with a range stands for, in order. A name with no range stands for itself. */
export const namesOf = (ref: Ref): string[] =>
  ref.range ? fillings(ref.range).map((filling) => fill(ref.key, filling)) : [ref.key];

/** A name that for_each filled in: how it was written, and with what. */
const placed = new WeakMap<object, { key: string; with: Record<string, number> }>();
const single = (filling: Record<string, number>): Record<string, Span> =>
  Object.fromEntries(Object.entries(filling).map(([name, n]) => [name, [n]]));

/** The copies for_each makes of a rule: what each fills in, and what it is called. One, when there is none. */
export function copiesOf(rule: Rule): { label: string; filling: Record<string, number> }[] {
  if (!rule.for_each) return [{ label: "", filling: {} }];
  return fillings(rule.for_each).map((filling) => ({
    label: Object.entries(filling).map(([name, n]) => `${name} ${n}`).join(", "),
    filling,
  }));
}

/** One copy of a rule: every key with the copy's numbers in place of the parts for_each names. */
function copy<T>(node: T, filling: Record<string, number>, origins: Origins): T {
  if (Array.isArray(node)) return node.map((x) => copy(x, filling, origins)) as T;
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) out[k] = k === "range" ? v : copy(v, filling, origins);
  const key = (node as { key?: unknown }).key;
  if (typeof key === "string") {
    const used = Object.fromEntries(Object.entries(filling).filter(([name]) => key.includes(`{${name}}`)));
    if (Object.keys(used).length) {
      out.key = fill(key, used);
      placed.set(out, { key, with: used });
      // With no range of its own it is one value, remembered as the one of each that it is.
      if (!("range" in out)) {
        const device = (node as { device?: string }).device;
        origins.set(out, {
          ...(device ? { device } : {}),
          key,
          range: single(used),
          count: 1,
          each: Object.keys(used),
        });
      }
    }
  }
  return out as T;
}

/** The values one name stands for. A name with no range stands for itself. */
function spread<T extends Ref>(ref: T, origins: Origins): { ref: T; filling: Record<string, number> }[] {
  if (!ref.range) return [{ ref, filling: {} }];
  const all = fillings(ref.range);
  const was = placed.get(ref);
  const from: Ranged = {
    ...(ref.device ? { device: ref.device } : {}),
    key: was ? was.key : ref.key,
    range: was ? { ...ref.range, ...single(was.with) } : ref.range,
    count: all.length,
    ...(was ? { each: Object.keys(was.with) } : {}),
  };
  return all.map((filling) => {
    const { range: _range, ...rest } = ref;
    const one = { ...rest, key: fill(ref.key, filling) } as T;
    origins.set(one, from);
    return { ref: one, filling };
  });
}

/**
 * Write out every range in a rule that has already passed checkRule. A rule with for_each is written out as
 * one of its copies: the one `filling` says, or the first.
 */
export function writeOut(written: Rule, filling?: Record<string, number>): { rule: Rule; origins: Origins } {
  const origins: Origins = new WeakMap();
  const { for_each: _each, ...whole } = written;
  const rule: Rule = written.for_each
    ? copy(whole, filling ?? copiesOf(written)[0].filling, origins)
    : written;
  const step = (s: Step): Step => {
    if ("then" in s) {
      return { ...s, then: s.then.map(step), ...(s.else ? { else: s.else.map(step) } : {}) };
    }
    if ("save" in s) return { ...s, save: s.save.flatMap((m) => spread(m, origins).map((x) => x.ref)) };
    if ("restore" in s) {
      return { ...s, restore: s.restore.flatMap((m) => spread(m, origins).map((x) => x.ref)) };
    }
    if ("wait" in s || "wait_until" in s || "together" in s || !s.range) return s;
    const each = spread(s, origins).map(({ ref, filling }) => {
      if (!ref.from) return ref;
      const from = { ...ref.from, key: fill(ref.from.key, filling) };
      const copied = { ...ref, from };
      const of = origins.get(ref)!;
      origins.set(copied, of);
      // What it is copied from is one of as many, by the same parts.
      if (from.key !== ref.from.key) {
        origins.set(from, {
          ...(ref.from.device ? { device: ref.from.device } : {}),
          key: ref.from.key,
          range: of.range,
          count: of.count,
        });
      }
      return copied;
    });
    const group = { together: each };
    origins.set(group, origins.get(each[0])!);
    return each.length === 1 ? each[0] : group;
  };
  const trigger = (t: Trigger): Trigger[] =>
    "key" in t && t.range ? spread(t, origins).map((x) => x.ref) : [t];
  const out: Rule = { ...rule };
  if (rule.link) out.link = rule.link.flatMap((m) => spread(m, origins).map((x) => x.ref));
  if (rule.when) out.when = rule.when.flatMap(trigger);
  if (rule.do) out.do = rule.do.map(step);
  if (rule.otherwise) out.otherwise = rule.otherwise.map(step);
  return { rule: out, origins };
}
