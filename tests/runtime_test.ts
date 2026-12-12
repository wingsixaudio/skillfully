// The hub is on its way off the runtime it started on. What it still uses of that runtime alone is listed
// here, by name, with what each waits for. The list can only get shorter: a use that is not on it fails this
// test, and so does a name left on it that nothing uses any more.
//
// Files are not on it. The hub reads and writes them through node:fs, which every runtime it could move to
// has.

import * as fs from "node:fs/promises";
import { assertEquals } from "./assert.ts";

/** The code a hub runs: the hub itself, what starts it, and what proves a driver keeps the contract. */
const FOLDERS = ["core", "launcher", "conformance"];

const STILL: Record<string, string> = {
  // The program itself: how it was started, where it is running, and how it ends.
  "Deno.args": "node:process, with the rest of this group",
  "Deno.exit": "node:process",
  "Deno.env": "node:process",
  "Deno.pid": "node:process",
  "Deno.build": "node:process",
  "Deno.version": "node:process",
  "Deno.execPath": "node:process",
  "Deno.stdin": "node:process",
  "Deno.addSignalListener": "node:process",
  // Starting a driver. The flags a driver is started with are this runtime's, so this moves with the
  // sandbox.
  "Deno.Command": "node:child_process, once a driver's limits do not come from this runtime's flags",
  "Deno.ChildProcess": "node:child_process",
  // The web server and the connections screens and drivers keep open.
  "Deno.serve": "node:http",
  "Deno.HttpServer": "node:http",
  "Deno.NetAddr": "node:http",
  "Deno.upgradeWebSocket": "a WebSocket server that is not this runtime's",
  // The one file call left. Finding the system's scratch folder any other way asks for a permission the
  // hub is not started with.
  "Deno.makeTempDir": "node:fs, once the hub's own permissions are not this runtime's flags",
};

async function sources(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await sources(path));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith("_test.ts")) found.push(path);
  }
  return found;
}

Deno.test("the hub uses nothing of its runtime alone but what is on the list", async () => {
  const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const used = new Map<string, string>();
  for (const folder of FOLDERS) {
    for (const path of await sources(`${root}${folder}`)) {
      const text = await fs.readFile(path, "utf8");
      for (const [name] of text.matchAll(/\bDeno\.[A-Za-z]+/g)) {
        if (!used.has(name)) used.set(name, path.slice(root.length));
      }
    }
  }
  // Where a new one was found, so it is quick to look at.
  const added = [...used].filter(([name]) => !(name in STILL)).map(([name, where]) => `${name} in ${where}`);
  assertEquals(added, [], "use node: or a web standard instead, which every runtime has");
  const gone = Object.keys(STILL).filter((name) => !used.has(name));
  assertEquals(gone, [], "nothing uses these any more: take them off the list");
});
