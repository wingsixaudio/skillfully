// What `save` steps have kept, by the name each was saved under, and what `restore` steps put back.
//
// A saved set is a list of values with what each one held. A save step writes the values it lists and no
// others, so two rules, or two copies of one rule, can save under one name without undoing each other. A
// value the hub could not vouch for when it was saved is taken out of the set: putting back a guess would
// be worse than leaving a value where it is.
//
// Sets are kept in the hub's database, so they are still there after a restart.

import type { Value } from "../../contract/mod.ts";
import type { Kept } from "../kept.ts";
import type { At } from "./evaluate.ts";

/** Where saved sets are kept, by name. */
const SAVED = "automations.saved.";

export interface SavedValue {
  device: string;
  key: string;
  value: Value;
}
export interface SavedSet {
  name: string;
  /** When a rule last saved under this name, and which rule. Sets saved before this was recorded have neither. */
  at?: string;
  by?: string;
  values: SavedValue[];
}

const place = (at: { device: string; key: string }) => `${at.device}\n${at.key}`;

export class Saved {
  constructor(private kept: Kept) {}

  /** The set saved under a name, or nothing when there is none that can be read. */
  get(name: string): SavedSet | undefined {
    const text = this.kept.get(SAVED + name);
    if (text === undefined) return undefined;
    try {
      const read = JSON.parse(text);
      // The first hubs that could save kept the list by itself.
      const set = Array.isArray(read) ? { values: read } : read;
      if (!set || !Array.isArray(set.values)) return undefined;
      return {
        name,
        ...(typeof set.at === "string" ? { at: set.at } : {}),
        ...(typeof set.by === "string" ? { by: set.by } : {}),
        values: set.values.filter((v: SavedValue) =>
          v && typeof v.device === "string" && typeof v.key === "string" && v.value !== undefined
        ),
      };
    } catch {
      return undefined;
    }
  }

  /**
   * Save these values under a name. Each value listed takes its place in the set, or leaves it when what
   * it holds is not known. Values the step does not list stay as they were. Says how many were saved.
   */
  put(name: string, listed: { at: At; value: Value | undefined }[], by: string, when: Date): number {
    const known = listed.filter((l) => l.value !== undefined);
    if (!known.length) return 0;
    const now = new Set(listed.map((l) => place(l.at)));
    const values = [
      ...(this.get(name)?.values ?? []).filter((v) => !now.has(place(v))),
      ...known.map((l) => ({ device: l.at.device, key: l.at.key, value: l.value as Value })),
    ];
    this.kept.set(SAVED + name, JSON.stringify({ at: when.toISOString(), by, values }));
    return known.length;
  }

  /** Of these values, the ones saved under a name, each with what was saved. */
  of(name: string, of: At[]): { at: At; value: Value }[] {
    const by = new Map((this.get(name)?.values ?? []).map((v) => [place(v), v.value]));
    return of.flatMap((at) => {
      const value = by.get(place(at));
      return value === undefined ? [] : [{ at, value }];
    });
  }

  has(name: string): boolean {
    return this.kept.get(SAVED + name) !== undefined;
  }

  /** Every set, by name. One that cannot be read is listed with no values, so that it can be removed. */
  all(): SavedSet[] {
    return this.kept.names(SAVED).map((full) => {
      const name = full.slice(SAVED.length);
      return this.get(name) ?? { name, values: [] };
    });
  }

  remove(name: string): boolean {
    return this.kept.remove(SAVED + name);
  }
}
