// The simulated board: a console that lives in memory.

import manifest from "./plugin.json" with { type: "json" };
import { type CommandOutcome, runPlugin } from "../../sdk/plugin.ts";
import type { CommandError, Value, Values } from "../../contract/types.ts";

// Value names come from capabilities/console.json.
const levelKey = (input: number, bus: number) => `console/input/${input}/bus/${bus}/level`;
const FIELD =
  /^console\/input\/\d+\/(?:(name|mute|fader|preamp\/gain|preamp\/phantom)|bus\/\d+\/(level|pan|on)|own\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))$/;
/** The first inputs come in through preamps. The rest are fed by something that has none. */
const PREAMPS = 32;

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
const OWN: Record<string, { starts: string; written(asked: string): string | null }> = {
  "eq/on": { starts: "0", written: (v) => (v === "0" || v === "1" ? v : null) },
  "eq/model": { starts: "STD", written: (v) => (["STD", "VINTAGE"].includes(v) ? v : null) },
  "eq/low-gain": {
    starts: "0",
    written: (
      v,
    ) => (v.trim() !== "" && Number.isFinite(Number(v)) ? tenths(clamp(Number(v), -15, 15)) : null),
  },
  "dynamics/on": { starts: "0", written: (v) => (v === "0" || v === "1" ? v : null) },
  "dynamics/threshold": {
    starts: "0",
    written: (v) => (v.trim() !== "" && Number.isFinite(Number(v)) ? tenths(clamp(Number(v), -60, 0)) : null),
  },
  "strip/color": { starts: "1", written: (v) => (/^([1-9]|1[0-2])$/.test(v) ? v : null) },
};

for (let i = 1; i <= cap.inputs; i++) {
  const input = `console/input/${i}`;
  board.set(`${input}/name`, `Input ${i}`);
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
  }
}

/** What the board would hold after being asked for this value, or why it would not take it. */
function settle(field: string, wanted: Value): Value | CommandError {
  if (field === "name") return { code: "read_only", message: "input names cannot be set" };
  if (field === "mute" || field === "on" || field === "preamp/phantom") {
    return typeof wanted === "boolean"
      ? wanted
      : { code: "invalid", message: `${field} must be true or false` };
  }
  if (field.startsWith("own/")) {
    const own = OWN[field.slice(4)];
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
  const range = field === "fader" ? cap.fader : cap.level;
  return Math.round(clamp(wanted, range.min, range.max) * 10) / 10;
}

let answerDelayMs = 0;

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
  },

  fullState(): Values {
    return Object.fromEntries(board);
  },

  async command(set): Promise<CommandOutcome> {
    if (answerDelayMs) await sleep(answerDelayMs);
    const out: CommandOutcome = { values: {}, errors: {} };
    for (const [key, wanted] of Object.entries(set)) {
      const m = FIELD.exec(key);
      if (!m || !board.has(key)) {
        out.errors[key] = { code: "unknown_key", message: `${key} does not exist on this board` };
        continue;
      }
      const held = settle(m[1] ?? m[2] ?? `own/${m[3]}`, wanted as Value);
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
