// Meters: what a device is doing right now. Shown to whoever is looking, a few times a second, and kept
// nowhere.

import * as fs from "node:fs/promises";
import { assert, assertEquals } from "./assert.ts";
import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { names, readWatch } from "../core/watching.ts";
import { board, FIXTURES, hubWith, Phone, SIM, sleep, until } from "./helpers.ts";

const IN1 = "console/input/1/meter";
const MAIN = "console/section/main/1/meter";

/** A screen that asks for what it shows. Some people see everything through it, some only their own ears. */
async function askingScreen(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-metering-" });
  await fs.writeFile(
    `${dir}/plugin.json`,
    JSON.stringify({
      kind: "screen",
      id: "asking",
      name: "Asking",
      description: "A screen that says which values it is showing, for the tests.",
      version: "0.1.0",
      contract: "1",
      entry: "index.html",
      uses: { any: "write" },
      values: "asked",
      abilities: [
        { id: "all", title: "Everything", allows: { any: "write" } },
        {
          id: "ears",
          title: "My ears",
          allows: { console: { access: "write", keys: ["input/*/bus/{ears}/level", "input/*/name"] } },
        },
      ],
    }),
  );
  await fs.writeFile(`${dir}/index.html`, "<!doctype html><title>Asking</title>");
  return dir;
}

// deno-lint-ignore no-explicit-any
const metersOf = (phone: Phone): any[] => phone.messages.filter((m) => m.type === "meters");

Deno.test("a meter is found by its name for a driver that has it, and is not a value", async () => {
  const all = await Capabilities.load(CAPABILITIES_DIR);
  const sim = JSON.parse(await fs.readFile(`${SIM}/plugin.json`, "utf8")).capabilities;
  const found = all.meter(sim, IN1)!;
  assertEquals([found.capability, found.def.title, found.def.unit, found.min, found.max], [
    "console",
    "Input meter",
    "dB",
    -90,
    0,
  ]);
  assert(all.meter(sim, "console/input/48/meter") && all.meter(sim, "console/bus/16/meter"));
  // One more than it has, something that is not a meter, and a device that never said it has meters.
  assertEquals(
    [
      all.meter(sim, "console/input/49/meter"),
      all.meter(sim, "console/bus/17/meter"),
      all.meter(sim, "console/input/1/fader"),
      all.meter(sim, "console/input/x/meter"),
      all.meter(sim, "switch/outlet/1/meter"),
      all.meter({ console: { ...sim.console, meter: undefined } }, IN1),
    ],
    [null, null, null, null, null, null],
  );
  // A bus can have meters where the inputs do not, and the other way round.
  const { meter: _, ...noInputMeters } = sim.console;
  assert(!all.meter({ console: noInputMeters }, IN1));
  assert(all.meter({ console: noInputMeters }, "console/bus/1/meter"));
  // It is not a value: nothing can ask for it as one, and it is not among what a driver's state holds.
  assertEquals(all.resolve(sim, IN1), null);
  assert(!all.promised(sim).some((p) => p.key.endsWith("/meter")));
  assertEquals(all.metersPromised(sim).length, 48 + 16);
  assertEquals(all.metersPromised({ console: noInputMeters }).length, 16);
  // A meter under names the device chose is found by them. It is not promised, since nobody could list it:
  // it is counted among what a device has once the device has sent it.
  const main = all.meter(sim, MAIN)!;
  assertEquals(
    [main.def.title, main.min, main.max, main.playing, main.high, main.over],
    ["Section meter", -90, 0, -60, -12, -3],
  );
  assert(all.meter(sim, "console/section/mtx/L/meter"), "which one need not be a number");
  const { meter: __, ...noSectionMeters } = sim.console.section;
  assertEquals(
    [
      all.meter(sim, "console/section/main/meter"),
      all.meter(sim, "console/section/main/a b/meter"),
      all.meter({ console: { ...sim.console, section: noSectionMeters } }, MAIN),
    ],
    [null, null, null],
  );
  const has = (heard: string[]) =>
    all.metersOf({ capabilities: sim, metersHeard: () => heard }).map((m) => m.key).slice(48 + 16);
  assertEquals(has([MAIN, "console/section/main/1/fader", "nothing/at/all"]), [MAIN]);
  assertEquals(all.metersOf({ capabilities: sim }).length, 48 + 16);
});

