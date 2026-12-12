// Run the conformance test against a driver's folder.
//   deno task conformance plugins/sim-console
//   deno task conformance path/to/driver --settings='{"host":"192.168.1.50"}' --keys=console/input/40/bus/16/level
//
// WARNING: this writes to the device. Never run it against equipment that is in use.

import process from "node:process";
import * as fs from "node:fs/promises";
import { report, runConformance } from "./suite.ts";

/** What came after the program's own name on the command line. */
const args = process.argv.slice(2);

const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

// --all <folder>: test every driver found in a folder of plugins.
if (args.includes("--all")) {
  const root = (args.find((a) => !a.startsWith("--")) ?? "plugins").replace(/\/$/, "");
  let failed = 0, tested = 0;
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    let kind: unknown;
    try {
      kind = JSON.parse(await fs.readFile(`${root}/${entry.name}/plugin.json`, "utf8")).kind;
    } catch {
      continue;
    }
    if (kind !== "driver") continue;
    tested++;
    const checks = await runConformance(`${root}/${entry.name}`);
    const bad = checks.filter((c) => !c.ok);
    console.log(
      `${bad.length ? "FAIL" : "PASS"}  ${entry.name}: ${
        checks.length - bad.length
      } of ${checks.length} checks`,
    );
    for (const c of bad) console.log(`      ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
    if (bad.length) failed++;
  }
  console.log(`\n${tested} drivers tested, ${failed} failed`);
  process.exit(failed || !tested ? 1 : 0);
}

const dir = args.find((a) => !a.startsWith("--"));
if (!dir) {
  console.error(
    "usage: deno task conformance <driver folder> [--settings=<json>] [--keys=<key>,<key>]\n       deno task conformance --all [plugins folder]",
  );
  process.exit(2);
}

const checks = await runConformance(dir.replace(/\/$/, ""), {
  settings: opt("settings") ? JSON.parse(opt("settings")!) : {},
  keys: opt("keys")?.split(","),
});
console.log(report(checks));
process.exit(checks.every((c) => c.ok) ? 0 : 1);
