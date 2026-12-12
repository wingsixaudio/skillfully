// Themes: other values for the hub's colors.
//
// The hub's colors are named once, in core/web/tokens.css, and every page and screen uses them by name.
// A theme is a small file of data: a color for each name it changes. It is not a stylesheet and holds no
// code, so the most a theme from anyone can do is recolor.
//
// A theme is checked before it is ever used: only names the hub has, only colors written as # and hex
// digits, and words that can still be read on what they sit on. The one chosen in Settings is served
// from the same /_hub/tokens.css everything already loads, after the hub's own values, so no page and no
// screen has to know that themes exist.
//
// Some themes ship with the hub, in themes/. A superuser can add others from a file, which the hub keeps
// in its database. Both kinds are held to the same rules, and those rules are all a store would need.

import * as fs from "node:fs/promises";
import { ajv, type Checked, explain } from "../contract/mod.ts";
import themeSchema from "../contract/v1/theme.schema.json" with { type: "json" };
import type { Outcome } from "./accounts.ts";
import type { Kept } from "./kept.ts";
import type { Log } from "./log.ts";
import { here } from "./paths.ts";

export interface Theme {
  id: string;
  title: string;
  /** Which way around it is, so the browser can draw its own parts to match. */
  scheme: "dark" | "light";
  /** A color for each name it changes, such as { accent: "#b45309" }. */
  colors: Record<string, string>;
}

/** A theme with where it is from: one that ships with the hub, or one a superuser added from a file. */
export interface Shown extends Theme {
  /** Added on this hub, so it can be removed here. */
  added: boolean;
}

export const THEMES_DIR = here("../themes", import.meta.url);
/** Where a theme added on this hub is kept, by its id. */
const ADDED = "theme.added.";
/** How many themes a hub holds beyond its own, and how long a theme file may be. Both far more than needed. */
const ADDED_MOST = 50;
export const THEME_FILE_MAX = 8000;
const TOKENS = here("./web/tokens.css", import.meta.url);
/** The hub's own colors, as tokens.css has them. Always there, and what every other theme starts from. */
const OWN = "dark";
const validate = ajv.compile(themeSchema);

