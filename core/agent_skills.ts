// The skills a hub keeps, as its agent is offered them.
//
// A skill is a written way of doing one kind of job: a SKILL.md in a plugin of kind "skill", in the open
// Agent Skills format. It is words. It brings no tool, and it cannot widen what a run may see or change:
// those are settled before the model reads a word of it, by what the agent holds and by what the person
// asking may do. A skill is offered in a run only when that run can already do what the skill says it
// needs, so the agent is not handed a way of doing something it would only be refused.
//
// Whoever runs the hub chose to keep each skill here. That is why the hub tells the model it may work the
// way a skill says, which it says of nothing else a plugin wrote.

import * as fs from "node:fs/promises";
import type { SkillManifest } from "../contract/types.ts";
import { AGENT, ANY, DOCUMENTS } from "./access.ts";
import type { Looked, Looking } from "./agent_tools.ts";
import type { Tool } from "./model.ts";
import { printable } from "./packages.ts";

export interface Skill {
  manifest: SkillManifest;
  dir: string;
}

/**
 * The most a skill's SKILL.md may be, in bytes. It is handed to the model whole or not at all: half a
 * way of doing something is worse than none.
 */
export const SKILL_MAX = 20_000;
/** How much of what a skill says it is for is shown in the list of them. */
const WHEN_MAX = 500;

/** What a SKILL.md says at its top, and the rest of it. Null when it does not open the way one must. */
export function parts(text: string): { name: string; description: string; body: string } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return null;
  const said = (key: string) => new RegExp(`^${key}:[ \\t]*(\\S.*)$`, "m").exec(m[1])?.[1].trim() ?? "";
  const unquoted = (s: string) => s.replace(/^(["'])(.*)\1$/, "$2");
  const name = unquoted(said("name")), description = unquoted(said("description"));
  return name && description ? { name, description, body: text.slice(m[0].length) } : null;
}

/** A skill's own text, read from its folder as it is now. Null when it is not there, or is too much. */
async function read(skill: Skill): Promise<ReturnType<typeof parts>> {
  try {
    const path = `${skill.dir}/SKILL.md`;
    const info = await fs.lstat(path);
    if (!info.isFile() || info.size > SKILL_MAX) return null;
    return parts(await fs.readFile(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Can this run do what the skill says it needs? A skill that needs the log is for a run that may read
 * the log. One that needs a kind of device is for a run with such a device in reach. One that changes
 * things is for a run that may ask for changes.
 */
function fits(skill: Skill, l: Looking, acts: boolean): boolean {
  for (const [name, access] of Object.entries(skill.manifest.uses ?? {})) {
    if (access === "write" && !acts) return false;
    if (name === "log") {
      if (!l.readsLog) return false;
    } else if (name === DOCUMENTS) {
      if (!l.kept.screens().length) return false;
    } else if (name === AGENT) {
      continue;
    } else if (name === ANY) {
      if (!l.hosts().length) return false;
    } else if (!l.hosts().some((h) => name in h.capabilities && l.sees(h.id, name))) {
      return false;
    }
  }
  return true;
}

/** The skills on offer in a run, by id. */
export function offered(l: Looking, acts: boolean): Skill[] {
  return (l.skills?.() ?? []).filter((s) => fits(s, l, acts)).sort((a, b) =>
    a.manifest.id.localeCompare(b.manifest.id)
  );
}

const LIST: Tool = {
  name: "skills",
  description:
    "List the skills this hub keeps that this run can use: written ways of doing particular jobs, chosen by whoever runs the hub. Each has an id, a name and what it is for. Read one with read_skill before you work the way it says.",
  input: { type: "object", additionalProperties: false, properties: {} },
};
const READ: Tool = {
  name: "read_skill",
  description: "Read one skill whole, by its id from skills.",
  input: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: { id: { type: "string", description: "The skill's id, as skills gave it." } },
  },
};

/** The tools that are the skills, on offer when the run has a skill it can use. */
export function skillTools(l: Looking, acts: boolean): Tool[] {
  return offered(l, acts).length ? [LIST, READ] : [];
}

/** Answer one of those tools. Null for a tool that is not one of them. */
export async function lookSkills(
  l: Looking,
  acts: boolean,
  name: string,
  input: Record<string, unknown>,
): Promise<Looked | null> {
  if (name !== LIST.name && name !== READ.name) return null;
  const skills = offered(l, acts);
  if (name === LIST.name) {
    const list = [];
    for (const s of skills) {
      const text = await read(s);
      // One whose text cannot be read is not listed: there would be nothing to work from.
      if (!text) continue;
      list.push({
        id: s.manifest.id,
        name: printable(s.manifest.name).slice(0, 80),
        for: printable(text.description).slice(0, WHEN_MAX),
      });
    }
    return {
      content: JSON.stringify({ skills: list }),
      note: { tool: name, found: list.length },
      words: `Looked at the skills: ${list.length}`,
    };
  }
  const id = typeof input.id === "string" ? input.id : "";
  const skill = skills.find((s) => s.manifest.id === id);
  const text = skill && await read(skill);
  if (!skill || !text) {
    return {
      content: "There is no skill with that id that this run can use. Call skills to see what there is.",
      failed: true,
      note: { tool: name, found: 0 },
      words: "Looked for a skill that is not there",
    };
  }
  return {
    content: text.body.trim(),
    note: { tool: name, skill: skill.manifest.id, version: skill.manifest.version, chars: text.body.length },
    words: `Read the skill ${printable(skill.manifest.name).slice(0, 80)}`,
  };
}
