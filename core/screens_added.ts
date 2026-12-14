// The screens a superuser added to this hub, and how one is added, replaced and taken away.
//
// A screen is pages a person's browser shows, shut in a frame that can reach only the hub. Some come with
// the hub. The rest a superuser added, from the store or from a package file, and those live with the hub's
// data and can be replaced or removed.
//
// Adding a screen gives nobody anything. It has no devices until a superuser chooses some for it, and
// nobody but a superuser can open it until a role switches on one of its abilities. What it can ever use is
// what its manifest says, and that is shown before it is added and again, where it differs, before a newer
// version takes its place.
//
// Where an added screen came from is the hub's own record, kept in its database. Nothing is ever written
// into a screen's folder but the screen.

import * as fs from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import type { Ability, Allows, ScreenManifest } from "../contract/types.ts";
import type { Accounts } from "./accounts.ts";
import type { Approvals } from "./approvals.ts";
import type { Capabilities } from "./capabilities.ts";
import type { Log } from "./log.ts";
import { type Package, writeScreenTo } from "./packages.ts";
import { inspectPlugin } from "./plugins.ts";
import type { Origin } from "./registry.ts";
import type { Screen, Screens } from "./screens.ts";

interface Who {
  actor?: string;
  via?: string;
}

/** Some systems hold on to a folder for a moment after it was last read. */
async function patiently<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0;; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= 20) throw err;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
}

const from = (origin: Origin) =>
  origin.store
    ? `${
      origin.starter ? "this hub's release" : "the store"
    }, built from ${origin.store.repo} at ${origin.store.commit}`
    : "a package file";

const access = (a: Allows): string => (typeof a === "string" ? a : a.access);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** An ability, less the words that describe it: what it lets a person do. */
const allowed = (a: Ability) =>
  Object.fromEntries(Object.entries(a.allows).sort(([x], [y]) => (x < y ? -1 : 1)));
/** Whether what is allowed on one capability now goes past what was: something new, changing, or more values. */
function allowsMore(was: Allows | undefined, now: Allows): boolean {
  if (was === undefined) return true;
  if (access(now) === "write" && access(was) !== "write") return true;
  // All of it where it was only the values named, or a value that was not named.
  if (typeof was === "string") return false;
  return typeof now === "string" || now.keys.some((k) => !was.keys.includes(k));
}
/** Whether an ability would let a person do anything it does not let them do now. */
const goesFurther = (was: Ability, now: Ability) =>
  Object.entries(now.allows).some(([name, a]) => allowsMore(was.allows[name], a));

/** What differs in what two versions of a screen can do. */
export interface ScreenChange {
  /** What it can use that it could not, by capability: anything new, or changing where it could only read. */
  usesMore: { name: string; access: string }[];
  /** What it no longer uses. */
  usesLess: string[];
  /** Abilities a role may already switch on, that would now allow more than they do. */
  abilitiesMore: { id: string; title: string }[];
  /** Abilities that would allow something else, and nothing more. */
  abilitiesLess: { id: string; title: string }[];
  abilitiesAdded: { id: string; title: string }[];
  abilitiesRemoved: { id: string; title: string }[];
}

/**
 * What a newer version of a screen could do that the one here cannot, and what it no longer could. A role
 * names an ability by its id, so an ability that keeps its id and allows more is more for everyone who has
 * it. That is put in front of a superuser before the newer version takes the older one's place. An ability
 * that is new does nothing until a role switches it on.
 */
export function screenChange(was: ScreenManifest, now: ScreenManifest): ScreenChange {
  const title = (a: Ability) => ({ id: a.id, title: a.title });
  const old = new Map(was.abilities.map((a) => [a.id, a]));
  const next = new Map(now.abilities.map((a) => [a.id, a]));
  return {
    usesMore: Object.entries(now.uses)
      .filter(([name, a]) => was.uses[name] === undefined || (a === "write" && was.uses[name] !== "write"))
      .map(([name, a]) => ({ name, access: a })),
    usesLess: Object.keys(was.uses).filter((name) => now.uses[name] === undefined),
    abilitiesMore: now.abilities.filter((a) => old.has(a.id) && goesFurther(old.get(a.id)!, a)).map(title),
    abilitiesLess: now.abilities.filter((a) =>
      old.has(a.id) && !goesFurther(old.get(a.id)!, a) && !same(allowed(old.get(a.id)!), allowed(a))
    ).map(title),
    abilitiesAdded: now.abilities.filter((a) => !old.has(a.id)).map(title),
    abilitiesRemoved: was.abilities.filter((a) => !next.has(a.id)).map(title),
  };
}

