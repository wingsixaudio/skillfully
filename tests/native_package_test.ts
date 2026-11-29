// A plugin written for this hub, added from a package: read without running it, written into the hub's own
// folder, and from then on a plugin like any that came with the hub.

import { assert, assertEquals } from "./assert.ts";
import { readPackage } from "../core/packages.ts";
import { gzipped, hubWith, ofType, ROOT, tar, until } from "./helpers.ts";

const who = { actor: "p_test", via: "test" };

/** The simulated plan as a package: its own files under one top folder, the way the store packs one. */
async function packed(change: (files: Record<string, string>) => void = () => {}): Promise<Uint8Array> {
  const dir = `${ROOT}/plugins/sim-plan`;
  const files: Record<string, string> = {};
  for (const name of ["plugin.json", "main.ts"]) {
    files[`sim-plan/${name}`] = await Deno.readTextFile(`${dir}/${name}`);
  }
  // A package stands by itself: what it imports from the hub's repository travels with it.
  files["sim-plan/main.ts"] = files["sim-plan/main.ts"]
    .replace("../../sdk/plugin.ts", "./sdk.ts").replace("../../contract/types.ts", "./types.ts");
  files["sim-plan/sdk.ts"] = (await Deno.readTextFile(`${ROOT}/sdk/plugin.ts`)).replace(
    "../contract/types.ts",
    "./types.ts",
  );
  files["sim-plan/types.ts"] = await Deno.readTextFile(`${ROOT}/contract/types.ts`);
  const manifest = JSON.parse(files["sim-plan/plugin.json"]);
  manifest.id = "pretend-plan";
  manifest.name = "Pretend plan";
  files["sim-plan/plugin.json"] = JSON.stringify(manifest);
  change(files);
  return await gzipped(tar(files));
}

Deno.test("a plugin written for this hub is read from its package, and what is wrong with one is said", async () => {
  const pkg = await readPackage(await packed());
  assertEquals(pkg.about, {
    id: "pretend-plan",
    name: "Pretend plan",
    version: "0.2.0",
    license: "",
    description: pkg.about.description,
    makes: "Pretend plan",
  });
  assert(pkg.about.description.startsWith("A pretend plan"));
  assertEquals(pkg.idStart, "pretend-plan");
  assertEquals((pkg.manifest as { capabilities: unknown }).capabilities, {
    plan: { advances: true, details: true },
  });
  // The manifest is the hub's to write. Everything else in the folder is kept.
  assertEquals(pkg.files.map((f) => f.path).sort(), ["main.ts", "sdk.ts", "types.ts"]);

  const refused = async (change: (files: Record<string, string>) => void) =>
    await readPackage(await packed(change)).then(() => "", (e) => (e as Error).message);
  const manifest = (edit: (m: Record<string, unknown>) => void) => (files: Record<string, string>) => {
    const m = JSON.parse(files["sim-plan/plugin.json"]);
    edit(m);
    files["sim-plan/plugin.json"] = JSON.stringify(m);
  };
  assert(
    (await refused((f) => (f["sim-plan/plugin.json"] = "{not json"))).includes("its plugin.json is not JSON"),
  );
  assert(
    (await refused(manifest((m) => delete m.entry))).includes("its plugin.json is not one this hub accepts"),
  );
  // With no plugin.json, or one for another runtime, it is not this kind of package at all.
  assert((await refused((f) => delete f["sim-plan/plugin.json"])).includes("this is not"));
  assert((await refused(manifest((m) => (m.runtime = "something-else")))).includes("this is not"));
});

Deno.test("added from a package, it runs like a plugin that came with the hub, holding nothing until allowed", async () => {
  const data = await Deno.makeTempDir({ prefix: "skillfully-native-" });
  const hub = await hubWith([], `${data}/hub.db`, { dataDir: data });
  const pkg = await readPackage(await packed());
  const host = await hub.devices.add(
    pkg,
    { granted: [], settings: {}, origin: { file: "pretend-plan.tgz" } as never },
    (id) => hub.hosts.has(id),
    who,
  );
  await host.whenReady();
  assertEquals([host.id, host.manifest.name, host.mode], ["pretend-plan", "Pretend plan", "listen"]);
  await until("it has said what it holds", () => host.state.get("plan/now/items") === 9);
  assertEquals(host.state.get("plan/now/running"), false);
  // It lives in the hub's own data folder, with a manifest the hub wrote.
  const kept = JSON.parse(await Deno.readTextFile(`${data}/plugins/pretend-plan/plugin.json`));
  assertEquals([kept.id, kept.runtime, kept.permissions], ["pretend-plan", "deno", { network: [] }]);
  assertEquals(ofType(hub, "skillfully.plugin.added").map((e) => e.data.module), ["pretend-plan"]);
  // A second copy gets an id of its own.
  const second = await hub.devices.add(
    pkg,
    { granted: [], settings: {}, origin: { file: "pretend-plan.tgz" } as never },
    (id) => hub.hosts.has(id),
    who,
  );
  assertEquals(second.id, "pretend-plan-2");
  await hub.stop();
  await Deno.remove(data, { recursive: true });
});
