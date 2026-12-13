// Capabilities are data. The hub learns what a soundboard or a switch is by
// reading a definition file, and holds every driver and screen to it. Nothing
// in the hub's own code names a capability a driver implements. The two the
// hub implements itself, tags and device status, are named in hub_device.ts.

import * as fs from "node:fs/promises";
import { RESERVED } from "./access.ts";
import { here } from "./paths.ts";
import {
  ajv,
  type CapabilityDef,
  checkCapabilityDef,
  type Choice,
  type CommandError,
  explain,
  type FieldDef,
  type MeterDef,
  type Row,
  type Value,
  type ValueDef,
} from "../contract/mod.ts";

type Options = Record<string, unknown>;

/** Follow a dotted path such as level.min into a driver's declared options. */
function option(options: Options, path: string): unknown {
  let at: unknown = options;
  for (const part of path.split(".")) at = (at as Options | undefined)?.[part];
  return at;
}

const KIND_OF: Record<string, ValueDef["kind"]> = { number: "number", string: "text", boolean: "boolean" };

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** Is this one moment, the same everywhere: a date and a time with the offset they are in? */
export const isInstant = (text: string): boolean => INSTANT.test(text) && !Number.isNaN(Date.parse(text));

/** A list is held whole in memory and sent whole to every screen showing it, so it has a size it cannot pass. */
export const LIST_MAX_CHARS = 256 * 1024;

/**
 * A row as the hub keeps it, or null when it does not fit. Every field the list names is of the right kind
 * and no longer than allowed, and is there unless the definition says it may be left out. A field the list
 * does not name is left out of the row, not held against it: that is how a list can gain a field later
 * without a newer plugin and an older hub falling out, and it is still true that nothing unnamed gets through.
 */
function rowOf(row: unknown, fields: FieldDef[]): Row | null {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return null;
  const given = row as Record<string, unknown>;
  let named = 0;
  for (const f of fields) {
    const v = given[f.name];
    if (v === undefined && f.optional) continue;
    if (KIND_OF[typeof v] !== f.kind) return null;
    if (typeof v === "number" && !Number.isFinite(v)) return null;
    if (typeof v === "string") {
      if (v.length > (f.maxLength ?? 0)) return null;
      if (f.format === "date-time" && v !== "" && !isInstant(v)) return null;
    }
    named++;
  }
  // With nothing extra it is kept as it was sent. Otherwise it is the named fields and nothing else.
  if (Object.keys(given).length === named) return given as Row;
  const kept: Row = {};
  for (const f of fields) if (given[f.name] !== undefined) kept[f.name] = given[f.name] as Value;
  return kept;
}

/** A name a driver may choose for one of its own values. It becomes one part of a key. */
export const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
/** The longest options text a trigger may carry. */
const TRIGGER_MAX = 4000;

export interface Resolved {
  capability: string;
  def: ValueDef;
  min?: number;
  max?: number;
  /** For a value that is one of a few fixed words: the ones this device has. */
  choices?: Choice[];
}

/** A meter a driver has, and the range it reads within. */
export interface Metered {
  capability: string;
  def: MeterDef;
  min: number;
  max: number;
  /** Above this, something is there to measure. The least it can read, where its kind does not say. */
  playing: number;
  /** Above this it is high, and above `over` too much, where its kind says. */
  high?: number;
  over?: number;
}

/** Every path a name with numbered parts stands for, counting each part up to what the options say. */
function pathsOf(parts: string[], bounds: Record<string, string> | undefined, options: Options): string[] {
  let paths = [""];
  for (const part of parts) {
    if (!part.startsWith("{")) {
      paths = paths.map((p) => (p ? `${p}/${part}` : part));
      continue;
    }
    const bound = bounds?.[part.slice(1, -1)];
    const most = bound ? option(options, bound) : 1;
    const n = typeof most === "number" ? most : 1;
    paths = paths.flatMap((p) => Array.from({ length: n }, (_, i) => (p ? `${p}/${i + 1}` : `${i + 1}`)));
  }
  return paths;
}

export class Capability {
  // deno-lint-ignore no-explicit-any
  #checkOptions: any;
  /** `open` is the same definition as one that can be set, for a driver that says it can set it. */
  #templates: { def: ValueDef; parts: string[]; open?: ValueDef }[];
  #meters: { def: MeterDef; parts: string[] }[];

