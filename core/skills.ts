// The skills this hub keeps, and how one is added, replaced and taken away.
//
// A skill is a folder of words: a SKILL.md the hub's agent may be handed, and a plugin.json that says
// what it is. Nothing in it runs, it reaches nothing, and it is allowed nothing, so there is nothing to
// decide about one beyond whether to keep it. Some come with the hub. The rest a superuser added, from the
// store or from a package file, and those live with the hub's data and can be replaced or removed.
//
// Where an added skill came from is the hub's own record, kept in its database. Nothing is ever written
// into a skill's folder but the skill.

import * as fs from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import type { Skill } from "./agent_skills.ts";
import type { Capabilities } from "./capabilities.ts";
import type { Log } from "./log.ts";
import { type Package, writeSkillTo } from "./packages.ts";
import { inspectPlugin } from "./plugins.ts";
import type { Origin } from "./registry.ts";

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

export class Skills {
  /** Every skill the hub keeps, by id: the ones it came with and the ones that were added. */
  readonly all = new Map<string, Skill>();
  #db: DatabaseSync;

  constructor(
    private deps: { db: DatabaseSync; capabilities: Capabilities; log: Log; dataDir?: string },
  ) {
    this.#db = deps.db;
    this.#db.exec("CREATE TABLE IF NOT EXISTS skills_added (id TEXT PRIMARY KEY, origin TEXT NOT NULL)");
  }

  /** Whether this hub has somewhere to keep a skill that is added to it. */
  get canAdd(): boolean {
    return !!this.deps.dataDir;
  }

  #root(): string {
    return `${this.deps.dataDir!.replace(/[\\/]$/, "")}/plugins`;
  }

  /** Where an added skill came from. Nothing for one that came with the hub. */
  origin(id: string): Origin | undefined {
    const row = this.#db.prepare("SELECT origin FROM skills_added WHERE id = ?").get(id) as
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
      "INSERT INTO skills_added (id, origin) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET origin = excluded.origin",
    ).run(id, JSON.stringify(origin));
  }

  /**
   * Keep a package that is a skill. It is written beside the hub's data, checked like any plugin folder,
   * and there for the agent's next question. `taken` says whether anything on this hub has its id.
   */
  async add(pkg: Package, origin: Origin, taken: (id: string) => boolean, who: Who): Promise<Skill> {
    if (pkg.kind !== "skill") throw new Error("the package is not a skill");
    const id = pkg.about.id;
    if (this.all.has(id)) throw new Error("this hub already has that skill");
    if (taken(id)) throw new Error(`something else on this hub is called ${id}`);
    const dir = `${this.#root()}/${id}`;
    if (await fs.stat(dir).catch(() => null)) throw new Error(`there is already a folder for ${id}`);
    try {
      await writeSkillTo(pkg, dir);
      const checked = await inspectPlugin(dir, this.deps.capabilities);
      if (checked.manifest.kind !== "skill") throw new Error("the package is not a skill");
      const skill = { manifest: checked.manifest, dir: checked.dir };
      this.#record(id, origin);
      this.all.set(id, skill);
      this.deps.log.append({
        type: "skillfully.plugin.added",
        source: "core",
        subject: id,
        ...who,
        data: {
          kind: "skill",
          name: skill.manifest.name,
          module: id,
          version: pkg.about.version,
          sha256: pkg.sha256,
          from: from(origin),
        },
      });
      return skill;
    } catch (err) {
      await fs.rm(dir, { recursive: true }).catch(() => {});
      throw err;
    }
  }

  /**
   * Replace an added skill with another version of it. The new one is written and checked beside the old
   * one first, so a package that is refused changes nothing.
   */
  async update(id: string, pkg: Package, origin: Origin, who: Who): Promise<Skill> {
    const was = this.all.get(id), came = this.origin(id);
    if (!was || !came) throw new Error("this skill came with the hub and cannot be replaced");
    if (pkg.kind !== "skill" || pkg.about.id !== id) throw new Error("the package is not this skill");
    const scratch = `${this.deps.dataDir!.replace(/[\\/]$/, "")}/run`;
    const staged = `${scratch}/update-${id}`, old = `${scratch}/old-${id}`;
    await fs.mkdir(scratch, { recursive: true });
    await fs.rm(staged, { recursive: true }).catch(() => {});
    await fs.rm(old, { recursive: true }).catch(() => {});
    let manifest: Skill["manifest"];
    try {
      await writeSkillTo(pkg, staged);
      const checked = await inspectPlugin(staged, this.deps.capabilities);
      if (checked.manifest.kind !== "skill") throw new Error("the package is not a skill");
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
    const skill = { manifest, dir: was.dir };
    this.#record(id, origin);
    this.all.set(id, skill);
    this.deps.log.append({
      type: "skillfully.plugin.updated",
      source: "core",
      subject: id,
      ...who,
      data: {
        kind: "skill",
        name: manifest.name,
        from: { version: came.package?.version ?? null, sha256: came.sha256 ?? null },
        to: { version: pkg.about.version, sha256: pkg.sha256 },
        source: from(origin),
      },
    });
    return skill;
  }

  /** Take an added skill, and the record of where it came from, away. */
  async remove(id: string, who: Who): Promise<void> {
    const skill = this.all.get(id);
    if (!skill || !this.origin(id)) throw new Error("this skill came with the hub and cannot be removed");
    this.all.delete(id);
    this.#db.prepare("DELETE FROM skills_added WHERE id = ?").run(id);
    await fs.rm(skill.dir, { recursive: true }).catch(() => {});
    this.deps.log.append({
      type: "skillfully.plugin.removed",
      source: "core",
      subject: id,
      ...who,
      data: { kind: "skill", name: skill.manifest.name },
    });
  }
}
