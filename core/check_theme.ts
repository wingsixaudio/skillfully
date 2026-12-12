// Check a theme file the way the hub would, without starting a hub.
//   deno task check-theme themes/light.json
//   deno task check-theme --all themes      every theme in a folder
// Exits 0 when the hub would use it. Says how readable each pair of colors is, pass or not.

import process from "node:process";
import * as fs from "node:fs/promises";
import { checkTheme, colorsIn, measured } from "./themes.ts";
import { here } from "./paths.ts";

/** What came after the program's own name on the command line. */
const args = process.argv.slice(2);

let files = args.filter((a) => !a.startsWith("--"));
if (args.includes("--all")) {
  const root = (files[0] ?? "themes").replace(/[\\/]$/, "");
  files = [];
  for (const f of await fs.readdir(root, { withFileTypes: true })) {
    if (f.isFile() && f.name.endsWith(".json")) files.push(`${root}/${f.name}`);
  }
  files.sort();
}
if (!files.length) {
  console.error(
    "usage: deno task check-theme <theme file> [more files]\n       deno task check-theme --all [themes folder]",
  );
  process.exit(2);
}
const own = colorsIn(await fs.readFile(here("./web/tokens.css", import.meta.url), "utf8"));
let failed = 0;
for (const file of files) {
  let candidate: unknown;
  try {
    candidate = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    console.log(
      `FAIL  ${file}\n      ${e instanceof SyntaxError ? "not JSON: " + e.message : "could not be read"}`,
    );
    failed++;
    continue;
  }
  const checked = checkTheme(candidate, own);
  if (checked.ok) console.log(`OK    ${checked.value.id}  "${checked.value.title}"  ${checked.value.scheme}`);
  else {
    console.log(`FAIL  ${file}\n      ${checked.problem.replaceAll("; ", "\n      ")}`);
    failed++;
  }
  // How far apart each pair is, where the colors could be read at all.
  const colors = (candidate as { colors?: unknown } | null)?.colors;
  const all = { ...own, ...(colors && typeof colors === "object" ? colors as Record<string, string> : {}) };
  if (Object.values(all).every((c) => typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c))) {
    const least = new Map<string, { is: number; least: number; on: string }>();
    for (const m of measured(all)) {
      const had = least.get(m.a);
      if (!had || m.is / m.least < had.is / had.least) least.set(m.a, { is: m.is, least: m.least, on: m.b });
    }
    for (const [name, m] of least) {
      console.log(
        `      ${m.is < m.least ? "low " : "    "}${name.padEnd(10)} ${
          m.is.toFixed(2).padStart(5)
        } to 1 at its lowest, on ${m.on} (needs ${m.least})`,
      );
    }
  }
}
process.exit(failed ? 1 : 0);
