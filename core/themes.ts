// Themes: other values for the hub's colours.
//
// The hub's colours are named once, in core/web/tokens.css, and every page and screen uses them by name.
// A theme is a small file of data: a colour for each name it changes. It is not a stylesheet and holds no
// code, so the most a theme from anyone can do is recolour.
//
// A theme is checked before it is ever used: only names the hub has, only colours written as # and hex
// digits, and words that can still be read on what they sit on. The one chosen in Settings is served
// from the same /_hub/tokens.css everything already loads, after the hub's own values, so no page and no
// screen has to know that themes exist.

import { ajv, type Checked, explain } from "../contract/mod.ts";
import themeSchema from "../contract/v1/theme.schema.json" with { type: "json" };
import type { Outcome } from "./accounts.ts";
import type { Kept } from "./kept.ts";
import type { Log } from "./log.ts";
import { here } from "./paths.ts";

export interface Theme {
  id: string;
  title: string;
  /** Which way round it is, so the browser can draw its own parts to match. */
  scheme: "dark" | "light";
  /** A colour for each name it changes, such as { accent: "#b45309" }. */
  colors: Record<string, string>;
}

export const THEMES_DIR = here("../themes", import.meta.url);
const TOKENS = here("./web/tokens.css", import.meta.url);
/** The hub's own colours, as tokens.css has them. Always there, and what every other theme starts from. */
const OWN = "dark";
const validate = ajv.compile(themeSchema);

