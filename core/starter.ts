// What a new hub comes with: screens and skills that are plugins like any other, kept in the store, with a
// copy of each carried in the hub's release so that a hub works on its first day with no network.
//
// The hub's repository holds none of them. It names them, in starter.json: each by the package the store
// listed for it, down to the checksum. A release carries those packages beside the list. When a hub starts
// it puts in place any it has never had, as if a superuser had added each from the store, so the store's
// newer versions are offered for them and a superuser can take one away.
//
// What it never does:
//   - put back one a superuser removed
//   - touch one that came from somewhere else, or one that is already as new
//   - let a newer one that could do more than the one here take its place without a superuser's yes
//
// A hub from before this kept its screens in its own folder. When it is updated, the same screens are put
// in place from here under the same names, and everything decided for them stays: their devices, what each
// role may do on them, and the documents people keep with them.

import * as fs from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import type { ScreenManifest, SkillManifest } from "../contract/types.ts";
import type { Log } from "./log.ts";
import { type Package, readPackage } from "./packages.ts";
import type { Origin } from "./registry.ts";
import type { Screens } from "./screens.ts";
import { reachesFurther, screenChange, type ScreensAdded } from "./screens_added.ts";
import type { Skills } from "./skills.ts";

/** One plugin a hub comes with: the package the store listed for it when it was chosen. */
export interface StarterEntry {
  id: string;
  kind: "screen" | "skill";
  version: string;
  /** The change to the store's repository that the package was built from. The store knows it by this. */
  commit: string;
  /** Which way of building packages made it. */
  recipe: number;
  license: string;
  tested: "starts" | "pretend-device" | "real-device";
  /** Where the package is kept. It is written once there and never changed. */
  url: string;
  sha256: string;
  bytes: number;
}

export interface StarterSet {
  /** The store's repository, as its list names it. */
  store: string;
  /**
   * A change to the store's repository at which each plugin here is the package named. The plugins' own
   * tests are taken from there, to be run against this hub (tools/downstream.ts). A hub does not read it.
   */
  source?: string;
  plugins: StarterEntry[];
}

const ID = /^[a-z0-9][a-z0-9-]{1,50}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** Read starter.json. Anything it does not understand is refused, in words that say what. */
export function parseStarter(text: string): StarterSet {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("the list of what a hub comes with is not JSON");
  }
  const set = raw as { store?: unknown; source?: unknown; plugins?: unknown };
  if (!set || typeof set !== "object" || Array.isArray(set)) throw new Error("the list is not an object");
  if (typeof set.store !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(set.store)) {
    throw new Error("the list does not say which store's repository its packages were built from");
  }
  if (set.source !== undefined && (typeof set.source !== "string" || !/^[0-9a-f]{40}$/.test(set.source))) {
    throw new Error("the list's source is not one change to the store's repository");
  }
  if (!Array.isArray(set.plugins)) throw new Error("the list names no plugins");
  const seen = new Set<string>();
  const plugins = set.plugins.map((p: Record<string, unknown>, i) => {
    const at = typeof p?.id === "string" ? p.id.slice(0, 60) : `entry ${i + 1}`;
    const bad = (what: string) => new Error(`${at}: ${what}`);
    if (!p || typeof p !== "object") throw bad("it is not an object");
    if (typeof p.id !== "string" || !ID.test(p.id)) throw bad("its id is not one a plugin can have");
    if (seen.has(p.id)) throw bad("it is named twice");
    seen.add(p.id);
    if (p.kind !== "screen" && p.kind !== "skill") throw bad("it is neither a screen nor a skill");
    if (typeof p.version !== "string" || !VERSION.test(p.version)) throw bad("it has no version");
    if (typeof p.commit !== "string" || !/^[0-9a-f]{40}$/.test(p.commit)) throw bad("it has no commit");
    if (!Number.isInteger(p.recipe) || (p.recipe as number) < 1) {
      throw bad("it does not say how it was built");
    }
    if (typeof p.license !== "string" || !p.license || p.license.length > 60) throw bad("it has no license");
    if (p.tested !== "starts" && p.tested !== "pretend-device" && p.tested !== "real-device") {
      throw bad("it does not say how far it was tried");
    }
    if (typeof p.url !== "string" || !/^https:\/\/[^\s]+$/.test(p.url) || p.url.length > 400) {
      throw bad("it does not say where its package is kept");
    }
    if (typeof p.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(p.sha256)) throw bad("it has no checksum");
    if (!Number.isInteger(p.bytes) || (p.bytes as number) < 1) throw bad("it does not say how big it is");
    return {
      id: p.id,
      kind: p.kind,
      version: p.version,
      commit: p.commit,
      recipe: p.recipe as number,
      license: p.license,
      tested: p.tested,
      url: p.url,
      sha256: p.sha256,
      bytes: p.bytes as number,
    } satisfies StarterEntry;
  });
  return { store: set.store, ...(set.source ? { source: set.source as string } : {}), plugins };
}