Deno.test("a definition may not give one name to both a value and a meter", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-capabilities-" });
  const lamp = (meters: unknown[]) =>
    fs.writeFile(
      `${dir}/lamp.json`,
      JSON.stringify({
        capability: "lamp",
        version: 1,
        title: "Lamp",
        description: "A lamp, for the tests.",
        options: { type: "object" },
        values: [{ key: "bulb/{bulb}/glow", title: "Glow", kind: "number", writable: true }],
        meters,
      }),
    );
  const loads = () => Capabilities.load(dir).then(() => "", (e) => String(e.message));
  await lamp([{ key: "bulb/{bulb}/heat", title: "Heat", min: 0, max: 100 }]);
  assertEquals(await loads(), "");
  // The same name, even with its numbered part called something else.
  await lamp([{ key: "bulb/{lamp}/glow", title: "Glow now", min: 0, max: 100 }]);
  assert((await loads()).includes("both a value and a meter"));
  await lamp([
    { key: "bulb/{bulb}/heat", title: "Heat", min: 0, max: 100 },
    { key: "bulb/{n}/heat", title: "Heat again", min: 0, max: 100 },
  ]);
  assert((await loads()).includes("given twice"));
  // A meter has a range, always.
  await lamp([{ key: "bulb/{bulb}/heat", title: "Heat" }]);
  assert((await loads()).includes("not a valid capability definition"));
  await fs.rm(dir, { recursive: true });
});

Deno.test("asking for everything is not asking for meters", () => {
  const w = readWatch({ a: ["**"], b: ["**", "console/input/*/meter"], c: [IN1] })!.watch;
  assertEquals([names(w.get("a")!, IN1), names(w.get("b")!, IN1), names(w.get("c")!, IN1)], [
    false,
    true,
    true,
  ]);
  assert(!names(w.get("c")!, "console/input/2/meter"));
});

Deno.test("a screen is sent the meters it says it is showing, and nothing of them is kept", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: await askingScreen() }]);
  const role = (name: string, abilities: string[]) => {
    const r = hub.accounts.saveRole(hub.owner.id, { name, grants: { asking: abilities } }, () => true);
    assert(r.ok);
    return r.role.id;
  };
  const tech = await Phone.connect(
    hub,
    await hub.member("Tech", { roles: [role("All", ["all"])], slots: {} }),
    "asking",
    { shows: false },
  );
  const sam = await Phone.connect(
    hub,
    await hub.member("Sam", { roles: [role("Ears", ["ears"])], slots: { ears: 2 } }),
    "asking",
    { shows: false },
  );
  await until("both are greeted", () => tech.hello !== null && sam.hello !== null);

  // The screen is told which meters this kind of device has, with the rest of its definition.
  assertEquals(
    tech.hello.capabilities.console.meters.map((m: { key: string }) => m.key),
    ["input/{input}/meter", "bus/{bus}/meter", "section/{sort}/{which}/meter"],
  );
  // A meter under a name the board chose cannot be worked out from that. The hub says which ones it has
  // heard from the board, to whoever may read them.
  // It says so again when it hears of more, as it does when a device's health changes.
  const heard = (p: Phone) =>
    [p.hello.plugins, ...p.messages.filter((m) => m.type === "plugins").map((m) => m.plugins)].at(-1)
      .find((x: { id: string }) => x.id === "sim-console").meters;
  await until("the hub has said which meters it heard", () => heard(tech) !== undefined);
  assertEquals([heard(tech), heard(sam)], [[MAIN], undefined]);

  // The board is sending them five times a second all along. Nobody asked, so nobody is sent any.
  await sleep(500);
  tech.watch({ "sim-console": ["**"] });
  await until("everything arrives", () => "console/input/1/fader" in tech.state);
  await sleep(500);
  assertEquals(metersOf(tech).length, 0, "asking for every value is not asking for a meter");
  assert(!Object.keys(tech.state).some((k) => k.endsWith("/meter")), "a meter is not among the values");

  // Asked for by name, and by a name with a star in it.
  tech.watch({
    "sim-console": [IN1, "console/bus/*/meter", "console/section/*/*/meter", "console/input/1/fader"],
  });
  sam.watch({ "sim-console": [IN1, "console/bus/*/meter", "console/input/*/name"] });
  await until("the meters arrive", () => metersOf(tech).length >= 2);
  const first = metersOf(tech)[0];
  assertEquals(first.plugin, "sim-console");
  assertEquals(
    Object.keys(first.values).sort(),
    [IN1, MAIN, ...Array.from({ length: 16 }, (_, i) => `console/bus/${i + 1}/meter`)].sort(),
  );
  // A fader all the way down reads nothing at all.
  assertEquals(first.values[IN1], -90);

  // It follows the board: up with the fader, and silent when muted.
  assert((await tech.set("console/input/1/fader", 0)).ok);
  const latest = () => metersOf(tech).at(-1).values[IN1];
  await until("the meter comes up", () => latest() > -30);
  assert(latest() >= -22 && latest() <= -14, `a signal 18 dB under the fader, give or take: ${latest()}`);
  assert((await tech.set("console/input/1/mute", true)).ok);
  await until("the meter falls silent", () => latest() === -90);

  // A watch never widens what a person may see. Sam may read names and Sam's own sends, and no meter.
  await until("Sam hears what is Sam's", () => "console/input/1/name" in sam.state);
  assertEquals(metersOf(sam).length, 0);

  // Nothing of a meter is kept: not in what the device holds, and not in the log.
  assert(![...board(hub).state.keys()].some((k) => k.endsWith("/meter")));
  const logged = JSON.stringify(hub.log.read({ limit: 5000 }));
  assert(!logged.includes("/meter"), "no meter is named in the log");
  // No longer asked for, no longer sent.
  tech.watch({ "sim-console": ["console/input/1/fader"] });
  await sleep(300);
  const settled = metersOf(tech).length;
  await sleep(500);
  assertEquals(metersOf(tech).length, settled);
  await hub.stop();
});

