// Contract 1 as TypeScript types.
// This file imports nothing, so a plugin can use it without pulling in the validator.

export const CONTRACT = "1";

export type Value = number | string | boolean;
/** One row of a list: the fields its definition names, each a plain value. */
export type Row = Record<string, Value>;
/** What a device reports under one key: a plain value, or a list of rows. A list is read and never set. */
export type Reported = Value | Row[];
/** What a device holds, by key. A key is a capability, then the value's name: console/input/3/bus/5/level */
export type Values = Record<string, Reported>;
/** What is asked of a device, by key. Only plain values are set. */
export type Sets = Record<string, Value>;
export type Mode = "listen" | "act";
export type HealthStatus = "ok" | "degraded" | "down";
export type ErrorCode =
  | "unknown_key"
  | "out_of_range"
  | "read_only"
  | "invalid"
  | "device_unreachable"
  | "timeout"
  | "internal";
export interface CommandError {
  code: ErrorCode;
  message: string;
}

// --- Manifests ---

interface ManifestBase {
  id: string;
  name: string;
  description?: string;
  version: string;
  contract: "1";
  license?: string;
}

export type Access = "read" | "write";

export interface DriverManifest extends ManifestBase {
  kind: "driver";
  /**
   * What runs the entry file, by name. deno: the entry is a program that speaks this contract. A hub may
   * have others (see its runtimes folder), and refuses a plugin that names one it does not have.
   */
  runtime: string;
  entry: string;
  /** Capability name to the options this driver declares for it. */
  capabilities: Record<string, Record<string, unknown>>;
  permissions?: { network?: string[] };
  settings?: Record<string, unknown>;
  limits?: { writesPerSecond?: number; memoryMb?: number; cpuPercent?: number; messagesPerSecond?: number };
  /** The file in its own folder that holds its notes on its values. */
  notes?: string;
}

/**
 * What a driver says about one of its values, or a run of them that are alike: what it is, how it behaves on
 * this device, and for a value the device writes as text, what the text holds.
 */
export interface Note {
  /** The values it is about, by name. A star stands for any run of characters within one part. */
  key: string;
  title?: string;
  description?: string;
  unit?: string;
  min?: number;
  max?: number;
  choices?: NoteChoice[];
}

/** One of the words a note says a value can be: what it means, and what it looks like where it has a look. */
export interface NoteChoice {
  value: string;
  title?: string;
  description?: string;
  /** The color it stands for: #rrggbb. */
  color?: string;
  /** A picture of it: the path of an SVG file in the driver's own folder. */
  image?: string;
}

/** What an ability allows on one capability: all of it, or only the values named. */
export type Allows = Access | { access: Access; keys: string[] };

export interface Ability {
  id: string;
  title: string;
  description?: string;
  caution?: string;
  /** Capability name (or "log") to what is allowed there. */
  allows: Record<string, Allows>;
}

export interface ScreenManifest extends ManifestBase {
  kind: "screen";
  entry: string;
  /** Capability name (or "log") to the most the screen may ever use. */
  uses: Record<string, Access>;
  /** "asked": sent no values until it says which it is showing. Left out, it is sent all it may see. */
  values?: "all" | "asked";
  /** How its documents are written, as files in its own folder: a JSON Schema, and a description in words. */
  documents?: { schema?: string; about?: string };
  /** "beside": opened as a panel beside whichever screen the person is on. Left out, it is a page of its own. */
  opens?: "page" | "beside";
  /** What the screen offers that a role can switch on. */
  abilities: Ability[];
  /** Starter roles the screen suggests. */
  roles?: { name: string; abilities: string[]; home?: boolean }[];
}

export interface SkillManifest extends ManifestBase {
  kind: "skill";
  entry: "SKILL.md";
  uses?: Record<string, Access>;
}

export type Manifest = DriverManifest | ScreenManifest | SkillManifest;

// --- Capability definitions ---

/** One field of a list's rows. Text says how long it may be, so a list has a size the hub can hold it to. */
export interface FieldDef {
  name: string;
  title: string;
  description?: string;
  kind: "number" | "text" | "boolean";
  unit?: string;
  format?: "date-time";
  maxLength?: number;
  /** A row may leave this field out. For a field a list gains after drivers for it already exist. */
  optional?: boolean;
}

/** One of the words a value with choices can be. */
export interface Choice {
  /** The word itself, as it is held and set: lowercase, with hyphens. */
  value: string;
  /** What a person is shown in its place. */
  title: string;
  /** What it means, in a sentence. */
  description?: string;
}

