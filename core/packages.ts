// Taking a plugin package into a hub.
//
// A package is one .tgz file. Nothing in it is run here. It is unpacked in memory, checked, and
// recognized by one of the hub's runtimes, which says what manifest the hub should hold for it. Writing
// it puts the plugin's files in the hub's data folder and nothing else: what the hub then lets it do is
// the hub's own record (registry.ts), never a file in the plugin's folder.
//
// A skill is a package too, and so is a screen. Neither is for a runtime to recognize: nothing in a skill
// runs, and a screen runs only in a person's browser, shut in a frame. Both are read here.

import * as fs from "node:fs/promises";
import { createHash } from "node:crypto";
import type { DriverManifest, ScreenManifest, SkillManifest } from "../contract/types.ts";
import { checkManifest } from "../contract/mod.ts";
import { runtimes } from "./runtimes.ts";

const PACKAGE_MAX = 64 * 1024 * 1024;
const FILES_MAX = 2000;
const SAFE_PATH = /^[A-Za-z0-9_@.+-]+(\/[A-Za-z0-9_@.+ -]+)*$/;

/** Text with anything that is not a printable character turned into a space, so a name cannot hide a line break. */
export const printable = (text: string) => [...text].map((c) => (c.charCodeAt(0) < 32 ? " " : c)).join("");

export interface PackedFile {
  path: string;
  data: Uint8Array;
}

/** What a runtime makes of a package of its kind. */
export interface PackageContents {
  /** The package's own description of itself. Shown to people as text. */
  about: {
    id: string;
    name: string;
    version: string;
    license: string;
    description: string;
    makes: string;
    /** Who makes the device, the products it covers and the words its author filed it under, when it says. */
    maker?: string;
    products?: string[];
    keywords?: string[];
  };
  /** What the plugin's id starts with. A second copy gets a number after it. */
  idStart: string;
  /** The manifest the hub will hold for it, less the id and the name, which are chosen when it is added. */
  manifest: Record<string, unknown>;
  /** The files to keep, by where they go in the plugin's folder. */
  files: PackedFile[];
  /** Set on a package that is a skill or a screen. Anything else is a driver. */
  kind?: "skill" | "screen";
}

/** A package, read and checked, with nothing written yet. */
export interface Package extends PackageContents {
  sha256: string;
}

