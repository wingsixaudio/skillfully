// What a board can offer beyond names, send levels and pan: mutes, faders, a switch on each send, and settings
// of its own under its own names.

import { assert, assertEquals } from "./assert.ts";
import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { runConformance } from "../conformance/suite.ts";
import { board, hubWith, SIM } from "./helpers.ts";

const plain = { inputs: 4, buses: 2, level: { min: -90, max: 10 } };
const full = {
  ...plain,
  pan: true,
  mute: true,
  fader: { min: -144, max: 10 },
  sendOn: true,
  own: true,
  preamp: { min: -3, max: 45.5, phantom: true },
};
const who = { via: "test" };

Deno.test("a board that offers only names and send levels promises exactly what it did before", async () => {
  const caps = await Capabilities.load(CAPABILITIES_DIR);
  const console = caps.get("console")!;
  assertEquals(console.optionsProblem(plain), null);
  assertEquals(console.promised(plain).length, 4 + 4 * 2);
  for (
    const path of [
      "input/1/mute",
      "input/1/fader",
      "input/1/bus/1/on",
      "input/1/own/eq/on",
      "input/1/preamp/gain",
      "input/1/preamp/phantom",
    ]
  ) {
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

Deno.test("a preamp is there for some inputs and not others, and says that setting it needs care", async () => {
  const caps = await Capabilities.load(CAPABILITIES_DIR);
  const console = caps.get("console")!;
  // Not promised: a board reports a preamp where an input has one. Still a value with a place and a range.
  assert(!console.promised(full).some((p) => p.path.includes("/preamp/")));
  const gain = console.resolve(full, "input/2/preamp/gain")!;
  assertEquals([gain.def.kind, gain.min, gain.max, gain.def.writable, gain.def.sometimes], [
    "number",
    -3,
    45.5,
    true,
    true,
  ]);
  const phantom = console.resolve(full, "input/2/preamp/phantom")!;
  assert(gain.def.caution && phantom.def.caution?.includes("48 volts"));
  assertEquals(console.resolve(full, "input/2/mute")!.def.caution, undefined);
  // A board that reports gain need not report phantom power.
  const noPhantom = { ...full, preamp: { min: 0, max: 60 } };
  assert(console.resolve(noPhantom, "input/2/preamp/gain"));
  assertEquals(console.resolve(noPhantom, "input/2/preamp/phantom"), null);

  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  const desk = board(hub);
  // The simulated board has preamps on its first 32 inputs. It says nothing about one where there is none.
  assertEquals([
    desk.state.get("console/input/32/preamp/gain"),
    desk.state.get("console/input/32/preamp/phantom"),
  ], [
    0,
    false,
  ]);
  assert(
    !desk.state.has("console/input/33/preamp/gain") && !desk.state.has("console/input/33/preamp/phantom"),
  );
  const set = async (key: string, value: number | boolean) => {
    const r = await desk.set(`console/input/${key}`, value, who);
    return r.ok ? (r.superseded ? "superseded" : r.value) : r.error.code;
  };
  assertEquals(await set("3/preamp/gain", 13), 12.5, "its preamps move in steps of 2.5 dB");
  assertEquals(await set("3/preamp/phantom", true), true);
  assertEquals(await set("3/preamp/gain", 61), 60, "and stop at the top of their range");
  assertEquals(await set("33/preamp/gain", 10), "unknown_key");
  assertEquals(await set("33/preamp/phantom", true), "unknown_key");
  await hub.stop();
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
