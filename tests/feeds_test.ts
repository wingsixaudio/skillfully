// Where a send is taken, what goes to what, and what is in which group: the parts of a board's routing that
// every board has and each maker names its own way.

import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { assert, assertEquals } from "./assert.ts";
import { board, hubWith, SIM } from "./helpers.ts";

const ROUND = { value: "round", title: "Round" }, SQUARE = { value: "square", title: "Square" };
const OVAL = { value: "oval", title: "Oval" };
const definition = (value: Record<string, unknown>) => ({
  capability: "sample",
  version: 1,
  title: "Sample",
  description: "A made-up kind of thing, for a test.",
  options: { type: "object" },
  values: [{ key: "shape", title: "Shape", kind: "text", writable: true, ...value }],
});

Deno.test("a device says which of a value's choices it has, and the hub holds it to those", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-offered-" });
  const loaded = async (value: Record<string, unknown>) => {
    await Deno.writeTextFile(`${dir}/sample.json`, JSON.stringify(definition(value)));
    return await Capabilities.load(dir);
  };
  try {
    const all = await loaded({ choices: [ROUND, SQUARE, OVAL], offered: "shapes" });
    const words = (options: Record<string, unknown>) =>
      all.resolve({ sample: options }, "sample/shape")!.choices!.map((c) => c.value);
    // The ones it lists, in the definition's order whatever order it listed them in.
    assertEquals(words({ shapes: ["oval", "round"] }), ["round", "oval"]);
    // A device that does not say has them all.
    assertEquals(words({}), ["round", "square", "oval"]);
    const some = { sample: { shapes: ["oval", "round"] } };
    assertEquals(all.writeProblem(some, "sample/shape", "oval"), null);
    assertEquals(all.writeProblem(some, "sample/shape", "square"), {
      code: "invalid",
      message: "Shape is one of: round, oval",
    });
    // One that lists nothing the definition knows has none, and cannot be set to anything.
    assertEquals(
      all.writeProblem({ sample: { shapes: ["hexagon"] } }, "sample/shape", "round")?.message,
      "Shape cannot be set on this device",
    );
    // What it promises to report carries the same.
    assertEquals(all.get("sample")!.promised(some.sample)[0].choices?.map((c) => c.value), ["round", "oval"]);
    // Only a value with choices can say which of them a device has.
    const refused = await loaded({ offered: "shapes" }).then(() => "", (e) => String(e.message));
    assert(/says which choices a device has, and has no choices/.test(refused), refused);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
});

