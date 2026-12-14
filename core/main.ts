// Start the hub with every plugin in the plugins folder.
//   deno task hub            listens on 127.0.0.1:8080
//   deno task hub --lan      listens on every address, so a phone on the same network can connect
//   deno task hub --act=a,b  those drivers start in Act the first time this hub sees them
//   deno task hub --no-automations  no rule runs, whatever is switched on
//   deno task hub --no-starter      puts none of what a hub comes with in place: only what is named or kept
//   deno task hub --plugin=<folder>  also loads a plugin from anywhere, for whoever is writing one. Given
//                                   more than once, each is loaded. One with the name of something this hub
//                                   already has is the one that runs.
//
// Everything else about a driver is decided on the admin page and kept in the hub's own record of it.

import process from "node:process";
import * as fs from "node:fs/promises";
import { type PluginConfig, startHub } from "./hub.ts";
import { NewerData } from "./shape.ts";
import { here } from "./paths.ts";
import { STORE_KEYS, STORE_URL } from "./store.ts";
import { RESTART, type Version } from "./update.ts";

/** What came after the program's own name on the command line. */
const args = process.argv.slice(2);

const root = here("..", import.meta.url).replace(/\/$/, "");
const lan = args.includes("--lan");
const portArg = args.find((a) => a.startsWith("--port="));
// --data=<folder> keeps this hub's log and people somewhere other than ./data.
// --home=<folder> is how an installed hub is started: the folder holds every version of the hub, its
// data, and its backups. A hub started that way can be updated by its Update button.
const home = args.find((a) => a.startsWith("--home="))?.slice(7).replace(/[\\/]$/, "");
const dataDir = args.find((a) => a.startsWith("--data="))?.slice(7) ??
  (home ? `${home}/data` : `${root}/data`);
// A packed version says which one it is. A hub run from its source says nothing, and is not updated.
const running: Version | null = await fs.readFile(`${root}/bundle.json`, "utf8").then((t) => {
  const v = JSON.parse(t);
  return Number.isInteger(v.number) && typeof v.commit === "string" && typeof v.built === "string"
    ? { number: v.number, commit: v.commit, built: v.built }
    : null;
}).catch(() => null);

// A driver starts in Listen unless whoever starts the hub says otherwise. The simulators that come with
// the hub are named in the hub task, so there is something to move on a first run.
const act = new Set(
  (args.find((a) => a.startsWith("--act="))?.slice(6) ?? "").split(",").filter(Boolean),
);

async function folders(root: string): Promise<PluginConfig[]> {
  const found: PluginConfig[] = [];
  try {
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        found.push({
          dir: `${root}/${entry.name}`,
          ...(act.has(entry.name) ? { mode: "act" as const } : {}),
        });
      }
    }
  } catch { /* no such folder: nothing has been added to this hub */ }
  return found.sort((a, b) => a.dir.localeCompare(b.dir));
}
// The plugins that come with the hub, then any named on the command line by whoever is writing one, then
// what a superuser added, which lives with the hub's data. The first of a name is the one that runs, so a
// folder being worked on stands in for the copy a hub came with.
const named: PluginConfig[] = args.filter((a) => a.startsWith("--plugin=")).map((a) => {
  const dir = a.slice(9).replace(/[\\/]$/, "");
  const name = dir.split(/[\\/]/).pop() ?? "";
  return { dir, ...(act.has(name) ? { mode: "act" as const } : {}) };
});
const plugins = [
  ...await folders(`${root}/plugins`),
  ...named,
  ...await folders(`${dataDir.replace(/[\\/]$/, "")}/plugins`),
];

/** The store this hub reads, and the keys its list must be signed with. Another store brings its own key. */
function store(): { storeUrl: string; storeKeys: string[] } {
  const other = args.find((a) => a.startsWith("--store="))?.slice(8);
  const keys = args.filter((a) => a.startsWith("--store-key=")).map((a) => a.slice(12)).filter(Boolean);
  return other ? { storeUrl: other, storeKeys: keys } : { storeUrl: STORE_URL, storeKeys: STORE_KEYS };
}

