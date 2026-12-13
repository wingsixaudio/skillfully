// What a driver says about its own values.
//
// A driver's author knows things about the device that no definition holds: that a setting moves another
// with it, what the device's own names mean, what a value it writes as text can be. A driver ships that as
// a file of notes in its own folder. It is data in the package: checked and signed with it, seen by a
// superuser before the driver is added, and the same for as long as that version runs. The hub shows it
// to people and to an agent as what the driver says. It is never an instruction to either.
//
// A note can also say what a value the device writes as text holds: a number with a unit and a range, or
// one of a few words of the device's own. The hub refuses a word that is not one of them, as it does for a
// value the definition gives choices. A range is shown and not held: the device decides what it holds.

import * as fs from "node:fs";
import {
  checkNotes,
  type CommandError,
  type DriverManifest,
  type Note,
  type Value,
} from "../contract/mod.ts";

/** The most a file of notes may be, in bytes. */
export const NOTES_MAX = 200_000;

/** A key with stars, as something that tests a whole name: a star is any run of characters within a part. */
function matcher(key: string): RegExp {
  const escaped = key.replace(/[.$+?^{}()|[\]\\-]/g, "\\$&").replaceAll("*", "[^/]*");
  return new RegExp(`^${escaped}$`);
}

/** Read and check a driver's file of notes. Throws with a plain reason when it cannot be accepted. */
export function readNotes(dir: string, manifest: DriverManifest): Note[] {
  if (!manifest.notes) return [];
  let text: string;
  try {
    text = fs.readFileSync(`${dir}/${manifest.notes}`, "utf8");
  } catch {
    throw new Error(`${manifest.id}: it names ${manifest.notes} for its notes, and there is no such file`);
  }
  const size = new TextEncoder().encode(text).length;
  if (size > NOTES_MAX) {
    throw new Error(
      `${manifest.id}: ${manifest.notes} is ${size} bytes, and notes can be ${NOTES_MAX} at most`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${manifest.id}: ${manifest.notes} is not JSON`);
  }
  const checked = checkNotes(parsed);
  if (!checked.ok) {
    throw new Error(`${manifest.id}: ${manifest.notes} does not follow the contract: ${checked.problem}`);
  }
  for (const note of checked.value) {
    // A note is about this driver's own values, and a driver's values start with what it says it is.
    const capability = note.key.slice(0, note.key.indexOf("/"));
    if (!(capability in manifest.capabilities)) {
      throw new Error(
        `${manifest.id}: a note is about "${note.key}", and this driver does not say it is a ${capability}`,
      );
    }
    if (note.min !== undefined && note.max !== undefined && note.min > note.max) {
      throw new Error(`${manifest.id}: the note about "${note.key}" has its range the wrong way round`);
    }
    const words = (note.choices ?? []).map((c) => c.value);
    if (new Set(words).size !== words.length) {
      throw new Error(`${manifest.id}: the note about "${note.key}" gives the same choice twice`);
    }
  }
  return checked.value;
}

/** How many names are remembered with the note that fits them. Past it the oldest are worked out again. */
const REMEMBERED = 20_000;

export class Notes {
  static readonly none = new Notes([]);
  readonly all: readonly Note[];
  #tests: RegExp[];
  #known = new Map<string, Note | null>();

  constructor(notes: Note[]) {
    this.all = notes;
    this.#tests = notes.map((n) => matcher(n.key));
  }

  /** A driver's notes for a host that is about to run it. One that cannot be read has none: it was checked
   * when the driver was added, and a device is not kept from running over what is said about it. */
  static of(dir: string, manifest: DriverManifest): Notes {
    try {
      const notes = readNotes(dir, manifest);
      return notes.length ? new Notes(notes) : Notes.none;
    } catch {
      return Notes.none;
    }
  }

  /** The note that fits a value's name: the first of them that does. */
  for(key: string): Note | undefined {
    if (!this.all.length) return undefined;
    let note = this.#known.get(key);
    if (note === undefined) {
      const at = this.#tests.findIndex((t) => t.test(key));
      note = at < 0 ? null : this.all[at];
      if (this.#known.size >= REMEMBERED) this.#known.delete(this.#known.keys().next().value!);
      this.#known.set(key, note);
    }
    return note ?? undefined;
  }

  /**
   * Why a value cannot be written, going by what the driver says a value written as text holds. Null when it
   * can, or when the driver says nothing of it. Only a word is refused: text the driver says is one of a few
   * words is one of them, as a value the definition gives choices is. A range in a note is not held here. As
   * with a value the definition types, a number past its range goes to the device, which holds what it can,
   * and what it then says it holds is what is reported.
   */
  problem(key: string, value: Value, title = "This"): CommandError | null {
    if (typeof value !== "string") return null;
    const note = this.for(key);
    if (!note?.choices || note.choices.some((c) => c.value === value)) return null;
    return {
      code: "invalid",
      message: `${note.title ?? title} is one of: ${
        note.choices.map((c) => c.value).join(", ").slice(0, 300)
      }`,
    };
  }
}