/** Whether a newer version could do anything the one here cannot. */
export const reachesFurther = (c: ScreenChange): boolean =>
  c.usesMore.length > 0 || c.abilitiesMore.length > 0;

/** The most a screen says it can use of one capability, for the log. */
const usesOf = (m: ScreenManifest) =>
  Object.fromEntries(Object.entries(m.uses).map(([k, v]) => [k, access(v)]));

export class ScreensAdded {
  #db: DatabaseSync;

  constructor(
    private deps: {
      db: DatabaseSync;
      capabilities: Capabilities;
      log: Log;
      screens: Screens;
      approvals: Approvals;
      accounts: Accounts;
      dataDir?: string;
    },
  ) {
    this.#db = deps.db;
    this.#db.exec("CREATE TABLE IF NOT EXISTS screens_added (id TEXT PRIMARY KEY, origin TEXT NOT NULL)");
  }

  /** Whether this hub has somewhere to keep a screen that is added to it. */
  get canAdd(): boolean {
    return !!this.deps.dataDir;
  }

  #root(): string {
    return `${this.deps.dataDir!.replace(/[\\/]$/, "")}/plugins`;
  }

  /** Where an added screen came from. Nothing for one that came with the hub. */
  origin(id: string): Origin | undefined {
    const row = this.#db.prepare("SELECT origin FROM screens_added WHERE id = ?").get(id) as
      | { origin: string }
      | undefined;
    if (!row) return undefined;
    try {
      const raw = JSON.parse(row.origin);
      return raw && typeof raw === "object" ? raw as Origin : undefined;
    } catch {
      return undefined;
    }
  }

  #record(id: string, origin: Origin): void {
    this.#db.prepare(
      "INSERT INTO screens_added (id, origin) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET origin = excluded.origin",
    ).run(id, JSON.stringify(origin));
  }

  /**
   * Keep a package that is a screen. It is written beside the hub's data and checked like any plugin
   * folder. Nothing is decided for it: it has no devices, and no role allows anything on it. `taken` says
   * whether anything on this hub has its id.
   */
  add(pkg: Package, origin: Origin, taken: (id: string) => boolean, who: Who): Promise<Screen> {
    return this.#put(pkg, origin, taken, who, false);
  }

  /**
   * Keep a screen that comes with the hub. It is kept exactly as one that was added is, with one
   * difference: what was decided for a screen of this name stays. A hub from before screens came this way
   * held the same screens in its own folder, and its people's devices and roles for them are theirs.
   */
  adopt(pkg: Package, origin: Origin, taken: (id: string) => boolean, who: Who): Promise<Screen> {
    return this.#put(pkg, origin, taken, who, true);
  }

  async #put(
    pkg: Package,
    origin: Origin,
    taken: (id: string) => boolean,
    who: Who,
    keep: boolean,
  ): Promise<Screen> {
    if (pkg.kind !== "screen") throw new Error("the package is not a screen");
    const id = pkg.about.id;
    const { screens } = this.deps;
    if (screens.all.has(id)) throw new Error("this hub already has that screen");
    if (taken(id)) throw new Error(`something else on this hub is called ${id}`);
    const dir = `${this.#root()}/${id}`;
    if (await fs.stat(dir).catch(() => null)) throw new Error(`there is already a folder for ${id}`);
    try {
      await writeScreenTo(pkg, dir);
      const checked = await inspectPlugin(dir, this.deps.capabilities);
      if (checked.manifest.kind !== "screen") throw new Error("the package is not a screen");
      const screen = { manifest: checked.manifest, dir: checked.dir };
      // Whatever was once decided for something of this name is not carried over to this.
      // A screen that comes with the hub keeps it: see adopt.
      if (!keep) {
        this.deps.approvals.set(who.actor ?? "core", id, []);
        this.deps.accounts.forgetScreen(who.actor ?? "core", id, "a screen of that name was added");
      }
      this.#record(id, origin);
      screens.all.set(id, screen);
      this.deps.log.append({
        type: "skillfully.plugin.added",
        source: "core",
        subject: id,
        ...who,
        data: {
          kind: "screen",
          name: screen.manifest.name,
          module: id,
          version: pkg.about.version,
          sha256: pkg.sha256,
          from: from(origin),
          uses: usesOf(screen.manifest),
        },
      });
      return screen;
    } catch (err) {
      await fs.rm(dir, { recursive: true }).catch(() => {});
      throw err;
    }
  }

  /**
   * Replace an added screen with another version of it. The new one is written and checked beside the old
   * one first, so a package that is refused changes nothing. Whoever has it open is sent back for the new
   * one. Its devices, its documents and what roles allow on it stay as they are.
   */
  async update(id: string, pkg: Package, origin: Origin, who: Who): Promise<Screen> {
    const { screens } = this.deps;
    const was = screens.all.get(id), came = this.origin(id);
    if (!was || !came) throw new Error("this screen came with the hub and cannot be replaced");
    if (pkg.kind !== "screen" || pkg.about.id !== id) throw new Error("the package is not this screen");
    const scratch = `${this.deps.dataDir!.replace(/[\\/]$/, "")}/run`;
    const staged = `${scratch}/update-${id}`, old = `${scratch}/old-${id}`;
    await fs.mkdir(scratch, { recursive: true });
    await fs.rm(staged, { recursive: true }).catch(() => {});
    await fs.rm(old, { recursive: true }).catch(() => {});
    let manifest: ScreenManifest;
    try {
      await writeScreenTo(pkg, staged);
      const checked = await inspectPlugin(staged, this.deps.capabilities);
      if (checked.manifest.kind !== "screen") throw new Error("the package is not a screen");
      manifest = checked.manifest;
    } catch (err) {
      await fs.rm(staged, { recursive: true }).catch(() => {});
      throw err;
    }
    await patiently(() => fs.rename(was.dir, old));
    try {
      await patiently(() => fs.rename(staged, was.dir));
    } catch {
      await patiently(() => fs.rename(old, was.dir));
      await fs.rm(staged, { recursive: true }).catch(() => {});
      throw new Error("the new version could not be put in place, so the one that was here is still here");
    }
    await fs.rm(old, { recursive: true }).catch(() => {});
    const screen = { manifest, dir: was.dir };
    const change = screenChange(was.manifest, manifest);
    this.#record(id, origin);
    screens.all.set(id, screen);
    // A device it was given and can no longer use is no longer its.
    const still = new Set(screens.eligible(manifest).map((h) => h.id));
    const had = this.deps.approvals.of(id);
    if (had.some((d) => !still.has(d))) {
      this.deps.approvals.set(who.actor ?? "core", id, had.filter((d) => still.has(d)));
    }
    // Whoever has it open is connected under the old one. Their page opens the new one.
    screens.dropScreen(id);
    this.deps.log.append({
      type: "skillfully.plugin.updated",
      source: "core",
      subject: id,
      ...who,
      data: {
        kind: "screen",
        name: manifest.name,
        from: { version: came.package?.version ?? null, sha256: came.sha256 ?? null },
        to: { version: pkg.about.version, sha256: pkg.sha256 },
        source: from(origin),
        uses: usesOf(manifest),
        ...(reachesFurther(change) ? { reachesFurther: change } : {}),
      },
    });
    return screen;
  }

  /**
   * Take an added screen away: its pages, the record of where it came from, the devices it was given, and
   * what any role allowed on it. The documents people kept with it are data and stay where they are.
   */
  async remove(id: string, who: Who): Promise<{ roles: string[] }> {
    const { screens } = this.deps;
    const screen = screens.all.get(id);
    if (!screen || !this.origin(id)) throw new Error("this screen came with the hub and cannot be removed");
    screens.all.delete(id);
    screens.dropScreen(id);
    this.deps.approvals.set(who.actor ?? "core", id, []);
    const roles = this.deps.accounts.forgetScreen(who.actor ?? "core", id);
    this.#db.prepare("DELETE FROM screens_added WHERE id = ?").run(id);
    await fs.rm(screen.dir, { recursive: true }).catch(() => {});
    this.deps.log.append({
      type: "skillfully.plugin.removed",
      source: "core",
      subject: id,
      ...who,
      data: { kind: "screen", name: screen.manifest.name, roles: roles.length },
    });
    return { roles };
  }
}