/** Read a .tar archive held in memory. Only plain files are returned; links and devices are refused. */
export function readTar(bytes: Uint8Array): PackedFile[] {
  const text = (from: number, length: number) => {
    const slice = bytes.subarray(from, from + length);
    const end = slice.indexOf(0);
    return new TextDecoder().decode(end < 0 ? slice : slice.subarray(0, end));
  };
  const files: PackedFile[] = [];
  let longName: string | undefined;
  for (let at = 0; at + 512 <= bytes.length;) {
    const name = text(at, 100);
    if (!name) break; // the archive ends with empty blocks
    const size = parseInt(text(at + 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(bytes[at + 156] || 48);
    const prefix = text(at + 345, 155);
    const body = bytes.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (!Number.isFinite(size) || body.length !== size) throw new Error("the package is cut short");
    if (type === "L") {
      longName = new TextDecoder().decode(body).replace(/\0+$/, "");
    } else if (type === "x") {
      // A newer way of writing a long name: "<length> path=<name>\n"
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(body));
      if (m) longName = m[1];
    } else if (type === "0" || type === "7") {
      files.push({ path: longName ?? (prefix ? `${prefix}/${name}` : name), data: body.slice() });
      longName = undefined;
    } else if (type === "5" || type === "g") {
      longName = undefined; // a folder, or notes about the archive
    } else {
      throw new Error(`the package holds something that is not a plain file (${longName ?? name})`);
    }
    if (files.length > FILES_MAX) throw new Error(`the package holds more than ${FILES_MAX} files`);
  }
  return files;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > PACKAGE_MAX) throw new Error("the package is larger than this hub accepts");
    chunks.push(chunk);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Read and check a package held in memory. Nothing in it is run, and nothing is written. */
export async function readPackage(packed: Uint8Array): Promise<Package> {
  const kinds = runtimes().flatMap((r) => (r.packages ? [r.packages] : []));
  const called = kinds.map((k) => k.called).join(" or ") || "a package this hub can take in";
  if (packed.length > PACKAGE_MAX) throw new Error("the package is larger than this hub accepts");
  let files: PackedFile[];
  try {
    files = readTar(await gunzip(packed));
  } catch (err) {
    throw new Error(`this is not ${called}: ${(err as Error).message}`);
  }
  // Everything sits in one top folder. Drop it, and refuse any path that could leave ours.
  const inside = files.map((f) => ({ ...f, path: f.path.replace(/^\.\//, "").split("/").slice(1).join("/") }))
    .filter((f) => f.path);
  for (const f of inside) {
    if (!SAFE_PATH.test(f.path) || f.path.split("/").includes("..")) {
      throw new Error(`the package holds a file with an unsafe name: ${f.path.slice(0, 80)}`);
    }
  }
  const sha256 = createHash("sha256").update(packed).digest("hex");
  const skill = readSkill(inside);
  if (skill) return { ...skill, sha256 };
  const screen = readScreen(inside);
  if (screen) return { ...screen, sha256 };
  for (const kind of kinds) {
    const contents = kind.read(inside);
    if (contents) return { ...contents, sha256 };
  }
  throw new Error(`this is not ${called}`);
}

/** The most files a skill's package may hold, and the most any one of them may be, in bytes. */
const SKILL_FILES_MAX = 16, SKILL_FILE_MAX = 200_000;
/** What a skill may hold beside its SKILL.md: words to read. Nothing in a skill runs, so it brings no code. */
const SKILL_FILE = /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:md|txt)$|^(?:LICENSE|NOTICE)$/;

/**
 * Read the files of a package as a skill. Returns nothing when they are not one, and throws with a plain
 * reason when they are one this hub will not keep.
 */
function readSkill(files: PackedFile[]): PackageContents | undefined {
  const written = files.find((f) => f.path === "plugin.json");
  if (!written) return undefined;
  let said: unknown;
  try {
    said = JSON.parse(new TextDecoder().decode(written.data));
  } catch {
    return undefined; // for whichever runtime it is for to say so
  }
  if (!said || typeof said !== "object" || (said as { kind?: unknown }).kind !== "skill") return undefined;
  const checked = checkManifest(said);
  if (!checked.ok) throw new Error(`its plugin.json is not one this hub accepts: ${checked.problem}`);
  const manifest = checked.value as SkillManifest;
  const rest = files.filter((f) => f.path !== "plugin.json");
  if (!rest.some((f) => f.path === "SKILL.md")) throw new Error("it is a skill with no SKILL.md");
  if (rest.length > SKILL_FILES_MAX) throw new Error(`a skill can hold ${SKILL_FILES_MAX} files at most`);
  for (const f of rest) {
    if (!SKILL_FILE.test(f.path)) {
      throw new Error(
        `a skill is words, and this one holds something else: ${printable(f.path).slice(0, 80)}`,
      );
    }
    if (f.data.length > SKILL_FILE_MAX) throw new Error(`a file in it is too large: ${f.path.slice(0, 80)}`);
  }
  const { id, name, ...kept } = manifest;
  return {
    kind: "skill",
    about: {
      id,
      name,
      version: manifest.version,
      license: manifest.license ?? "",
      description: manifest.description ?? "",
      makes: name,
    },
    idStart: id,
    manifest: kept,
    files: rest,
  };
}

/** The most files a screen's package may hold, the most any one may be, and the most they may be together. */
const SCREEN_FILES_MAX = 400, SCREEN_FILE_MAX = 2_000_000, SCREEN_MAX = 16_000_000;
/**
 * What a screen may hold: the kinds of file the hub serves for one (pages, scripts and styles for a browser,
 * pictures, type and data), and words to read. Nothing a computer could be told to run. What a browser runs
 * of it is shut in a frame that can reach only the hub.
 */
const SCREEN_FILE =
  /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:html|js|mjs|css|json|svg|png|jpg|webp|woff2|md|txt)$|^(?:LICENSE|NOTICE)$/;

/**
 * Read the files of a package as a screen. Returns nothing when they are not one, and throws with a plain
 * reason when they are one this hub will not keep.
 */
function readScreen(files: PackedFile[]): PackageContents | undefined {
  const written = files.find((f) => f.path === "plugin.json");
  if (!written) return undefined;
  let said: unknown;
  try {
    said = JSON.parse(new TextDecoder().decode(written.data));
  } catch {
    return undefined; // for whichever runtime it is for to say so
  }
  if (!said || typeof said !== "object" || (said as { kind?: unknown }).kind !== "screen") return undefined;
  const checked = checkManifest(said);
  if (!checked.ok) throw new Error(`its plugin.json is not one this hub accepts: ${checked.problem}`);
  const manifest = checked.value as ScreenManifest;
  const rest = files.filter((f) => f.path !== "plugin.json");
  if (!rest.some((f) => f.path === manifest.entry)) {
    throw new Error(`it is a screen with no ${printable(manifest.entry).slice(0, 80)}`);
  }
  if (rest.length > SCREEN_FILES_MAX) throw new Error(`a screen can hold ${SCREEN_FILES_MAX} files at most`);
  let all = 0;
  for (const f of rest) {
    if (!SCREEN_FILE.test(f.path)) {
      throw new Error(
        `a screen is pages for a browser, and this one holds something else: ${
          printable(f.path).slice(0, 80)
        }`,
      );
    }
    if (f.data.length > SCREEN_FILE_MAX) throw new Error(`a file in it is too large: ${f.path.slice(0, 80)}`);
    all += f.data.length;
  }
  if (all > SCREEN_MAX) throw new Error("the screen is larger than this hub accepts");
  const { id, name, ...kept } = manifest;
  return {
    kind: "screen",
    about: {
      id,
      name,
      version: manifest.version,
      license: manifest.license ?? "",
      description: manifest.description ?? "",
      makes: name,
    },
    idStart: id,
    manifest: kept,
    files: rest,
  };
}

export interface Written<M = DriverManifest> {
  id: string;
  dir: string;
  manifest: M;
}

/**
 * Write a checked package into the hub's data folder as a driver. A second copy gets its own id.
 * Only the plugin's own files are written. It holds nothing until the hub's record says so.
 */
export async function writePackage(
  pkg: Package,
  dataDir: string,
  opts: {
    /** What people call this device. Unless told otherwise, the package's own name. */
    name?: string;
    /** Ids already in use. */
    taken?: (id: string) => boolean;
  } = {},
): Promise<Written> {
  const root = `${dataDir.replace(/[\\/]$/, "")}/plugins`;
  const exists = async (path: string) => !!(await fs.stat(path).catch(() => null));
  const start = pkg.idStart.slice(0, 58);
  let id = start;
  for (let n = 2; opts.taken?.(id) || await exists(`${root}/${id}`); n++) id = `${start}-${n}`;
  return await writePackageTo(pkg, `${root}/${id}`, id, opts.name);
}

/**
 * Write a checked package into one folder, as the plugin with this id. Used to put a newer version of
 * a device beside the one that is running, before the two are swapped.
 */
export async function writePackageTo(
  pkg: Package,
  dir: string,
  id: string,
  called?: string,
): Promise<Written> {
  return await writeAs(pkg, dir, id, "driver", called) as Written;
}

/** Write a checked package that is a skill into one folder. A skill keeps the id and the name it came with. */
export async function writeSkillTo(pkg: Package, dir: string): Promise<Written<SkillManifest>> {
  return await writeAs(pkg, dir, pkg.about.id, "skill") as Written<SkillManifest>;
}

/** Write a checked package that is a screen into one folder. A screen keeps the id and the name it came with. */
export async function writeScreenTo(pkg: Package, dir: string): Promise<Written<ScreenManifest>> {
  return await writeAs(pkg, dir, pkg.about.id, "screen") as Written<ScreenManifest>;
}

async function writeAs(
  pkg: Package,
  dir: string,
  id: string,
  kind: "driver" | "skill" | "screen",
  called?: string,
): Promise<Written<DriverManifest | SkillManifest | ScreenManifest>> {
  const name = printable(called ?? "").trim().slice(0, 80) || pkg.about.name;
  const checked = checkManifest(JSON.parse(JSON.stringify({ ...pkg.manifest, id, name })));
  if (!checked.ok || checked.value.kind !== kind || (pkg.kind ?? "driver") !== kind) {
    throw new Error(
      `the package cannot be described to this hub: ${checked.ok ? `it is not a ${kind}` : checked.problem}`,
    );
  }
  for (const f of pkg.files) {
    if (!SAFE_PATH.test(f.path) || f.path === "plugin.json") {
      throw new Error(`the package holds a file this hub will not write: ${f.path.slice(0, 80)}`);
    }
    const path = `${dir}/${f.path}`;
    await fs.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await fs.writeFile(path, f.data);
  }
  await fs.writeFile(`${dir}/plugin.json`, JSON.stringify(checked.value, null, 2) + "\n");
  return { id, dir, manifest: checked.value as DriverManifest | SkillManifest | ScreenManifest };
}

/** What holding these grants means, in words a person can weigh before trusting a plugin. */
export function networkNotes(network: string[]): string[] {
  const notes: string[] = [];
  const named = network.filter((n) => n !== "lan" && n !== "listen");
  if (network.includes("lan")) {
    notes.push("Network access: any device on the local network, no internet.");
  } else if (named.length) {
    notes.push(`Network access: ${named.join(" and ")} only.`);
  } else if (!network.length) {
    notes.push(
      "No network access until you approve each request.",
    );
  }
  if (network.includes("listen")) notes.push("Can listen for incoming connections on this computer.");
  notes.push("File access is limited to its own folder.");
  notes.push("Not reviewed.");
  return notes;
}
