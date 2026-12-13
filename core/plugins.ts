// Checking a plugin folder before the hub will have anything to do with it.
// The hub and the `check-plugin` command both use this, so a contributor sees
// exactly what the hub would say.

import * as fs from "node:fs/promises";
import type { Manifest, Note } from "../contract/mod.ts";
import { abilitiesProblem, ANY, DOCUMENTS, RESERVED } from "./access.ts";
import { parts as skillParts, SKILL_MAX } from "./agent_skills.ts";
import type { Capabilities } from "./capabilities.ts";
import { realPath } from "./paths.ts";
import { readNotes } from "./notes.ts";
import { inspectImports, loadManifest } from "./process.ts";
import { runtimeOf } from "./runtimes.ts";

export interface Inspected {
  manifest: Manifest;
  /** The folder's real location, with any links followed. */
  dir: string;
  /** Things that are allowed but that the author probably did not intend. */
  warnings: string[];
  /** For a driver that has them: what it says about its values. */
  notes?: Note[];
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await fs.stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Read and check one plugin folder. Throws with a plain reason when the plugin cannot be accepted. */
/** The most a screen's files about its documents may be, in bytes: the words, and the schema. */
export const DOCUMENT_FILE_MAX = { about: 24_000, schema: 64_000 };

export async function inspectPlugin(
  dir: string,
  capabilities: Capabilities,
  opts: { imports?: boolean } = {},
): Promise<Inspected> {
  const manifest = await loadManifest(dir);
  const real = await realPath(dir);
  const warnings: string[] = [];

  if (!(await isFile(`${real}/${manifest.entry}`))) {
    throw new Error(`${manifest.id}: its entry file ${manifest.entry} is missing`);
  }
  if (!manifest.description) {
    warnings.push("it has no description, so nobody can tell what it is before installing it");
  }
  if (!manifest.license) warnings.push("it names no license");

  if (manifest.kind === "driver") {
    runtimeOf(manifest); // throws when this hub has nothing that runs it
    const problem = capabilities.declaredProblem(manifest.capabilities);
    if (problem) throw new Error(`${manifest.id}: ${problem}`);
    // What it says about its values has to be there and has to be notes, or people and an agent would be
    // told nothing with no sign of why.
    const notes = readNotes(real, manifest);
    // A note that could never be about anything is a slip of its author's: a kind of value the hub has no
    // place for under that capability.
    for (const note of notes) {
      const parts = note.key.split("/");
      const fits = (capabilities.get(parts[0])?.def.values ?? []).some((v) => {
        const want = v.key.split("/");
        return want.length === parts.length - 1 &&
          want.every((w, i) => w.startsWith("{") || parts[i + 1].includes("*") || w === parts[i + 1]);
      });
      if (!fits) warnings.push(`its note about "${note.key}" fits no kind of value a ${parts[0]} has`);
    }
    if (opts.imports) await inspectImports(real, manifest);
    return { manifest, dir: real, warnings, ...(notes.length ? { notes } : {}) };
  }

  for (const name of Object.keys(manifest.uses ?? {})) {
    if (!RESERVED.includes(name) && !capabilities.get(name)) {
      throw new Error(`${manifest.id} uses "${name}", which this hub has no definition for`);
    }
  }

  if (manifest.kind === "screen") {
    const problem = abilitiesProblem(manifest);
    if (problem) throw new Error(`${manifest.id}: ${problem}`);
    const used = new Set(manifest.abilities.flatMap((a) => Object.keys(a.allows)));
    for (const name of Object.keys(manifest.uses)) {
      if (!used.has(name)) warnings.push(`it lists "${name}" under uses, but no ability needs it`);
    }
    if (ANY in manifest.uses) {
      warnings.push(
        `it asks for every kind of device on the connections it is approved for (${manifest.uses[ANY]})`,
      );
    }
    // A screen has no network. Anything it tries to load from elsewhere will silently fail, so say so now.
    const page = await fs.readFile(`${real}/${manifest.entry}`, "utf8");
    const outside = [...page.matchAll(/(?:src|href)\s*=\s*["'](https?:)?\/\/[^"']+["']/gi)].map((m) => m[0]);
    if (outside.length) {
      warnings.push(
        `its page loads from other sites, which the sandbox blocks: ${outside.slice(0, 3).join(", ")}`,
      );
    }
    // The files it says describe its documents have to be there, and the schema has to be one.
    for (const [what, name] of Object.entries(manifest.documents ?? {})) {
      let text: string;
      try {
        text = await fs.readFile(`${real}/${name}`, "utf8");
      } catch {
        throw new Error(
          `${manifest.id}: it names ${name} for its documents' ${what}, and there is no such file`,
        );
      }
      // The agent is handed these whole or not at all. One that is too long would mean it is told nothing
      // of how the screen's documents are written, with no sign of why, so it is said here instead.
      const most = DOCUMENT_FILE_MAX[what as keyof typeof DOCUMENT_FILE_MAX];
      const size = new TextEncoder().encode(text).length;
      if (most && size > most) {
        throw new Error(
          `${manifest.id}: ${name} is ${size} bytes, and what says how a screen's documents are written can be ${most} at most`,
        );
      }
      if (what !== "schema") continue;
      try {
        if (typeof JSON.parse(text) !== "object") throw new Error("not an object");
      } catch {
        throw new Error(
          `${manifest.id}: ${name} is named as the schema of its documents, and is not a JSON Schema`,
        );
      }
    }
    if (manifest.documents && !(DOCUMENTS in manifest.uses)) {
      warnings.push(`it says how its documents are written, but does not list "documents" under uses`);
    }
    return { manifest, dir: real, warnings };
  }

  // Agent Skills format: the file opens with a name and a description an agent can read.
  const text = await fs.readFile(`${real}/SKILL.md`, "utf8");
  if (!skillParts(text)) {
    throw new Error(`${manifest.id}: SKILL.md must open with a name and a description`);
  }
  // The agent is handed a skill whole or not at all, so one that is too long is said to be here.
  const size = new TextEncoder().encode(text).length;
  if (size > SKILL_MAX) {
    throw new Error(`${manifest.id}: SKILL.md is ${size} bytes, and a skill can be ${SKILL_MAX} at most`);
  }
  return { manifest, dir: real, warnings };
}
