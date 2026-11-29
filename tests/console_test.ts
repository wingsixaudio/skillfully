// What a board can offer beyond names, send levels and pan: mutes, faders, a switch on each send, and settings
// of its own under its own names.

import { assert, assertEquals } from "./assert.ts";
import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { runConformance } from "../conformance/suite.ts";
import { board, hubWith, SIM } from "./helpers.ts";

const plain = { inputs: 4, buses: 2, level: { min: -90, max: 10 } };
const full = { ...plain, pan: true, mute: true, fader: { min: -144, max: 10 }, sendOn: true, own: true };
const who = { via: "test" };

Deno.test("a board that offers only names and send levels promises exactly what it did before", async () => {
  const caps = await Capabilities.load(CAPABILITIES_DIR);
  const console = caps.get("console")!;
  assertEquals(console.optionsProblem(plain), null);
  assertEquals(console.promised(plain).length, 4 + 4 * 2);
  for (const path of ["input/1/mute", "input/1/fader", "input/1/bus/1/on", "input/1/own/eq/on"]) {
    assertEquals(console.resolve(plain, path), null, path);
  }
});

Deno.test("mute, fader and the send switch are promised, and the board's own settings are not", async () => {
  const caps = await Capabilities.load(CAPABILITIES_DIR);
  const console = caps.get("console")!;
  assertEquals(console.optionsProblem(full), null);
  // A name, a mute and a fader for each input, and a level, a pan and a switch for each send.
  assertEquals(console.promised(full).length, 4 * 3 + 4 * 2 * 3);
  const fader = console.resolve(full, "input/4/fader")!;
  assertEquals([fader.def.kind, fader.min, fader.max], ["number", -144, 10]);
  assertEquals(console.resolve(full, "input/5/fader"), null, "there is no fifth input");
  assertEquals(console.resolve(full, "input/2/bus/2/on")!.def.kind, "boolean");

  // The board's own: any group and setting it names, on an input it has. Text, and it can be set.
  const own = console.resolve(full, "input/3/own/eq/1g")!;
  assertEquals([own.def.kind, own.def.writable], ["text", true]);
  assert(console.resolve(full, "input/3/own/send/16.mode"), "a dot in a name is fine");
  assertEquals(console.resolve(full, "input/5/own/eq/1g"), null, "still only on an input it has");
  assertEquals(console.resolve(full, "input/3/own/eq"), null, "a group alone is not a setting");
  assertEquals(console.resolve(full, "input/3/own/eq/a/b"), null);
  assertEquals(
    console.resolve(full, "input/3/own/eq/$g"),
    null,
    "a name is letters, digits, dots and dashes",
  );
  assertEquals(console.optionsProblem({ ...plain, fader: { min: 5, max: 10 } }) === null, false);
});

Deno.test("the simulated board holds them, and reports what it really set", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  const desk = board(hub);
  const at = (key: string) => desk.state.get(`console/input/3/${key}`);
  assertEquals([at("mute"), at("fader"), at("bus/2/on"), at("own/eq/model")], [false, -90, true, "STD"]);

  const set = async (key: string, value: number | string | boolean) => {
    const r = await desk.set(`console/input/3/${key}`, value, who);
    return r.ok ? (r.superseded ? "superseded" : r.value) : r.error.code;
  };
  assertEquals(await set("mute", true), true);
  assertEquals(await set("fader", -3.14), -3.1);
  assertEquals(await set("bus/2/on", false), false);
  assertEquals([at("mute"), at("fader"), at("bus/2/on")], [true, -3.1, false]);

  // Its own settings are text. It writes them its own way, and that is what comes back.
  assertEquals(await set("own/eq/low-gain", "2.54"), "2.5");
  assertEquals(await set("own/eq/low-gain", "40"), "15");
  assertEquals(await set("own/eq/model", "VINTAGE"), "VINTAGE");
  assertEquals(at("own/eq/low-gain"), "15");

  // What it would not take, it does not take.
  assertEquals(await set("own/eq/model", "NONESUCH"), "invalid");
  assertEquals(await set("own/eq/low-gain", "loud"), "invalid");
  assertEquals(await set("own/eq/low-gain", 3), "invalid", "its own settings are text, not numbers");
  assertEquals(await set("own/reverb/size", "9"), "unknown_key");
  assertEquals(await set("mute", "yes"), "invalid");
  assertEquals(at("own/eq/model"), "VINTAGE");
  await hub.stop();
});

Deno.test("the conformance test welcomes a board's own settings and still refuses what has no place", async () => {
  const checks = await runConformance(SIM);
  assertEquals(checks.filter((c) => !c.ok), []);
  assert(
    checks.some((c) => c.name === "it reports nothing its manifest does not promise or have a place for"),
  );
});
