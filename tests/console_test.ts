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

Deno.test("a board can report what each bus has of its own, and its other sections under its own names", async () => {
  const caps = await Capabilities.load(CAPABILITIES_DIR);
  const console = caps.get("console")!;
  // A board that says nothing about its buses or its other sections has neither.
  for (
    const path of [
      "bus/1/name",
      "bus/1/mute",
      "bus/1/fader",
      "bus/1/own/eq/1g",
      "section/fx/1/par/time",
      "section/dca/1/fader",
    ]
  ) {
    assertEquals(console.resolve(full, path), null, path);
  }
  const more = {
    ...full,
    bus: { name: true, mute: true, fader: { min: -144, max: 10 }, own: true },
    sections: true,
  };
  assertEquals(console.optionsProblem(more), null);
  // A name, a mute and a fader for each bus are promised. Its own settings and other sections are reported.
  assertEquals(console.promised(more).length, console.promised(full).length + 2 * 3);
  const fader = console.resolve(more, "bus/2/fader")!;
  assertEquals([fader.def.kind, fader.min, fader.max, fader.def.writable], ["number", -144, 10, true]);
  assertEquals(console.resolve(more, "bus/2/name")!.def.writable, false);
  assertEquals(console.resolve(more, "bus/3/fader"), null, "there is no third bus");
  assertEquals(console.resolve(more, "bus/2/own/eq/1g")!.def.kind, "text");
  // A section is of a sort the board names, and is one of however many the board has of that sort.
  const time = console.resolve(more, "section/fx/3/par/time")!;
  assertEquals([time.def.kind, time.def.writable, time.def.names], ["text", true, [
    "sort",
    "which",
    "group",
    "setting",
  ]]);
  assert(console.resolve(more, "section/mtx/L/dyn/thr"), "which one need not be a number");
  assertEquals(console.resolve(more, "section/fx/3/par"), null, "a group alone is not a setting");
  // A section may have a name, a mute and a fader itself, which mean what they do on an input or a bus. The
  // board still says what sorts of section it has: the definition names none.
  assertEquals(
    console.resolve(more, "section/dca/1/fader"),
    null,
    "not unless the board says sections have one",
  );
  const strips = { ...more, section: { name: true, mute: true, fader: { min: -144, max: 10 } } };
  assertEquals(console.optionsProblem(strips), null);
  assertEquals(console.promised(strips).length, console.promised(more).length, "reported, not promised");
  const master = console.resolve(strips, "section/main/lr/fader")!;
  assertEquals(
    [master.def.kind, master.def.unit, master.min, master.max, master.def.writable, master.def.names],
    ["number", "dB", -144, 10, true, ["sort", "which"]],
  );
  assertEquals(console.resolve(strips, "section/dca/3/mute")!.def.kind, "boolean");
  assertEquals(console.resolve(strips, "section/mtx/2/name")!.def.writable, false);
  assertEquals(console.resolve({ ...more, section: { mute: true } }, "section/dca/3/fader"), null);
  assertEquals(console.optionsProblem({ ...more, section: { volume: true } }) === null, false);
  // One more thing inside an option the hub knows is most often something a newer hub has, and is said as
  // that. Something it has, given wrongly, is still said to be wrong.
  const later = caps.declaredProblem({ console: { ...more, section: { name: true, solo: true } } });
  assert(
    /needs a newer version of Skillfully/.test(later ?? "") && /"section\.solo"/.test(later ?? ""),
    String(later),
  );
  assert(
    /does not fit the definition/.test(
      caps.declaredProblem({ console: { ...more, section: { name: 3 } } }) ?? "",
    ),
  );
  // Each part of what a bus offers is offered by itself.
  const some = { ...full, bus: { mute: true } };
  assert(console.resolve(some, "bus/1/mute"));
  assertEquals([console.resolve(some, "bus/1/fader"), console.resolve(some, "bus/1/name")], [null, null]);
  assertEquals(console.optionsProblem({ ...full, bus: { volume: true } }) === null, false);

  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  const desk = board(hub);
  assertEquals(
    [
      desk.state.get("console/bus/5/name"),
      desk.state.get("console/bus/5/mute"),
      desk.state.get("console/bus/5/fader"),
      desk.state.get("console/bus/5/own/eq/low-gain"),
      desk.state.get("console/section/fx/4/model/name"),
      desk.state.get("console/section/dca/2/name"),
      desk.state.get("console/section/dca/2/mute"),
      desk.state.get("console/section/dca/2/fader"),
      desk.state.get("console/section/dca/2/strip/solo-safe"),
      // A strip's label has a color and a picture, in the board's own numbers for them.
      desk.state.get("console/input/9/color"),
      desk.state.get("console/bus/5/icon"),
      desk.state.get("console/section/dca/2/color"),
      // An effect has no fader and no label, and the board reports none for it.
      desk.state.has("console/section/fx/4/fader"),
      desk.state.has("console/section/fx/4/color"),
    ],
    ["Bus 5", false, 0, "0", "REVERB", "DCA 2", false, 0, "0", "1", "0", "1", false, false],
  );
  assert(!desk.state.has("console/section/fx/5/model/name") && !desk.state.has("console/bus/17/name"));
  // They are set like anything else: checked against the definition, written the board's way, read back.
  const set = async (key: string, value: number | boolean | string) => {
    const r = await desk.set(`console/${key}`, value, who);
    return r.ok ? (r.superseded ? "superseded" : r.value) : r.error.code;
  };
  assertEquals(await set("bus/5/fader", -6.04), -6);
  assertEquals(await set("bus/5/mute", true), true);
  assertEquals(await set("bus/5/own/eq/low-gain", "3.26"), "3.3");
  assertEquals(await set("section/fx/4/model/name", "DELAY"), "DELAY");
  assertEquals(await set("section/fx/4/par/mix", "140"), "100", "written the board's way");
  assertEquals(await set("section/dca/1/strip/solo-safe", "2"), "invalid");
  assertEquals(await set("input/9/color", "7"), "7");
  assertEquals(await set("bus/5/icon", "4"), "4");
  assertEquals(await set("section/dca/1/color", "8"), "8");
  // A color the board does not have is refused by the hub, which knows the driver's list of them.
  assertEquals(await set("input/9/color", "9"), "invalid");
  assertEquals(await set("input/9/icon", "mic"), "invalid");
  assertEquals(await set("section/dca/1/fader", -6.04), -6);
  assertEquals(await set("section/dca/1/mute", true), true);
  assertEquals(await set("section/dca/1/mute", "1"), "invalid");
  assertEquals(await set("section/dca/1/fader", 40), 10, "held to its range, as the board would");
  assertEquals(await set("section/dca/1/kind", "main"), "read_only");
  assertEquals(await set("section/dca/3/fader", -6), "unknown_key");
  assertEquals(await set("section/fx/4/fader", -6), "unknown_key");
  assertEquals(await set("section/fx/4/model/no-such", "x"), "unknown_key");
  assertEquals(desk.state.get("console/bus/5/fader"), -6);
  await hub.stop();
});