await fs.mkdir(dataDir, { recursive: true });
const hub = await startHub({
  dbPath: `${dataDir.replace(/[\\/]$/, "")}/skillfully.db`,
  hostname: lan ? "0.0.0.0" : "127.0.0.1",
  port: portArg ? Number(portArg.slice(7)) : 8080,
  plugins,
  dataDir,
  // The screens and skills a hub comes with: named in the list, carried beside it as packages. A test of
  // one plugin starts a hub without them, so that it has the same hub wherever it is run.
  ...(args.includes("--no-starter")
    ? {}
    : { starter: { file: `${root}/starter.json`, dir: `${root}/starter` } }),
  // --store=<address> reads another store's list, and --store-key=<its public key> says who signs it.
  // --no-store uses none: devices are then added from files.
  // --store-every=<seconds> says how often its list is read again. Five minutes unless told otherwise.
  ...(args.includes("--no-store") ? {} : store()),
  // --no-automations starts the hub with every rule left alone: none fires and none can be run. For a
  // hub whose rules are what is going wrong.
  noAutomations: args.includes("--no-automations"),
  storeEverySeconds: Number(args.find((a) => a.startsWith("--store-every="))?.slice(14)) || undefined,
  updates: {
    home,
    running,
    // --updates=<address> and --update-key=<public key> point a hub at somewhere else that publishes
    // versions, for someone trying the release step out. --no-updates never looks.
    ...(args.find((a) => a.startsWith("--updates="))
      ? {
        url: args.find((a) => a.startsWith("--updates="))!.slice(10),
        packsFrom: args.find((a) => a.startsWith("--updates="))!.slice(10),
        keys: args.filter((a) => a.startsWith("--update-key=")).map((a) => a.slice(13)),
      }
      : {}),
    ...(args.includes("--no-updates") ? { everyMs: 0 } : {}),
    restart: () => void leave(RESTART),
  },
}).catch((err) => {
  // Data from a newer hub: said plainly, with nothing after it that looks like a crash.
  if (err instanceof NewerData) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
});

// A device that is turned off is not waited for: it is not going to start.
await Promise.all(
  [...hub.hosts.values()].filter((h) => h.status !== "stopped").map((h) => h.whenReady().catch(() => {})),
);
console.log(
  `Skillfully hub is running. Open http://${lan ? "<this computer's address>" : "127.0.0.1"}:${hub.port}`,
);
for (const h of hub.hosts.values()) console.log(`  driver ${h.id}: ${h.status}, mode ${h.mode}`);
for (const id of hub.screens.keys()) console.log(`  screen ${id}`);
for (const id of hub.skills.keys()) console.log(`  skill  ${id}`);
// A hub run from its source carries no packages until they are fetched. Said here, where it is being run.
if (hub.starter.missing.length) {
  console.log(
    `\nWhat a hub comes with is not here yet (${
      hub.starter.missing.join(", ")
    }). Fetch it with: deno task starter`,
  );
}
// An installed hub's first owner is shown the code by the app that started it, which reads it from the
// status file below. It is not also written where the hub's output is kept.
if (hub.accounts.claimCode && !home) {
  console.log(
    `\nThis hub has no owner yet. Open it in a browser and enter this code to become its first superuser:`,
  );
  console.log(`\n    ${hub.accounts.claimCode}\n`);
}

// Whatever started an installed hub is told where it is and how it is doing, in one small file: the
// address to open, and the code its first owner needs, which nobody is watching a terminal to read.
const status = home ? `${home}/status.json` : null;
if (status) {
  // Written beside it and moved into place, so whoever reads it never finds it half written.
  await fs.writeFile(
    `${status}.part`,
    JSON.stringify({
      pid: process.pid,
      port: hub.port,
      url: `http://127.0.0.1:${hub.port}`,
      version: running,
      claimCode: hub.accounts.claimCode ?? null,
      started: new Date().toISOString(),
    }) + "\n",
    { mode: 0o600 },
  );
  await fs.rename(`${status}.part`, status);
}

async function leave(code: number) {
  if (status) await fs.rm(status).catch(() => {});
  await hub.stop();
  process.exit(code);
}
const stop = () => leave(0);
// --stay-with-app: the app that started the hub holds the hub's input open, and the hub stops when that
// closes. An app that crashes or is forced to quit closes it without doing anything, so a hub never
// outlives the only thing a person has for stopping it.
if (args.includes("--stay-with-app")) {
  // Nothing is said this way. Whatever arrives is let go, and the end of it is the app going away.
  process.stdin.on("data", () => {});
  process.stdin.once("end", stop);
  process.stdin.once("close", stop);
  process.stdin.once("error", stop);
}
process.on("SIGINT", stop);
if (process.platform !== "win32") process.on("SIGTERM", stop); // Windows has no such signal