  constructor(readonly def: CapabilityDef) {
    this.#checkOptions = ajv.compile(def.options);
    this.#templates = def.values.map((v) => ({
      def: v,
      parts: v.key.split("/"),
      ...(v.writableWhen ? { open: { ...v, writable: true } } : {}),
    }));
    this.#meters = (def.meters ?? []).map((m) => ({ def: m, parts: m.key.split("/") }));
  }

  get name(): string {
    return this.def.capability;
  }

  /** Whether the definition has an option of this name. One that takes any option knows them all. */
  knows(option: string): boolean {
    const schema = this.def.options as {
      properties?: Record<string, unknown>;
      additionalProperties?: unknown;
    };
    return schema.additionalProperties !== false || option in (schema.properties ?? {});
  }

  /**
   * An option the definition has no place for, at any depth, by its dotted name. Null when every option has
   * a place, or when what is wrong is something else.
   */
  unknownOption(options: Options): string | null {
    if (this.#checkOptions(options)) return null;
    const extra = (this.#checkOptions.errors ?? []).find(
      (e: { keyword?: string }) => e.keyword === "additionalProperties",
    ) as { instancePath?: string; params?: { additionalProperty?: string } } | undefined;
    const inside = (extra?.instancePath ?? "").split("/").filter(Boolean);
    return extra?.params?.additionalProperty ? [...inside, extra.params.additionalProperty].join(".") : null;
  }

  /** Why these options do not fit the definition, or null when they do. */
  optionsProblem(options: Options): string | null {
    return this.#checkOptions(options) ? null : explain(this.#checkOptions.errors);
  }

  #range(def: ValueDef, options: Options): { min?: number; max?: number; choices?: Choice[] } {
    const read = (v: number | string | undefined) => (typeof v === "string" ? option(options, v) : v);
    const min = read(def.min), max = read(def.max);
    // Of the words a value can be, a device has the ones it lists, in the definition's order. One that
    // lists none it knows has none, and so cannot be set to anything.
    const has = def.offered ? option(options, def.offered) : undefined;
    const choices = def.choices && Array.isArray(has)
      ? def.choices.filter((c) => (has as unknown[]).includes(c.value))
      : def.choices;
    return {
      ...(typeof min === "number" ? { min } : {}),
      ...(typeof max === "number" ? { max } : {}),
      ...(choices ? { choices } : {}),
    };
  }

  /** Find the value a path names, for a driver that declared these options. Null when it has no such value. */
  resolve(options: Options, path: string): Resolved | null {
    const parts = path.split("/");
    next: for (const t of this.#templates) {
      if (t.parts.length !== parts.length) continue;
      if (t.def.when && !option(options, t.def.when)) continue;
      for (let i = 0; i < parts.length; i++) {
        const want = t.parts[i];
        if (!want.startsWith("{")) {
          if (want !== parts[i]) continue next;
          continue;
        }
        if (t.def.names?.includes(want.slice(1, -1))) {
          if (!NAME.test(parts[i])) continue next;
          continue;
        }
        if (!/^[1-9][0-9]{0,4}$/.test(parts[i])) continue next;
        const bound = t.def.bounds?.[want.slice(1, -1)];
        const most = bound ? option(options, bound) : undefined;
        if (typeof most === "number" && Number(parts[i]) > most) continue next;
      }
      // A value only some devices can set is one that can be, for a driver that says it can.
      const def = t.open && option(options, t.def.writableWhen!) ? t.open : t.def;
      return { capability: this.name, def, ...this.#range(t.def, options) };
    }
    return null;
  }

  /** Every path a driver with these options promises to report. */
  promised(options: Options): (Omit<Resolved, "capability"> & { path: string })[] {
    const out: (Omit<Resolved, "capability"> & { path: string })[] = [];
    for (const t of this.#templates) {
      if (t.def.when && !option(options, t.def.when)) continue;
      // Values under names the driver chooses are reported, not promised, and so is one a device has only
      // for some of what it counts. A trigger holds nothing to report.
      if (t.def.names?.length || t.def.sometimes || t.def.kind === "trigger") continue;
      const range = this.#range(t.def, options);
      const def = t.open && option(options, t.def.writableWhen!) ? t.open : t.def;
      for (const path of pathsOf(t.parts, t.def.bounds, options)) out.push({ path, def, ...range });
    }
    return out;
  }

  /** A meter's range for a driver that declared these options. Undefined when it has no such meter. */
  #reads(def: MeterDef, options: Options): Omit<Metered, "capability" | "def"> | undefined {
    if (def.when && !option(options, def.when)) return undefined;
    const read = (v: number | string | undefined) => (typeof v === "string" ? option(options, v) : v);
    const min = read(def.min), max = read(def.max), playing = read(def.playing);
    if (typeof min !== "number" || typeof max !== "number" || min >= max) return undefined;
    // A mark outside the range marks nothing, and is left out.
    const within = (v: unknown) => (typeof v === "number" && v > min && v < max ? v : undefined);
    const high = within(read(def.high)), over = within(read(def.over));
    return {
      min,
      max,
      playing: typeof playing === "number" ? Math.min(Math.max(playing, min), max) : min,
      ...(high !== undefined ? { high } : {}),
      ...(over !== undefined ? { over } : {}),
    };
  }

  /** Find the meter a path names, for a driver that declared these options. Null when it has no such meter. */
  meter(options: Options, path: string): Metered | null {
    const parts = path.split("/");
    next: for (const t of this.#meters) {
      if (t.parts.length !== parts.length) continue;
      const range = this.#reads(t.def, options);
      if (!range) continue;
      for (let i = 0; i < parts.length; i++) {
        const want = t.parts[i];
        if (!want.startsWith("{")) {
          if (want !== parts[i]) continue next;
          continue;
        }
        if (t.def.names?.includes(want.slice(1, -1))) {
          if (!NAME.test(parts[i])) continue next;
          continue;
        }
        if (!/^[1-9][0-9]{0,4}$/.test(parts[i])) continue next;
        const bound = t.def.bounds?.[want.slice(1, -1)];
        const most = bound ? option(options, bound) : undefined;
        if (typeof most === "number" && Number(parts[i]) > most) continue next;
      }
      return { capability: this.name, def: t.def, ...range };
    }
    return null;
  }

  /** Every meter a driver with these options promises to send. */
  metersPromised(
    options: Options,
  ): ({ path: string } & Omit<Metered, "capability">)[] {
    const out: ({ path: string } & Omit<Metered, "capability">)[] = [];
    for (const t of this.#meters) {
      // A meter under a name the driver chooses is sent, not promised.
      if (t.def.names?.length) continue;
      const range = this.#reads(t.def, options);
      if (!range) continue;
      for (const path of pathsOf(t.parts, t.def.bounds, options)) out.push({ path, def: t.def, ...range });
    }
    return out;
  }
}

