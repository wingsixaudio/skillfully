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
/** The most one picture may be, in bytes, and the most pictures a driver's notes may name. */
export const PICTURE_MAX = 8_000, PICTURES_MAX = 256;

/** What a picture may be made of: plain shapes, a group of them, and words that say what it is. */
const SHAPES = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "title",
  "desc",
]);
/**
 * Why a picture cannot be accepted, or null when it can. A picture is shown to people as an image, where it
 * can run nothing and load nothing. It is still held to plain shapes, so that it is harmless wherever it is
 * ever shown: nothing that runs, nothing that points anywhere, nothing that brings in something else.
 */
export function pictureProblem(text: string): string | null {
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]/.test(text) || !/<\/svg>\s*$/.test(text)) {
    return "is not an SVG picture";
  }
  if (/<!|<\?(?!xml)|&[^;\s]*;/.test(text.replace(/^\s*<\?xml[^>]*\?>/, ""))) {
    return "holds a declaration, a comment or an entity, and a picture is shapes and nothing else";
  }
  for (const [, name] of text.matchAll(/<\/?([A-Za-z][\w:.-]*)/g)) {
    if (!SHAPES.has(name)) {
      return `holds <${name.slice(0, 30)}>, and a picture is plain shapes and nothing else`;
    }
  }
  if (/[\s"'/]on[a-z]+\s*=/i.test(text)) return "holds something to run";
  if (/href|url\s*\(|javascript:|data:|style\s*=/i.test(text)) return "points at something outside itself";
  return null;
}

/**
 * Read the pictures a driver's notes name, each by its path in the driver's folder. Throws with a plain
 * reason when one cannot be accepted. A picture is a file in the package, checked and signed with it.
 */
export function readPictures(dir: string, id: string, notes: Note[]): Map<string, string> {
  const named = new Set(notes.flatMap((n) => (n.choices ?? []).flatMap((c) => (c.image ? [c.image] : []))));
  if (named.size > PICTURES_MAX) {
    throw new Error(`${id}: its notes name ${named.size} pictures, and ${PICTURES_MAX} is the most`);
  }
  const pictures = new Map<string, string>();
  if (!named.size) return pictures;
  const root = fs.realpathSync(dir);
  for (const path of named) {
    let real: string;
    try {
      real = fs.realpathSync(`${root}/${path}`);
    } catch {
      throw new Error(`${id}: its notes name the picture ${path}, and there is no such file`);
    }
    // A picture is one of the driver's own files, wherever a link in its folder might lead.
    if (!real.startsWith(root + "/") && !real.startsWith(root + "\\")) {
      throw new Error(`${id}: the picture ${path} is not in the driver's own folder`);
    }
    const bytes = fs.readFileSync(real);
    if (bytes.length > PICTURE_MAX) {
      throw new Error(`${id}: the picture ${path} is ${bytes.length} bytes, and ${PICTURE_MAX} is the most`);
    }
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const problem = pictureProblem(text);
    if (problem) throw new Error(`${id}: the picture ${path} ${problem}`);
    pictures.set(path, text);
  }
  return pictures;
}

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
  // Every picture the notes name is there, and is a picture the hub will show.
  readPictures(dir, manifest.id, checked.value);
  return checked.value;
}

/** How many names are remembered with the note that fits them. Past it the oldest are worked out again. */
const REMEMBERED = 20_000;

export class Notes {
  static readonly none = new Notes([]);
  readonly all: readonly Note[];
  #tests: RegExp[];
  #known = new Map<string, Note | null>();

  /** The pictures the notes name, by path, as the driver's package holds them. */
  readonly #pictures: Map<string, string>;
  /** Each picture as an address a page can show, made the first time it is asked for. */
  readonly #shown = new Map<string, string>();

  constructor(notes: Note[], pictures = new Map<string, string>()) {
    this.all = notes;
    this.#tests = notes.map((n) => matcher(n.key));
    this.#pictures = pictures;
  }

  /** How many pictures the notes name. */
  get pictures(): number {
    return this.#pictures.size;
  }

  /**
   * One picture, as an address a page can show as an image and nothing else: the picture itself, written
   * out. Undefined when the notes name no such picture.
   */
  picture(path: string): string | undefined {
    let shown = this.#shown.get(path);
    if (shown === undefined) {
      const text = this.#pictures.get(path);
      if (text === undefined) return undefined;
      const bytes = new TextEncoder().encode(text);
      let binary = "";
      for (const b of bytes) binary += String.fromCharCode(b);
      this.#shown.set(path, shown = `data:image/svg+xml;base64,${btoa(binary)}`);
    }
    return shown;
  }

  /** A driver's notes for a host that is about to run it. One that cannot be read has none: it was checked
   * when the driver was added, and a device is not kept from running over what is said about it. */
  static of(dir: string, manifest: DriverManifest): Notes {
    try {
      const notes = readNotes(dir, manifest);
      return notes.length ? new Notes(notes, readPictures(dir, manifest.id, notes)) : Notes.none;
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