Deno.test("a board says where a send is taken, what goes to what, and what is in which group", async () => {
  const all = await Capabilities.load(CAPABILITIES_DIR);
  const console = all.get("console")!;
  const base = { inputs: 8, buses: 4, level: { min: -90, max: 10 } };
  const o = {
    ...base,
    taps: ["post", "pre", "group"],
    to: { level: { min: -144, max: 10 }, taps: ["pre", "post"] },
    groups: true,
    bus: { to: {}, groups: true },
    section: { to: { level: { min: -90, max: 10 } }, groups: true },
  };
  assertEquals(console.optionsProblem(o), null);
  // A place a send is taken from is one of the words every board shares. A board lists the ones it has.
  assert(console.optionsProblem({ ...base, taps: ["sideways"] }) !== null);
  assert(console.optionsProblem({ ...base, taps: [] }) !== null);
  const see = (key: string) => {
    const r = console.resolve(o, key);
    return r &&
      [r.def.title, r.def.kind, r.def.writable, r.min, r.max, r.choices?.map((c) => c.value).join(" ")];
  };
  assertEquals(see("input/3/bus/2/tap"), [
    "Send taken",
    "text",
    true,
    undefined,
    undefined,
    "pre post group",
  ]);
  // An input into a main or a matrix, under the names the board has for them.
  assertEquals(see("input/3/to/main/st/on"), ["Goes to", "boolean", true, undefined, undefined, undefined]);
  assertEquals(see("input/3/to/main/st/level"), ["Level to", "number", true, -144, 10, undefined]);
  assertEquals(see("input/3/to/mtx/2/tap"), ["Taken for", "text", true, undefined, undefined, "pre post"]);
  // A bus the same way. This board has no level for it and does not say where it is taken.
  assertEquals(see("bus/4/to/main/st/on")?.[0], "Bus goes to");
  assertEquals([see("bus/4/to/main/st/level"), see("bus/4/to/main/st/tap")], [null, null]);
  // One section into another: a main into a matrix.
  assertEquals(see("section/main/st/to/mtx/3/on")?.[0], "Section goes to");
  assertEquals(see("section/main/st/to/mtx/3/level")?.slice(3, 5), [-90, 10]);
  // What is in a control group or a mute group.
  assertEquals(see("input/3/in/dca/2"), ["In group", "boolean", true, undefined, undefined, undefined]);
  assertEquals(see("bus/1/in/mgrp/1")?.[0], "Bus in group");
  assertEquals(see("section/mtx/1/in/dca/8")?.[0], "Section in group");
  // None of it unless the board says so, and never past what the board counts.
  for (
    const key of ["input/3/bus/2/tap", "input/3/to/main/st/on", "input/3/in/dca/2", "bus/1/to/main/st/on"]
  ) {
    assertEquals(console.resolve(base, key), null, key);
  }
  assertEquals([see("input/9/in/dca/2"), see("bus/5/to/main/st/on")], [null, null]);
  // Under names a board chooses, they are reported and not promised. A send's tap is counted, so it is.
  const promised = console.promised(o).map((p) => p.path);
  assert(promised.includes("input/8/bus/4/tap"));
  assert(!promised.some((p) => /\/(to|in)\//.test(p)));
});

Deno.test("the simulated board's routing can be read and set, and is said plainly", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    const desk = board(hub);
    const by = { actor: hub.owner.id, via: "test" };
    assertEquals(
      [
        "console/input/3/bus/2/tap",
        "console/input/3/to/main/1/on",
        "console/input/3/in/dca/2",
        "console/bus/2/to/main/1/on",
      ].map((k) => desk.state.get(k)),
      ["post", true, false, false],
    );
    // This board takes a send before or after the fader. The hub refuses any other place without asking it.
    const pre = await desk.set("console/input/3/bus/2/tap", "pre", by);
    assertEquals([pre.ok, desk.state.get("console/input/3/bus/2/tap")], [true, "pre"]);
    const group = await desk.set("console/input/3/bus/2/tap", "group", by);
    assertEquals(group.ok ? "set" : [group.error.code, group.error.message], [
      "invalid",
      "Send taken is one of: pre, post",
    ]);
    // Out of the main, into a control group, and a bus on to the main.
    for (
      const [key, value] of [
        ["console/input/3/to/main/1/on", false],
        ["console/input/3/in/dca/2", true],
        ["console/bus/2/to/main/1/on", true],
      ] as const
    ) {
      const r = await desk.set(key, value, by);
      assertEquals([key, r.ok, desk.state.get(key)], [key, true, value]);
    }
    // Something this board does not have is not there to set.
    const none = await desk.set("console/input/3/in/dca/9", true, by);
    assertEquals(none.ok ? "set" : none.error.code, "unknown_key");

    // Read back to a person: the input or bus by its number, the section as the board names it.
    const offered = (find: string, key: string) =>
      hub.automations.values({ find, use: "set", device: "sim-console" }).values.find((v) => v.key === key)!;
    const tap = offered("send taken", "console/input/3/bus/2/tap");
    assertEquals([tap.label, tap.options], ["Send taken (input 3, bus 2)", ["pre", "post"]]);
    assertEquals(offered("goes to", "console/input/3/to/main/1/on").label, "Goes to (input 3, main 1)");
    assertEquals(offered("in group", "console/input/3/in/dca/2").label, "In group (input 3, dca 2)");
    assertEquals(offered("bus goes to", "console/bus/2/to/main/1/on").label, "Bus goes to (bus 2, main 1)");
  } finally {
    await hub.stop();
  }
});