export class Capabilities {
  #byName = new Map<string, Capability>();

  /** Read every definition file in a folder. A file that breaks the schema stops the hub: the vocabulary must be sound. */
  static async load(dir: string): Promise<Capabilities> {
    const all = new Capabilities();
    const names: string[] = [];
    for (const f of await fs.readdir(dir, { withFileTypes: true })) {
      if (f.isFile() && f.name.endsWith(".json")) names.push(f.name);
    }
    for (const name of names.sort()) {
      const checked = checkCapabilityDef(JSON.parse(await fs.readFile(`${dir}/${name}`, "utf8")));
      if (!checked.ok) {
        throw new Error(`${dir}/${name} is not a valid capability definition: ${checked.problem}`);
      }
      if (RESERVED.includes(checked.value.capability)) {
        throw new Error(
          `${dir}/${name}: "${checked.value.capability}" means something to the hub and cannot name a capability`,
        );
      }
      for (const v of checked.value.values) {
        const names = (v.fields ?? []).map((f) => f.name);
        if (new Set(names).size !== names.length) {
          throw new Error(`${dir}/${name}: the list "${v.key}" names a field twice`);
        }
        // A list about people says which of its own text fields is the person and which their name.
        for (const role of v.people ? [v.people.id, v.people.name] : []) {
          if (v.fields?.find((f) => f.name === role)?.kind !== "text") {
            throw new Error(
              `${dir}/${name}: the list "${v.key}" says "${role}" says who a row is about, and has no text field of that name`,
            );
          }
        }
        // A value with choices is text, and each word it can be is there once.
        if (v.choices) {
          if (v.kind !== "text" || v.format) {
            throw new Error(`${dir}/${name}: "${v.key}" has choices, and only plain text can`);
          }
          const words = v.choices.map((c) => c.value);
          if (new Set(words).size !== words.length) {
            throw new Error(`${dir}/${name}: "${v.key}" gives the same choice twice`);
          }
        }
        // A value that can always be set has no need of an option for when it can.
        if (v.writableWhen && v.writable) {
          throw new Error(
            `${dir}/${name}: "${v.key}" can always be set, and also names an option for when it can`,
          );
        }
        // Which choices a device has can only be said of a value that has choices.
        if (v.offered && !v.choices) {
          throw new Error(`${dir}/${name}: "${v.key}" says which choices a device has, and has no choices`);
        }
        if (v.people && v.people.id === v.people.name) {
          throw new Error(
            `${dir}/${name}: the list "${v.key}" gives one field as both who a person is and what they are called`,
          );
        }
      }
      // A meter is told from a value by its name alone, so no name may be both.
      const valueKeys = new Set(checked.value.values.map((v) => v.key.replace(/\{[a-z]+\}/g, "{}")));
      const meterKeys = new Set<string>();
      for (const m of checked.value.meters ?? []) {
        const shape = m.key.replace(/\{[a-z]+\}/g, "{}");
        if (valueKeys.has(shape)) {
          throw new Error(`${dir}/${name}: "${m.key}" is given as both a value and a meter`);
        }
        if (meterKeys.has(shape)) throw new Error(`${dir}/${name}: the meter "${m.key}" is given twice`);
        meterKeys.add(shape);
      }
      if (`${checked.value.capability}.json` !== name) {
        throw new Error(`${dir}/${name} defines ${checked.value.capability}; the file name must match`);
      }
      all.#byName.set(checked.value.capability, new Capability(checked.value));
    }
    return all;
  }