/** The colours a stylesheet names, such as { accent: "#f7941d" }. Anything that is not a colour is not here. */
export function coloursIn(css: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const m of css.matchAll(/^\s*--([a-z-]+):\s*(#[0-9a-f]{3,8})\s*;/gim)) found[m[1]] = m[2];
  return found;
}

/** Red, green, blue and how solid, each from 0 to 1. */
function parts(colour: string): [number, number, number, number] {
  let hex = colour.slice(1);
  if (hex.length < 6) hex = [...hex].map((c) => c + c).join("");
  const at = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return [at(0), at(2), at(4), hex.length === 8 ? at(6) : 1];
}

/** How light a colour is, from 0 to 1, as WCAG counts it. */
function lightness(colour: string): number {
  const [r, g, b] = parts(colour).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** How far apart two colours are, from 1 (the same) to 21 (black on white), as WCAG counts it. */
export function contrast(a: string, b: string): number {
  const [low, high] = [lightness(a), lightness(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/**
 * What has to be readable on what, and by how much. 4.5 is the WCAG AA mark for words; 3 is its mark for
 * large words and for the parts of a control, which is how the accent and the four states are used on a
 * surface. A line between things has no mark: nothing is lost when it is faint.
 */
export const READABLE: { these: string[]; on: string[]; least: number }[] = [
  { these: ["text", "dim"], on: ["chassis", "panel", "well"], least: 4.5 },
  { these: ["on-accent"], on: ["accent", "ok", "warn", "bad", "info"], least: 4.5 },
  { these: ["accent", "ok", "warn", "bad", "info"], on: ["chassis", "panel", "well"], least: 3 },
];
const MEASURED = new Set(READABLE.flatMap((r) => [...r.these, ...r.on]));

/** Each pair that has to be readable, with how far apart a set of colours puts it. */
export function measured(colours: Record<string, string>) {
  return READABLE.flatMap(({ these, on, least }) =>
    these.flatMap((a) => on.map((b) => ({ a, b, least, is: contrast(colours[a], colours[b]) })))
  );
}

/**
 * Hold a theme to the rules. `own` is the hub's own colours, which a theme's are laid over: the check is
 * of what a person would see, so a theme that changes one colour is measured with the rest as they are.
 */
export function checkTheme(candidate: unknown, own: Record<string, string>): Checked<Theme> {
  if (!validate(candidate)) return { ok: false, problem: explain(validate.errors) };
  const theme = candidate as Theme;
  const problems: string[] = [];
  if (theme.id === OWN) problems.push(`"${OWN}" is the hub's own theme and cannot name another`);
  for (const name of Object.keys(theme.colors)) {
    if (!(name in own)) problems.push(`"${name}" is not a colour the hub has`);
    // Two colours can only be measured against each other when neither lets the other show through.
    else if (MEASURED.has(name) && parts(theme.colors[name])[3] < 1) {
      problems.push(`${name} must be solid: only scrim and shadow may be see-through`);
    }
  }
  if (problems.length) return { ok: false, problem: problems.join("; ") };
  for (const m of measured({ ...own, ...theme.colors })) {
    if (m.is < m.least) {
      problems.push(`${m.a} on ${m.b} is ${m.is.toFixed(2)} to 1 and must be at least ${m.least} to 1`);
    }
  }
  if (problems.length) return { ok: false, problem: `hard to read: ${problems.join("; ")}` };
  // Only what the format names is kept: the address of its schema is for an editor, not for the hub.
  return {
    ok: true,
    value: { id: theme.id, title: theme.title, scheme: theme.scheme, colors: theme.colors },
  };
}

export class Themes {
  #themes = new Map<string, Theme>();
  #own: Record<string, string>;

  private constructor(own: Record<string, string>, private kept: Kept, private log: Log) {
    this.#own = own;
    this.#themes.set(OWN, { id: OWN, title: "Dark", scheme: "dark", colors: {} });
  }

  /**
   * Read every theme in a folder. These ship with the hub, so one that does not pass stops the hub from
   * starting, as a capability definition that does not pass would: it is a mistake in the hub itself.
   */
  static async load(dir: string, kept: Kept, log: Log): Promise<Themes> {
    const all = new Themes(coloursIn(await Deno.readTextFile(TOKENS)), kept, log);
    const names: string[] = [];
    try {
      for await (const f of Deno.readDir(dir)) if (f.isFile && f.name.endsWith(".json")) names.push(f.name);
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound)) throw e;
    }
    for (const name of names.sort()) {
      const checked = checkTheme(JSON.parse(await Deno.readTextFile(`${dir}/${name}`)), all.#own);
      if (!checked.ok) throw new Error(`${dir}/${name} is not a theme the hub can use: ${checked.problem}`);
      if (all.#themes.has(checked.value.id)) {
        throw new Error(`${dir}/${name}: there is already a theme called "${checked.value.id}"`);
      }
      all.#themes.set(checked.value.id, checked.value);
    }
    return all;
  }

  /** The hub's own colours, which every theme is laid over. */
  get own(): Record<string, string> {
    return { ...this.#own };
  }

  /** The theme in use. The hub's own when none was chosen, or the one chosen is no longer here. */
  get chosen(): Theme {
    return this.#themes.get(this.kept.get("theme") ?? OWN) ?? this.#themes.get(OWN)!;
  }

  /** Every theme, the hub's own first, each with every colour as it would be seen. */
  list(): Theme[] {
    return [...this.#themes.values()].map((t) => ({ ...t, colors: { ...this.#own, ...t.colors } }));
  }

  choose(id: unknown, by: string): Outcome<{ theme: string }> {
    const theme = typeof id === "string" ? this.#themes.get(id) : undefined;
    if (!theme) return { ok: false, code: "unknown", message: "Theme not found." };
    const before = this.chosen.id;
    if (before !== theme.id) {
      this.kept.set("theme", theme.id);
      this.log.append({
        type: "skillfully.theme.chosen",
        source: "core",
        actor: by,
        via: "admin",
        data: { theme: theme.id, before },
      });
    }
    return { ok: true, theme: theme.id };
  }

  /**
   * The stylesheet every page and screen loads: the hub's own values, then the chosen theme's over them.
   * The file is read each time, like every page of the hub, so a change to it shows on the next load.
   */
  async sheet(): Promise<string> {
    const base = await Deno.readTextFile(TOKENS);
    const { id, scheme, colors } = this.chosen;
    if (id === OWN) return base;
    // Only what checkTheme held to a pattern is written here: the id, a known name, and # with hex digits.
    // Never the title, which is words for a person and could hold the end of a comment.
    const lines = Object.entries(colors).map(([name, value]) => `  --${name}: ${value};`);
    return `${base}\n/* The theme chosen in Settings: ${id}. */\n:root {\n  color-scheme: ${scheme};\n${
      lines.join("\n")
    }\n}\n`;
  }
}
