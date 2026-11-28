// The simulated plan: an order of eight items that lives in memory, and a place in it.
//
// It is the smallest driver that offers the `plan` capability, and the one tests use, so that nothing
// which follows a plan depends on a planning service being reachable. It keeps its own place in the
// order: Next, Back and Start over move it. Value names come from capabilities/plan.json.

import manifest from "./plugin.json" with { type: "json" };
import { type CommandOutcome, runPlugin } from "../../sdk/plugin.ts";
import type { Values } from "../../contract/types.ts";

interface Item {
  title: string;
  kind: "song" | "header" | "media" | "item";
  key?: string;
  /** Seconds. */
  length: number;
}

const TITLE = "Sunday morning";
const ITEMS: Item[] = [
  { title: "Welcome", kind: "item", length: 120 },
  { title: "Songs", kind: "header", length: 0 },
  { title: "First song", kind: "song", key: "G", length: 270 },
  { title: "Second song", kind: "song", key: "D", length: 300 },
  { title: "Announcements video", kind: "media", length: 150 },
  { title: "Talk", kind: "item", length: 1800 },
  { title: "Closing song", kind: "song", key: "E", length: 240 },
  { title: "Dismissal", kind: "item", length: 60 },
];

/** The next Sunday at ten in the morning, by this computer's clock. */
function nextStart(from: Date): string {
  const at = new Date(from);
  at.setDate(at.getDate() + ((7 - at.getDay()) % 7 || 7));
  at.setHours(10, 0, 0, 0);
  return at.toISOString();
}

const read = new Date().toISOString();
const starts = nextStart(new Date());
/** 0 before the first item, 1 to ITEMS.length while one is on, one more than that after the last. */
let place = 0;
let started = "";

function state(): Values {
  const on = ITEMS[place - 1], after = ITEMS[place];
  return {
    "plan/next/title": TITLE,
    "plan/next/starts": starts,
    "plan/updated": read,
    "plan/now/running": !!on,
    "plan/now/by": "button",
    "plan/now/items": ITEMS.length,
    "plan/now/item/number": on ? place : 0,
    "plan/now/item/title": on?.title ?? "",
    "plan/now/item/kind": on?.kind ?? "",
    "plan/now/item/key": on?.key ?? "",
    "plan/now/item/length": on?.length ?? 0,
    "plan/now/item/started": on ? started : "",
    "plan/now/next/title": after?.title ?? "",
    "plan/now/next/kind": after?.kind ?? "",
  };
}

const MOVES: Record<string, () => number> = {
  "plan/now/advance": () => Math.min(place + 1, ITEMS.length + 1),
  "plan/now/back": () => Math.max(place - 1, 0),
  "plan/now/restart": () => 0,
};

const link = runPlugin(manifest, {
  start() {},
  fullState: state,
  command(set): CommandOutcome {
    const out: CommandOutcome = { values: {}, errors: {} };
    const before = state();
    for (const [key, wanted] of Object.entries(set)) {
      const move = MOVES[key];
      if (move && wanted === true) {
        const to = move();
        if (to !== place) started = new Date().toISOString();
        place = to;
        out.values[key] = true;
      } else if (move) {
        out.errors[key] = { code: "invalid", message: "send true to do this" };
      } else if (key in before) {
        out.errors[key] = { code: "read_only", message: `${key} cannot be set` };
      } else {
        out.errors[key] = { code: "unknown_key", message: `${key} does not exist on this plan` };
      }
    }
    // What moving the place changed is reported like any change at a device.
    const after = state();
    const changed = Object.fromEntries(Object.entries(after).filter(([key, value]) => before[key] !== value));
    if (Object.keys(changed).length) link.changed(changed);
    return out;
  },
});
