// Check a plugin folder the way the hub would, without starting a hub.
//   deno task check-plugin plugins/my-plugin
//   deno task check-plugin --all plugins      every plugin in a folder
// Exits 0 when the hub would accept it.
//
// A screen is held to one thing more than a hub holds it to when it is added: it looks like the hub. Its
// pages load the hub's colors and name none of their own, so it follows whichever theme a team chose. A hub
// still shows a screen that does not. This is where its author, and the store, find out.

import process from "node:process";
import * as fs from "node:fs/promises";
import { Capabilities, CAPABILITIES_DIR } from "./capabilities.ts";
import { screenLook, type ShownFile } from "./look.ts";
import { inspectPlugin } from "./plugins.ts";
import { runtimeOf } from "./runtimes.ts";

/** What came after the program's own name on the command line. */
const args = process.argv.slice(2);

let dirs = args.filter((a) => !a.startsWith("--")).map((d) => d.replace(/[\\/]$/, ""));
// --all <folder>: every plugin in a folder. Shells differ on what plugins/* means, so the hub lists it itself.
if (args.includes("--all")) {
  const root = dirs[0] ?? "plugins";
  dirs = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory()) dirs.push(`${root}/${entry.name}`);
  }
  dirs.sort();
}
if (!dirs.length) {
  console.error(
    "usage: deno task check-plugin <plugin folder> [more folders]\n       deno task check-plugin --all [plugins folder]",
  );
  process.exit(2);
}
/** Every page, stylesheet and script in a screen's folder, however deep. Its tests are not part of it. */
async function shown(dir: string, under = ""): Promise<ShownFile[]> {
  const found: ShownFile[] = [];
  for (const e of await fs.readdir(`${dir}/${under}`, { withFileTypes: true })) {
    const path = under ? `${under}/${e.name}` : e.name;
    if (e.isDirectory()) found.push(...await shown(dir, path));
    else if (/\.(html|css|js|mjs)$/.test(e.name)) {
      found.push({ path, text: await fs.readFile(`${dir}/${path}`, "utf8") });
    }
  }
  return found.sort((a, b) => a.path.localeCompare(b.path));
}
const capabilities = await Capabilities.load(CAPABILITIES_DIR);
let failed = 0;
for (const dir of dirs) {
  try {
    const { manifest, warnings, notes } = await inspectPlugin(dir, capabilities, {
      imports: true,
    });
    if (manifest.kind === "screen") {
      const look = screenLook(await shown(dir));
      if (look.length) throw new Error(`it does not keep to the hub's look.\n      ${look.join("\n      ")}`);
    }
    console.log(`OK    ${manifest.kind} ${manifest.id} ${manifest.version}`);
    if (manifest.kind === "driver") {
      console.log(`      implements: ${Object.keys(manifest.capabilities).join(", ")}`);
      const reach = (manifest.permissions?.network ?? []).map((n) =>
        n === "lan" ? "any device on the local network" : n === "listen" ? "ports opened on this computer" : n
      );
      console.log(`      asks for:   ${reach.join(", ") || "nothing on the network"}`);
      const note = runtimeOf(manifest).note;
      if (note) console.log(`      runs as:    ${note}`);
      if (notes) {
        const pictures = new Set(notes.flatMap((n) => (n.choices ?? []).flatMap((c) => c.image ?? []))).size;
        console.log(
          `      says:       ${notes.length} notes on its values${
            pictures ? `, with ${pictures} pictures` : ""
          }`,
        );
      }
    } else {
      const uses = Object.entries(manifest.uses ?? {}).map(([k, v]) => `${k} (${v})`).join(", ");
      console.log(`      uses:       ${uses || "nothing"}`);
      if (manifest.kind === "screen") {
        for (const a of manifest.abilities) console.log(`      ability:    ${a.id}: ${a.title}`);
      }
    }
    for (const w of warnings) console.log(`      note:       ${w}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${dir}\n      ${(err as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