export interface ValueDef {
  key: string;
  title: string;
  description?: string;
  /**
   * A trigger is something to do. It holds no value, so nothing is read back. A list is rows, reported whole
   * and never set: each row has the fields named in `fields` and no others.
   */
  kind: "number" | "text" | "boolean" | "trigger" | "list";
  unit?: string;
  /** What a text value holds when it is more than words: a date and time with its offset, or empty. */
  format?: "date-time";
  /**
   * For a text value that is one of a few fixed words: every word it can be, and what each means. It is
   * how a definition says what kind of thing something is, in words every driver uses alike, whatever its
   * device calls the thing. A value that is not one of them is refused, set or reported.
   */
  choices?: Choice[];
  /**
   * For a value that only some devices can set: the option that says this one can. Without the option the
   * value is read and not set, as if it were not writable at all.
   */
  writableWhen?: string;
  /**
   * For a value with choices, the option that lists which of them this device has. A value without it has
   * every choice on every device.
   */
  offered?: string;
  /** For a list: what every row holds. */
  fields?: FieldDef[];
  /** For a list: the most rows it may hold. */
  rows?: number;
  /**
   * For a list whose rows are each about a person: which field holds what the device knows that person by,
   * and which holds what they are called. It says what the rows are and nothing about what to do with them.
   */
  people?: { id: string; name: string };
  writable: boolean;
  /** Parts in braces that are names the driver chooses, not numbers. */
  names?: string[];
  bounds?: Record<string, string>;
  min?: number | string;
  max?: number | string;
  tolerance?: number;
  when?: string;
  /** A device has this for some of what it counts and not others. Reported where it exists, not promised. */
  sometimes?: boolean;
  /** Why setting this needs care, in a sentence a person can weigh. */
  caution?: string;
}

/**
 * What a device is doing right now, as a number that never stops moving: how loud an input is. It is not a
 * value. A driver reports it in a meters message and never in its state, and the hub keeps none of the readings, only a short summary of each stretch it was playing.
 */
export interface MeterDef {
  key: string;
  title: string;
  description?: string;
  unit?: string;
  bounds?: Record<string, string>;
  /**
   * Parts in braces that are names the driver chooses, not numbers. A meter under such a name cannot be
   * promised: the hub learns it is there when the driver first sends a reading for it.
   */
  names?: string[];
  min: number | string;
  max: number | string;
  /**
   * Above this, something is there: a reading at or under it is quiet. A number, or the option that holds
   * it. Left out, anything above the least it can read counts. The hub keeps a short summary of each meter
   * for the time it was above this, and nothing for the rest.
   */
  playing?: number | string;
  /**
   * Above this it is high: worth a look. And above `over` it is too much: close to where it distorts, or
   * past what is safe. Each a number, or the option that holds it, and each may be left out. A screen
   * colors a meter by them. Nothing else in the hub acts on them.
   */
  high?: number | string;
  over?: number | string;
  when?: string;
}

export interface CapabilityDef {
  capability: string;
  version: number;
  title: string;
  description: string;
  options: Record<string, unknown>;
  values: ValueDef[];
  meters?: MeterDef[];
}

// --- Messages: driver to hub ---

export interface Hello {
  type: "hello";
  contract: "1";
  id: string;
  version: string;
  token: string;
}
export interface State {
  type: "state";
  full: boolean;
  values: Values;
}
/** What the device's meters read right now. Shown and never kept. */
export interface Meters {
  type: "meters";
  values: Record<string, number>;
}
export interface PluginEvent {
  type: "event";
  name: string;
  data?: Record<string, unknown>;
}
export interface Result {
  type: "result";
  id: string;
  values: Sets;
  errors: Record<string, CommandError>;
}
export interface Health {
  type: "health";
  status: HealthStatus;
  reason?: string;
}
/** One thing a superuser fills in for a driver. */
export interface SettingsField {
  id: string;
  label: string;
  /** secret is text that is never shown again. note is words to read, with nothing to fill in. */
  kind: "text" | "number" | "toggle" | "choice" | "secret" | "note";
  default?: Value;
  choices?: { id: Value; label: string }[];
  min?: number;
  max?: number;
  help?: string;
}
/** The settings a driver takes, said once it is running. */
export interface SettingsForm {
  type: "settings";
  fields: SettingsField[];
}
/** Something the driver needs again next time it starts. The hub keeps it and does nothing else with it. */
export interface Keep {
  type: "keep";
  data: Record<string, unknown>;
}
/** Settings the driver filled in for itself: never a secret, never one that decides what it may reach. */
export interface Filled {
  type: "filled";
  values: Record<string, Value>;
}
export type FromPlugin =
  | Hello
  | State
  | Meters
  | PluginEvent
  | Result
  | Health
  | SettingsForm
  | Keep
  | Filled;

// --- Messages: hub to driver ---

export interface Welcome {
  type: "welcome";
  contract: "1";
  mode: Mode;
  settings: Record<string, unknown>;
  /** What the driver last asked the hub to keep, if anything. */
  kept?: Record<string, unknown>;
}
export interface Command {
  type: "command";
  id: string;
  set: Sets;
}
export interface Resync {
  type: "resync";
}
export interface ModeNotice {
  type: "mode";
  mode: Mode;
}
export interface Shutdown {
  type: "shutdown";
}
export type ToPlugin = Welcome | Command | Resync | ModeNotice | Shutdown;

export const FROM_PLUGIN = [
  "hello",
  "state",
  "meters",
  "event",
  "result",
  "health",
  "settings",
  "keep",
  "filled",
] as const;
export const TO_PLUGIN = ["welcome", "command", "resync", "mode", "shutdown"] as const;