Deno.test("meters sent too fast are thinned, held to their range, and only the ones a driver has", async () => {
  const hub = await hubWith([{ dir: `${FIXTURES}/meterer`, mode: "act" }, { dir: await askingScreen() }]);
  const role = hub.accounts.saveRole(hub.owner.id, { name: "All", grants: { asking: ["all"] } }, () => true);
  assert(role.ok);
  const tech = await Phone.connect(
    hub,
    await hub.member("Tech", { roles: [role.role.id], slots: {} }),
    "asking",
    { shows: false },
  );
  await until("greeted", () => tech.hello !== null);
  tech.watch({ meterer: ["console/input/*/meter", "console/bus/*/meter"] });
  await until("meters arrive", () => metersOf(tech).length > 0);
  const from = metersOf(tech).length, started = Date.now();
  await sleep(1000);
  const heard = metersOf(tech).slice(from);
  const perSecond = heard.length / ((Date.now() - started) / 1000);
  // It sends a hundred a second. A screen is sent the newest about twenty times a second.
  assert(perSecond <= 22, `passed on ${perSecond.toFixed(1)} times a second`);
  assert(perSecond >= 8, `passed on only ${perSecond.toFixed(1)} times a second`);
  for (const m of heard) {
    // Only the two meters it has. The reading below the least it can read is that least.
    assertEquals(Object.keys(m.values).sort(), [IN1, "console/input/2/meter"]);
    assertEquals(m.values["console/input/2/meter"], -60);
    assert(m.values[IN1] >= -60 && m.values[IN1] <= 0);
  }
  // What is passed on is the newest: across a second the climbing meter has moved on by about ten dB,
  // not by the tenth of a dB between two of its readings.
  const climbed = heard.map((m) => m.values[IN1]);
  assert(new Set(climbed).size >= heard.length - 1, "each time it is a newer reading");

  // The meter it put in its state was left out, as any value it does not have is.
  assertEquals([...board(hub).state.keys()].sort(), [
    "console/input/1/bus/1/level",
    "console/input/1/name",
    "console/input/2/bus/1/level",
    "console/input/2/name",
  ]);
  // Said once that it sends meters it does not have, however many hundred times it does.
  const said = hub.log.read({ type: "skillfully.plugin.invalid", limit: 5000 }).filter((e) =>
    String((e.data as { problem?: string }).problem).includes("meters")
  );
  assertEquals(said.length, 1);
  assertEquals(board(hub).status, "running", "sending meters fast is not a reason to stop a driver");
  await hub.stop();
});
