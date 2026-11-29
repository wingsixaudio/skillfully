// The simulated plan: an order of nine items that lives in memory, and a place in it.
//
// It is the smallest driver that offers the `plan` capability, and the one tests use, so that nothing
// which follows a plan depends on a planning service being reachable. It keeps its own place in the
// order: Next, Back and Start over move it. Value names come from capabilities/plan.json.

import manifest from "./plugin.json" with { type: "json" };
import { type CommandOutcome, runPlugin } from "../../sdk/plugin.ts";
import type { Row, Values } from "../../contract/types.ts";

interface Item {
  title: string;
  kind: "song" | "header" | "media" | "item";
  key?: string;
  /** Seconds. */
  length: number;
  part?: "before" | "after";
  /** What happens in it, for the people running it. */
  note?: string;
  /** Beats a minute, and the meter, for a song. */
  tempo?: number;
  meter?: string;
}
interface Time {
  kind: "rehearsal" | "service" | "other";
  name: string;
  starts: string;
  ends: string;
}

const TITLE = "Sunday morning";
const ITEMS: Item[] = [
  {
    title: "Doors open",
    kind: "item",
    length: 600,
    part: "before",
    note: "Walk-in music at a low level. House lights at full.",
  },
  {
    title: "Welcome",
    kind: "item",
    length: 120,
    note: "Host on the handheld. Bring the walk-in music down first.",
  },
  { title: "Songs", kind: "header", length: 0 },
  {
    title: "First song",
    kind: "song",
    key: "G",
    length: 270,
    tempo: 118,
    meter: "4/4",
    note: "Starts as the welcome ends, with no gap.",
  },
  { title: "Second song", kind: "song", key: "D", length: 300, tempo: 72, meter: "6/8" },
  {
    title: "Announcements video",
    kind: "media",
    length: 150,
    note: "Video sound from the computer. Band leaves the stage.",
  },
  {
    title: "Talk",
    kind: "item",
    length: 1800,
    note: "Speaker on the headset. Keys play softly under the last two minutes.",
  },
  { title: "Closing song", kind: "song", key: "E", length: 240, tempo: 96, meter: "4/4" },
  { title: "Dismissal", kind: "item", length: 60, part: "after", note: "Walk-out music. House lights up." },
];

/** The whole order as a list. It is made once: the same list is the same thing each time it is told. */
const ORDER: Row[] = ITEMS.map((item, i) => ({
  number: i + 1,
  title: item.title,
  kind: item.kind,
  length: item.length,
  part: item.part ?? "during",
  key: item.key ?? "",
  description: item.note ?? "",
  tempo: item.tempo ?? 0,
  meter: item.meter ?? "",
}));
/** Who is on. Made-up names: one person doing two things, and one who has not answered. */
const PEOPLE: Row[] = [
  { name: "Ada Okafor", team: "Band", position: "Vocals", status: "confirmed", person: "101" },
  { name: "Ada Okafor", team: "Band", position: "Acoustic guitar", status: "confirmed", person: "101" },
  { name: "Ben Ruiz", team: "Band", position: "Drums", status: "confirmed", person: "102" },
  { name: "Chloe Tan", team: "Band", position: "Keys", status: "unconfirmed", person: "103" },
  { name: "Dev Patel", team: "Production", position: "Sound", status: "confirmed", person: "104" },
  { name: "Eli Stone", team: "Production", position: "Slides", status: "declined", person: "105" },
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
const from = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * 3_600_000).toISOString();
// A rehearsal three evenings before, a run-through that morning, and the service itself.
const TIMES: Time[] = [
  { kind: "rehearsal", name: "Rehearsal", starts: from(starts, -63), ends: from(starts, -61) },
  { kind: "other", name: "Run-through", starts: from(starts, -2), ends: from(starts, -1) },
  { kind: "service", name: "", starts, ends: from(starts, 1.25) },
];
/** 0 before the first item, 1 to ITEMS.length while one is on, one more than that after the last. */
let place = 0;
let started = "";

function state(): Values {
  const on = ITEMS[place - 1], after = ITEMS[place];
  const now = Date.now();
  const next = TIMES.find((t) => Date.parse(t.starts) > now);
  const under = TIMES.find((t) => Date.parse(t.starts) <= now && now < Date.parse(t.ends));
  return {
    "plan/time/next/starts": next?.starts ?? "",
    "plan/time/next/ends": next?.ends ?? "",
    "plan/time/next/kind": next?.kind ?? "",
    "plan/time/next/name": next?.name ?? "",
    "plan/time/now/kind": under?.kind ?? "",
    "plan/time/now/name": under?.name ?? "",
    "plan/time/now/ends": under?.ends ?? "",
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
    "plan/now/item/part": on ? (on.part ?? "during") : "",
    "plan/now/item/description": on?.note ?? "",
    "plan/now/item/tempo": on?.tempo ?? 0,
    "plan/now/item/meter": on?.meter ?? "",
    "plan/now/next/title": after?.title ?? "",
    "plan/now/next/kind": after?.kind ?? "",
    "plan/now/next/description": after?.note ?? "",
    "plan/items": ORDER,
    "plan/people": PEOPLE,
  };
}

const MOVES: Partial<Record<string, () => number>> = {
  "plan/now/advance": () => Math.min(place + 1, ITEMS.length + 1),
  "plan/now/back": () => Math.max(place - 1, 0),
  "plan/now/restart": () => 0,
};

let told: Values = {};
/** Tell the hub what is different from what it was last told. */
function tell(): void {
  const now = state();
  const changed = Object.fromEntries(Object.entries(now).filter(([key, value]) => told[key] !== value));
  told = now;
  if (Object.keys(changed).length) link.changed(changed);
}

const link = runPlugin(manifest, {
  start() {
    // A time starts or ends by the clock, with nobody pressing anything.
    setInterval(tell, 1000);
  },
  fullState: () => (told = state()),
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
    tell();
    return out;
  },
});