/**
 * Read one of the packages a hub comes with, and hold it to what the list says of it: the checksum, then
 * what the package calls itself. Nothing in it is run.
 */
export async function starterPackage(entry: StarterEntry, bytes: Uint8Array): Promise<Package> {
  if (bytes.length !== entry.bytes) {
    throw new Error(`the package for ${entry.id} is ${bytes.length} bytes, and the list says ${entry.bytes}`);
  }
  const pkg = await readPackage(bytes);
  if (pkg.sha256 !== entry.sha256) {
    throw new Error(`the package for ${entry.id} is not the one the list names`);
  }
  if (pkg.about.id !== entry.id) throw new Error(`the package for ${entry.id} says it is ${pkg.about.id}`);
  if (pkg.kind !== entry.kind) throw new Error(`the package for ${entry.id} is not a ${entry.kind}`);
  if (pkg.about.version !== entry.version) {
    throw new Error(`the package for ${entry.id} is version ${pkg.about.version}, not ${entry.version}`);
  }
  return pkg;
}

/** Which of two versions is later: above zero when the first is. Numbers are compared as numbers. */
export function versionOrder(a: string, b: string): number {
  const parts = (v: string) => v.split(/[-+]/)[0].split(".").map((n) => Number(n) || 0);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Where a plugin that came with the hub came from, as the hub's record keeps it: the store's own words. */
export function starterOrigin(set: StarterSet, entry: StarterEntry, pkg: Package, added?: string): Origin {
  return {
    from: "store",
    package: { id: pkg.about.id, name: pkg.about.name, version: pkg.about.version },
    sha256: pkg.sha256,
    added: added ?? new Date().toISOString(),
    starter: true,
    store: {
      id: entry.id,
      repo: set.store,
      commit: entry.commit,
      license: entry.license,
      tested: entry.tested,
      recipe: entry.recipe,
    },
  };
}

/** A newer version that came with the hub and could do more than the one here, kept for a superuser to look at. */
export interface Waiting {
  entry: StarterEntry;
  pkg: Package;
  origin: (added?: string) => Origin;
}

export class Starter {
  #db: DatabaseSync;
  #waiting = new Map<string, Waiting>();
  /** The plugins the list names whose packages are not beside it. A hub run from its source, before a fetch. */
  readonly missing: string[] = [];

  constructor(
    private deps: {
      db: DatabaseSync;
      log: Log;
      screens: Screens;
      screensAdded: ScreensAdded;
      skills: Skills;
      taken: (id: string) => boolean;
      /** The list, and the folder its packages are in. A hub started without them comes with nothing. */
      from?: { file: string; dir: string };
    },
  ) {
    this.#db = deps.db;
    // What this hub has been given from a release, so that one a superuser removed is not given again.
    this.#db.exec(
      "CREATE TABLE IF NOT EXISTS starter_given (id TEXT PRIMARY KEY, version TEXT NOT NULL, at TEXT NOT NULL)",
    );
  }

  /** Whether this hub was ever given this plugin from a release. */
  given(id: string): boolean {
    return !!this.#db.prepare("SELECT 1 FROM starter_given WHERE id = ?").get(id);
  }

  #remember(id: string, version: string): void {
    this.#db.prepare(
      "INSERT INTO starter_given (id, version, at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET version = excluded.version",
    ).run(id, version, new Date().toISOString());
  }

  /**
   * The newer version of a screen that came with this hub and waits for a superuser, when there is one and
   * the screen here is still older than it.
   */
  waiting(id: string): Waiting | undefined {
    const w = this.#waiting.get(id);
    if (!w) return undefined;
    const here = this.deps.screensAdded.origin(id);
    if (!here?.store || here.store.commit === w.entry.commit) return undefined;
    if (versionOrder(w.entry.version, here.package?.version ?? "0") <= 0) return undefined;
    return w;
  }

  /**
   * Put in place what this hub comes with. One that cannot be is logged and left out. It never stops the
   * hub, and nothing here reaches the network.
   */
  async seed(): Promise<void> {
    const src = this.deps.from;
    if (!src) return;
    let set: StarterSet;
    try {
      set = parseStarter(await fs.readFile(src.file, "utf8"));
    } catch (err) {
      // No list at all is a hub that comes with nothing, which is a fine thing to be.
      if ((err as { code?: string }).code === "ENOENT") return;
      this.#refused(src.file, err);
      return;
    }
    const missing = this.missing;
    missing.length = 0;
    for (const entry of set.plugins) {
      try {
        await this.#one(set, entry, src.dir, missing);
      } catch (err) {
        this.#refused(entry.id, err);
      }
    }
    if (missing.length) {
      this.deps.log.append({
        type: "skillfully.starter.missing",
        source: "core",
        data: { plugins: missing, folder: src.dir },
      });
    }
  }

  #refused(subject: string, err: unknown): void {
    this.deps.log.append({
      type: "skillfully.starter.refused",
      source: "core",
      subject,
      data: { message: String((err as Error).message).slice(0, 800) },
    });
  }

  async #load(entry: StarterEntry, dir: string, missing: string[]): Promise<Package | undefined> {
    const bytes = await fs.readFile(`${dir}/${entry.id}.tgz`).catch((err) => {
      if ((err as { code?: string }).code === "ENOENT") return null;
      throw err;
    });
    if (!bytes) {
      missing.push(entry.id);
      return undefined;
    }
    return await starterPackage(entry, new Uint8Array(bytes));
  }

  async #one(set: StarterSet, entry: StarterEntry, dir: string, missing: string[]): Promise<void> {
    const { screens, screensAdded, skills } = this.deps;
    const id = entry.id;
    const kept = entry.kind === "screen" ? screensAdded : skills;
    const has = entry.kind === "screen" ? screens.all.has(id) : skills.all.has(id);
    if (!has) {
      // It was here once and a superuser took it away. That was their decision, and it stands.
      if (this.given(id)) return;
      if (!kept.canAdd) return;
      if (this.deps.taken(id)) throw new Error(`something else on this hub is called ${id}`);
      const pkg = await this.#load(entry, dir, missing);
      if (!pkg) return;
      const origin = starterOrigin(set, entry, pkg);
      if (entry.kind === "screen") await screensAdded.adopt(pkg, origin, this.deps.taken, {});
      else await skills.add(pkg, origin, this.deps.taken, {});
      this.#remember(id, entry.version);
      return;
    }
    const here = kept.origin(id);
    // Loaded from the hub's own folder, or added by a superuser from a file or from another store: theirs.
    if (!here?.store || here.store.repo !== set.store || here.store.id !== id) return;
    if (here.store.commit === entry.commit) return;
    if (versionOrder(entry.version, here.package?.version ?? "0") <= 0) return;
    const pkg = await this.#load(entry, dir, missing);
    if (!pkg) return;
    const origin = (added?: string) => starterOrigin(set, entry, pkg, added ?? here.added);
    if (entry.kind === "screen") {
      const was = screens.all.get(id)!.manifest;
      // A newer one that could do more than the one here waits for a superuser, as one from the store does.
      if (reachesFurther(screenChange(was, pkg.manifest as unknown as ScreenManifest))) {
        this.#waiting.set(id, { entry, pkg, origin });
        return;
      }
      await screensAdded.update(id, pkg, origin(), {});
    } else {
      const was = skills.all.get(id)!.manifest.uses ?? {};
      const now = (pkg.manifest as unknown as SkillManifest).uses ?? {};
      // A skill is offered to an agent by what it uses. One that would use more is left for a superuser.
      const more = Object.entries(now).some(([name, a]) =>
        was[name] === undefined || (a === "write" && was[name] !== "write")
      );
      if (more) return;
      await skills.update(id, pkg, origin(), {});
    }
    this.#remember(id, entry.version);
  }
}