  get(name: string): Capability | undefined {
    return this.#byName.get(name);
  }

  list(): CapabilityDef[] {
    return [...this.#byName.values()].map((c) => c.def);
  }

  /** Why a driver's declared capabilities cannot be accepted, or null when they can. */
  declaredProblem(declared: Record<string, Options>): string | null {
    for (const [name, options] of Object.entries(declared)) {
      const cap = this.#byName.get(name);
      if (!cap) return `it declares the capability "${name}", which this hub has no definition for`;
      // An option this hub's definition does not have is most often one a newer hub does: the plugin was
      // written for a later version of the definition. Said as that, since "update the hub" is what helps.
      // The same holds for one inside an option this hub does know, such as one more thing a bus can have.
      const unknown = Object.keys(options ?? {}).filter((o) => !cap.knows(o))[0] ??
        cap.unknownOption(options);
      if (unknown) {
        // What to do comes before the detail: the detail is for whoever wrote the plugin.
        return `it needs a newer version of Skillfully. Update Skillfully in Settings, then try again. ` +
          `Detail: "${name}" uses "${unknown}", which this version does not have`;
      }
      const problem = cap.optionsProblem(options);
      if (problem) return `its "${name}" capability does not fit the definition: ${problem}`;
    }
    return null;
  }

  /** Find what a full key (capability/path) names for a driver that declared these capabilities. */
  resolve(declared: Record<string, Options>, key: string): Resolved | null {
    const slash = key.indexOf("/");
    if (slash < 1) return null;
    const name = key.slice(0, slash);
    const options = declared[name];
    const cap = this.#byName.get(name);
    return options && cap ? cap.resolve(options, key.slice(slash + 1)) : null;
  }

  /** Find the meter a full key (capability/path) names for a driver that declared these capabilities. */
  meter(declared: Record<string, Options>, key: string): Metered | null {
    const slash = key.indexOf("/");
    if (slash < 1) return null;
    const name = key.slice(0, slash);
    const options = declared[name];
    const cap = this.#byName.get(name);
    return options && cap ? cap.meter(options, key.slice(slash + 1)) : null;
  }

  /**
   * A list as a driver reported it, held to its definition. A row with a field missing that may not be, one
   * of the wrong kind or a text too long is left out, and so is every row past the most the list may hold.
   * A field the definition does not name is left out of its row. Nothing else about a row is changed. Null
   * when what was sent is not a list at all, or is larger than a list may be.
   */
  listOf(found: Resolved, value: unknown): { rows: Row[]; leftOut: number } | null {
    const { fields, rows: most } = found.def;
    if (found.def.kind !== "list" || !fields || !most || !Array.isArray(value)) return null;
    const rows: Row[] = [];
    let leftOut = 0;
    for (const sent of value) {
      const row = rows.length < most ? rowOf(sent, fields) : null;
      if (row) rows.push(row);
      else leftOut++;
    }
    return JSON.stringify(rows).length > LIST_MAX_CHARS ? null : { rows, leftOut };
  }

  /** Is this value the right kind for that key? Range is the device's call, not the hub's. */
  kindProblem(found: Resolved, value: Value): CommandError | null {
    if (found.def.kind === "trigger") {
      // true means "do it". Text carries options, as a JSON object.
      if (value === true) return null;
      if (typeof value === "string" && value.length <= TRIGGER_MAX) {
        try {
          const parsed = JSON.parse(value);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return null;
        } catch { /* not JSON */ }
      }
      return { code: "invalid", message: `${found.def.title} takes true, or its options as a JSON object` };
    }
    if (KIND_OF[typeof value] !== found.def.kind || (typeof value === "number" && !Number.isFinite(value))) {
      return { code: "invalid", message: `${found.def.title} must be a ${found.def.kind}` };
    }
    // Text that is one of a few fixed words is one of them. Whatever reads it can then count on that.
    // Where a device has only some of them, it is one of those.
    const choices = found.choices ?? found.def.choices;
    if (choices && !choices.some((c) => c.value === value)) {
      return {
        code: "invalid",
        message: choices.length
          ? `${found.def.title} is one of: ${choices.map((c) => c.value).join(", ")}`
          : `${found.def.title} cannot be set on this device`,
      };
    }
    // Text that is said to hold a time holds one, or nothing. Whatever reads it can then count on that.
    if (found.def.format === "date-time" && value !== "" && !isInstant(value as string)) {
      return {
        code: "invalid",
        message:
          `${found.def.title} must be a date and time with its offset, such as 2026-03-01T10:00:00-06:00, or empty`,
      };
    }
    return null;
  }

  /** Can this value be set at all, and is the value the right kind? */
  writeProblem(declared: Record<string, Options>, key: string, value: Value): CommandError | null {
    const found = this.resolve(declared, key);
    if (!found) return { code: "unknown_key", message: `${key} is not a value this plugin has` };
    if (!found.def.writable) return { code: "read_only", message: `${found.def.title} cannot be set` };
    return this.kindProblem(found, value);
  }

  /** Every full key a driver promises, with its definition. */
  promised(declared: Record<string, Options>): { key: string; def: ValueDef; min?: number; max?: number }[] {
    return Object.entries(declared).flatMap(([name, options]) =>
      (this.#byName.get(name)?.promised(options) ?? []).map((p) => ({
        key: `${name}/${p.path}`,
        def: p.def,
        ...(p.min !== undefined ? { min: p.min } : {}),
        ...(p.max !== undefined ? { max: p.max } : {}),
      }))
    );
  }

  /** Every meter a driver that declared these capabilities promises to send, by full key, with its range. */
  metersPromised(
    declared: Record<string, Options>,
  ): ({ key: string } & Omit<Metered, "capability">)[] {
    return Object.entries(declared).flatMap(([name, options]) =>
      (this.#byName.get(name)?.metersPromised(options) ?? []).map(({ path, ...m }) => ({
        ...m,
        key: `${name}/${path}`,
      }))
    );
  }

  /**
   * Every meter a device has: the ones its capabilities promise, and the ones it has sent under names it
   * chose itself, which nobody could list before it sent them.
   */
  metersOf(
    source: { capabilities: Record<string, Options>; metersHeard?(): readonly string[] },
  ): ({ key: string } & Omit<Metered, "capability">)[] {
    const out = this.metersPromised(source.capabilities);
    for (const key of source.metersHeard?.() ?? []) {
      const found = this.meter(source.capabilities, key);
      if (!found) continue;
      const { capability: _, ...rest } = found;
      out.push({ key, ...rest });
    }
    return out;
  }
}

export const CAPABILITIES_DIR = here("../capabilities", import.meta.url);