/** The colors a stylesheet names, such as { accent: "#f7941d" }. Anything that is not a color is not here. */
export function colorsIn(css: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const m of css.matchAll(/^\s*--([a-z-]+):\s*(#[0-9a-f]{3,8})\s*;/gim)) found[m[1]] = m[2];
  return found;
}

/** Red, green, blue and how solid, each from 0 to 1. */
function parts(color: string): [number, number, number, number] {
  let hex = color.slice(1);
  if (hex.length < 6) hex = [...hex].map((c) => c + c).join("");
  const at = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return [at(0), at(2), at(4), hex.length === 8 ? at(6) : 1];
}

/** How light a color is, from 0 to 1, as WCAG counts it. */
function lightness(color: string): number {
  const [r, g, b] = parts(color).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** How far apart two colors are, from 1 (the same) to 21 (black on white), as WCAG counts it. */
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

/** Each pair that has to be readable, with how far apart a set of colors puts it. */
export function measured(colors: Record<string, string>) {
  return READABLE.flatMap(({ these, on, least }) =>
    these.flatMap((a) => on.map((b) => ({ a, b, least, is: contrast(colors[a], colors[b]) })))
  );
}

/**
 * Hold a theme to the rules. `own` is the hub's own colors, which a theme's are laid over: the check is
 * of what a person would see, so a theme that changes one color is measured with the rest as they are.
 */
export function checkTheme(candidate: unknown, own: Record<string, string>): Checked<Theme> {
  if (!validate(candidate)) return { ok: false, problem: explain(validate.errors) };
  const theme = candidate as Theme;
  const problems: string[] = [];
  if (theme.id === OWN) problems.push(`"${OWN}" is the hub's own theme and cannot name another`);
  for (const name of Object.keys(theme.colors)) {
    if (!(name in own)) problems.push(`"${name}" is not a color the hub has`);
    // Two colors can only be measured against each other when neither lets the other show through.
    else if (MEASURED.has(name) && parts(theme.colors[name])[3] < 1) {
      problems.push(`${name} must be solid: only scrim and shadow may be see-through`);
    }
  }
  if (problems.length) return { ok: false, problem: problems.join("; ") };
  const seen = { ...own, ...theme.colors };
  // The browser draws its own parts by which way around a theme says it is, so it has to be that way around.
  const [page, words] = [lightness(seen.chassis), lightness(seen.text)];
  if (page !== words && (page < words) !== (theme.scheme === "dark")) {
    return {
      ok: false,
      problem: `it says it is ${theme.scheme}, and its page is ${
        page < words ? "darker" : "lighter"
      } than its words`,
    };
  }
  for (const m of measured(seen)) {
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
  /** The ids of the themes added on this hub. The rest ship with it. */
  #added = new Set<string>();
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
    const all = new Themes(colorsIn(await fs.readFile(TOKENS, "utf8")), kept, log);
    const names: string[] = [];
    try {
      for (const f of await fs.readdir(dir, { withFileTypes: true })) {
        if (f.isFile() && f.name.endsWith(".json")) names.push(f.name);
      }
    } catch (e) {
      if ((e as { code?: string }).code !== "ENOENT") throw e;
    }
    for (const name of names.sort()) {
      const checked = checkTheme(JSON.parse(await fs.readFile(`${dir}/${name}`, "utf8")), all.#own);
      if (!checked.ok) throw new Error(`${dir}/${name} is not a theme the hub can use: ${checked.problem}`);
      if (all.#themes.has(checked.value.id)) {
        throw new Error(`${dir}/${name}: there is already a theme called "${checked.value.id}"`);
      }
      all.#themes.set(checked.value.id, checked.value);
    }
    // Then the ones added on this hub. Each is checked again, because the hub's own colors or the marks
    // may have changed since it was added. One that no longer passes is left out and kept, with why in the
    // log: a later version may take it again, and it stopped nothing from starting.
    for (const name of kept.names(ADDED)) {
      let checked: Checked<Theme>;
      try {
        checked = checkTheme(JSON.parse(kept.get(name) ?? ""), all.#own);
      } catch {
        checked = { ok: false, problem: "not JSON" };
      }
      const id = name.slice(ADDED.length);
      if (checked.ok && checked.value.id === id && !all.#themes.has(id)) {
        all.#themes.set(id, checked.value);
        all.#added.add(id);
      } else {
        log.append({
          type: "skillfully.theme.refused",
          source: "core",
          data: {
            theme: id,
            problem: checked.ok ? "a theme with this id ships with the hub" : checked.problem,
          },
        });
      }
    }
    return all;
  }

  /** The hub's own colors, which every theme is laid over. */
  get own(): Record<string, string> {
    return { ...this.#own };
  }

  /** The theme in use. The hub's own when none was chosen, or the one chosen is no longer here. */
  get chosen(): Theme {
    return this.#themes.get(this.kept.get("theme") ?? OWN) ?? this.#themes.get(OWN)!;
  }

  /** Every theme, the hub's own first, each with every color as it would be seen. */
  list(): Shown[] {
    return [...this.#themes.values()].map((t) => ({
      ...t,
      colors: { ...this.#own, ...t.colors },
      added: this.#added.has(t.id),
    }));
  }

  /**
   * Add a theme from the text of a file a superuser chose, or put a newer copy of one added before in its
   * place. It is held to the same rules as one that ships with the hub, and nothing of it is kept unless it
   * passes. Adding does not choose it.
   */
  add(text: unknown, by: string): Outcome<{ theme: string; title: string }> {
    const no = (message: string) => ({ ok: false as const, code: "invalid", message });
    if (typeof text !== "string" || !text.trim()) return no("Choose a theme file.");
    if (text.length > THEME_FILE_MAX) return no("File too large for a theme.");
    let candidate: unknown;
    try {
      candidate = JSON.parse(text);
    } catch {
      return no("Not a theme file: invalid JSON.");
    }
    const checked = checkTheme(candidate, this.#own);
    if (!checked.ok) return no(`Theme not added: ${checked.problem}.`);
    const { id, title } = checked.value;
    const again = this.#added.has(id);
    if (this.#themes.has(id) && !again) return no(`A theme with the ID "${id}" comes with the hub.`);
    if (!again && this.#added.size >= ADDED_MOST) return no(`Limit reached: ${ADDED_MOST} added themes.`);
    this.kept.set(ADDED + id, JSON.stringify(checked.value));
    this.#themes.set(id, checked.value);
    this.#added.add(id);
    this.log.append({
      type: again ? "skillfully.theme.replaced" : "skillfully.theme.added",
      source: "core",
      actor: by,
      via: "admin",
      data: { theme: id },
    });
    return { ok: true, theme: id, title };
  }

  /** Take away a theme that was added here. If it was the one in use, the hub goes back to its own. */
  remove(id: unknown, by: string): Outcome<{ theme: string }> {
    if (typeof id !== "string" || !this.#themes.has(id)) {
      return { ok: false, code: "unknown", message: "Theme not found." };
    }
    if (!this.#added.has(id)) {
      return { ok: false, code: "built_in", message: "Themes that come with the hub cannot be removed." };
    }
    const wasChosen = this.chosen.id === id;
    this.#themes.delete(id);
    this.#added.delete(id);
    this.kept.remove(ADDED + id);
    // So that a theme added later under the same id is not in use the moment it arrives.
    if (wasChosen) this.kept.set("theme", OWN);
    this.log.append({
      type: "skillfully.theme.removed",
      source: "core",
      actor: by,
      via: "admin",
      data: { theme: id, ...(wasChosen ? { wasChosen: true } : {}) },
    });
    return { ok: true, theme: this.chosen.id };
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
    const base = await fs.readFile(TOKENS, "utf8");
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
