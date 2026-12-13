// The simulated board: a console that lives in memory.

import manifest from "./plugin.json" with { type: "json" };
import { type CommandOutcome, runPlugin } from "../../sdk/plugin.ts";
import type { CommandError, Value, Values } from "../../contract/types.ts";

// Value names come from capabilities/console.json.
const levelKey = (input: number, bus: number) => `console/input/${input}/bus/${bus}/level`;
const INPUT =
  /^console\/input\/\d+\/(?:(name|color|icon|mute|fader|preamp\/gain|preamp\/phantom)|bus\/\d+\/(level|pan|on)|own\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))$/;
const BUS = /^console\/bus\/\d+\/(?:(name|color|icon|mute|fader)|own\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))$/;
const SECTION = /^console\/section\/([A-Za-z0-9_.-]+)\/[A-Za-z0-9_.-]+\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;
/** The name, label, mute and fader a section has itself, where its sort has them. */
const STRIP = /^console\/section\/([A-Za-z0-9_.-]+)\/[A-Za-z0-9_.-]+\/(name|color|icon|mute|fader)$/;
/** Whether an input or a bus goes to another section, and whether it is in a group. Each is on or off. */
const FEED =
  /^console\/(?:input|bus)\/\d+\/(?:to\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/on|in\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;
/** Where an input's send to a bus is taken. */
const TAP = /^console\/input\/\d+\/bus\/\d+\/tap$/;
/** The first inputs come in through preamps. The rest are fed by something that has none. */
const PREAMPS = 32;
/** How much of a name the board keeps. */
const NAME_MOST = 16;
/**
 * A strip's label has a color and a picture beside its name. This board numbers both, as boards do: eight
 * colors from 1, and seven pictures from 0, which is none. Its notes say what each number is and looks like.
 */
const COLORS = ["1", "2", "3", "4", "5", "6", "7", "8"], ICONS = ["0", "1", "2", "3", "4", "5", "6"];
const LABEL = { color: COLORS[0], icon: ICONS[0] };

const cap = manifest.capabilities.console;
const board = new Map<string, Value>();

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tenths = (v: number) => String(Math.round(v * 10) / 10);

/**
 * A few settings of this board's own, as a real board has hundreds: named its way, held as text, and written
 * its way. Each says what it starts as and how the board would write a value it is given, or null for one it
 * would not take.
 */
type Own = Record<string, { starts: string; written(asked: string): string | null }>;
const number = (lo: number, hi: number) => (v: string) =>
  v.trim() !== "" && Number.isFinite(Number(v)) ? tenths(clamp(Number(v), lo, hi)) : null;
const OWN: Own = {
  "eq/on": { starts: "0", written: (v) => (v === "0" || v === "1" ? v : null) },
  "eq/model": { starts: "STD", written: (v) => (["STD", "VINTAGE"].includes(v) ? v : null) },
  "eq/low-gain": { starts: "0", written: number(-15, 15) },
  "dynamics/on": { starts: "0", written: (v) => (v === "0" || v === "1" ? v : null) },
  "dynamics/threshold": { starts: "0", written: number(-60, 0) },
  "strip/solo-safe": { starts: "0", written: (v) => (v === "0" || v === "1" ? v : null) },
};

/**
 * The sections of this board that are neither inputs nor buses: how many of each sort there are, and what
 * each has. A real board names its own sorts. These are the three most have. A sort with `called` has a
 * name, a mute and a fader of its own, as an input and a bus do: a main and a DCA have, and an effect has
 * not. A sort that is `metered` says how loud it is: a main does, and a DCA, which carries no sound, does not.
 */
const SECTIONS: Record<
  string,
  { count: number; kind: "main" | "group" | "effect"; called?: string; metered?: boolean; own: Own }
> = {
  fx: {
    count: 4,
    kind: "effect",
    own: {
      "model/name": {
        starts: "REVERB",
        written: (v) => (["REVERB", "DELAY", "CHORUS"].includes(v) ? v : null),
      },
      "par/time": { starts: "1.5", written: number(0, 10) },
      "par/mix": { starts: "30", written: number(0, 100) },
    },
  },
  dca: {
    count: 2,
    kind: "group",
    called: "DCA",
    own: { "strip/solo-safe": OWN["strip/solo-safe"] },
  },
  main: { count: 1, kind: "main", called: "Main", metered: true, own: {} },
};

for (let b = 1; b <= cap.buses; b++) {
  const bus = `console/bus/${b}`;
  board.set(`${bus}/name`, `Bus ${b}`);
  for (const [what, starts] of Object.entries(LABEL)) board.set(`${bus}/${what}`, starts);
  board.set(`${bus}/mute`, false);
  board.set(`${bus}/fader`, 0);
  for (const [name, own] of Object.entries(OWN)) board.set(`${bus}/own/${name}`, own.starts);
}
/** Each section of one kind, by the name it has in a value: "main/1". */
const sectionsOf = (kind: string) =>
  Object.entries(SECTIONS).flatMap(([sort, s]) =>
    s.kind === kind ? Array.from({ length: s.count }, (_, n) => `${sort}/${n + 1}`) : []
  );
// A bus can be sent on to a main, and starts out not: a monitor mix is for a stage, not the room.
for (let b = 1; b <= cap.buses; b++) {
  for (const main of sectionsOf("main")) board.set(`console/bus/${b}/to/${main}/on`, false);
}
for (const [sort, section] of Object.entries(SECTIONS)) {
  for (let n = 1; n <= section.count; n++) {
    for (const [name, own] of Object.entries(section.own)) {
      board.set(`console/section/${sort}/${n}/${name}`, own.starts);
    }
    // What kind of thing it is, in the words every board shares, whatever this one calls its sorts.
    board.set(`console/section/${sort}/${n}/kind`, section.kind);
    if (section.called) {
      board.set(`console/section/${sort}/${n}/name`, `${section.called} ${n}`);
      for (const [what, starts] of Object.entries(LABEL)) {
        board.set(`console/section/${sort}/${n}/${what}`, starts);
      }
      board.set(`console/section/${sort}/${n}/mute`, false);
      board.set(`console/section/${sort}/${n}/fader`, 0);
    }
  }
}
for (let i = 1; i <= cap.inputs; i++) {
  const input = `console/input/${i}`;
  board.set(`${input}/name`, `Input ${i}`);
  for (const [what, starts] of Object.entries(LABEL)) board.set(`${input}/${what}`, starts);
  // What feeds it, in the board's words: one of its own sockets, or a stream from a computer.
  board.set(`${input}/source`, i <= PREAMPS ? `Socket ${i}` : `USB ${i - PREAMPS}`);
  board.set(`${input}/mute`, false);
  board.set(`${input}/fader`, cap.fader.min);
  if (i <= PREAMPS) {
    board.set(`${input}/preamp/gain`, cap.preamp.min);
    board.set(`${input}/preamp/phantom`, false);
  }
  for (const [name, own] of Object.entries(OWN)) board.set(`${input}/own/${name}`, own.starts);
  for (let b = 1; b <= cap.buses; b++) {
    board.set(`${input}/bus/${b}/level`, cap.level.min);
    board.set(`${input}/bus/${b}/pan`, 0);
    board.set(`${input}/bus/${b}/on`, true);
    board.set(`${input}/bus/${b}/tap`, "post");
  }
  // Every input goes to the main and is in no control group, until someone says otherwise.
  for (const main of sectionsOf("main")) board.set(`${input}/to/${main}/on`, true);
  for (const group of sectionsOf("group")) board.set(`${input}/in/${group}`, false);
}

/** What the board would hold after being asked for this value, or why it would not take it. */
function settle(
  field: string,
  wanted: Value,
  table: Own = OWN,
  fader: { min: number; max: number } = cap.fader,
): Value | CommandError {
  // A name is text. The board keeps the first 16 characters of it, as a real one keeps only so many.
  if (field === "name") {
    return typeof wanted === "string"
      ? wanted.slice(0, NAME_MOST)
      : { code: "invalid", message: "a name must be text" };
  }
  // A label's color and picture are each one of the numbers this board has for them.
  if (field === "color" || field === "icon") {
    return typeof wanted === "string" && (field === "color" ? COLORS : ICONS).includes(wanted)
      ? wanted
      : { code: "invalid", message: `this board has no such ${field}` };
  }
  if (field === "mute" || field === "on" || field === "preamp/phantom") {
    return typeof wanted === "boolean"
      ? wanted
      : { code: "invalid", message: `${field} must be true or false` };
  }
  if (field === "tap") {
    return typeof wanted === "string" && (cap.taps as string[]).includes(wanted)
      ? wanted
      : { code: "invalid", message: "this board takes a send before or after the fader" };
  }
  if (field.startsWith("own/")) {
    const own = table[field.slice(4)];
    if (!own) return { code: "unknown_key", message: "this board has no such setting" };
    const written = typeof wanted === "string" ? own.written(wanted) : null;
    return written ?? { code: "invalid", message: "the board would not take that for this setting" };
  }
  if (typeof wanted !== "number" || !Number.isFinite(wanted)) {
    return { code: "invalid", message: `${field} must be a number` };
  }
  if (field === "pan") return Math.round(clamp(wanted, -100, 100));
  // A preamp's gain moves in steps of 2.5 dB.
  if (field === "preamp/gain") return Math.round(clamp(wanted, cap.preamp.min, cap.preamp.max) / 2.5) * 2.5;
  const range = field === "fader" ? fader : cap.level;
  return Math.round(clamp(wanted, range.min, range.max) * 10) / 10;
}

let answerDelayMs = 0;

/** How often the pretend board says what its meters read. A real one says so 10 to 20 times a second. */
const METERS_MS = 200;
let metering: ReturnType<typeof setInterval> | undefined;

/**
 * What a meter reads: nothing at all while its strip is muted or its fader is all the way down, and
 * otherwise a signal 18 dB under the fader that breathes a little, each strip in its own time.
 */
function reading(strip: string, n: number, range: { min: number; max: number }, seconds: number): number {
  const fader = board.get(`${strip}/fader`) as number;
  if (board.get(`${strip}/mute`) === true || fader <= cap.fader.min) return range.min;
  const breath = 4 * Math.sin(seconds * 3 + n);
  return Math.round(clamp(fader - 18 + breath, range.min, range.max) * 10) / 10;
}

function meters(): Record<string, number> {
  const seconds = performance.now() / 1000;
  const out: Record<string, number> = {};
  for (let i = 1; i <= cap.inputs; i++) {
    out[`console/input/${i}/meter`] = reading(`console/input/${i}`, i, cap.meter, seconds);
  }
  for (let b = 1; b <= cap.buses; b++) {
    out[`console/bus/${b}/meter`] = reading(`console/bus/${b}`, b, cap.bus.meter, seconds);
  }
  for (const [sort, section] of Object.entries(SECTIONS)) {
    if (!section.metered) continue;
    for (let n = 1; n <= section.count; n++) {
      const strip = `console/section/${sort}/${n}`;
      out[`${strip}/meter`] = reading(strip, n, cap.section.meter, seconds);
    }
  }
  return out;
}

const link = runPlugin(manifest, {
  start(settings) {
    answerDelayMs = Number(settings.answerDelayMs ?? 0);
    const changes = (settings.boardChanges ?? []) as { afterMs: number; key: string; value: Value }[];
    for (const c of changes) {
      setTimeout(() => {
        if (!board.has(c.key)) return;
        board.set(c.key, c.value);
        link.changed({ [c.key]: c.value });
      }, c.afterMs);
    }
    const recall = settings.sceneRecall as { afterMs: number; level: number } | undefined;
    if (recall) {
      setTimeout(() => {
        const moved: Values = {};
        for (let i = 1; i <= cap.inputs; i++) {
          board.set(levelKey(i, 1), settle("level", recall.level) as number);
          moved[levelKey(i, 1)] = board.get(levelKey(i, 1))!;
        }
        link.changed(moved);
      }, recall.afterMs);
    }
    link.event("console.connected", { model: "simulated" });
    metering = setInterval(() => link.meters(meters()), METERS_MS);
  },

  stop() {
    clearInterval(metering);
  },

  fullState(): Values {
    return Object.fromEntries(board);
  },

  async command(set): Promise<CommandOutcome> {
    if (answerDelayMs) await sleep(answerDelayMs);
    const out: CommandOutcome = { values: {}, errors: {} };
    for (const [key, wanted] of Object.entries(set)) {
      const input = INPUT.exec(key),
        bus = BUS.exec(key),
        section = SECTION.exec(key),
        strip = STRIP.exec(key);
      const feed = FEED.test(key), tap = TAP.test(key);
      if (!(input || bus || section || strip || feed || tap) || !board.has(key)) {
        out.errors[key] = { code: "unknown_key", message: `${key} does not exist on this board` };
        continue;
      }
      const held = feed
        ? settle("on", wanted as Value)
        : tap
        ? settle("tap", wanted as Value)
        : input
        ? settle(input[1] ?? input[2] ?? `own/${input[3]}`, wanted as Value)
        : bus
        ? settle(bus[1] ?? `own/${bus[2]}`, wanted as Value, OWN, cap.bus.fader)
        : strip
        ? settle(strip[2], wanted as Value, OWN, cap.section.fader)
        : settle(`own/${section![2]}`, wanted as Value, SECTIONS[section![1]].own);
      if (typeof held === "object") {
        out.errors[key] = held;
      } else {
        board.set(key, held);
        out.values[key] = board.get(key)!; // read back from the board, never echoed from the request
      }
    }
    return out;
  },
});
