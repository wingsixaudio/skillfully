// A value only some devices can set, such as a name; what feeds an input; and what a meter reads right now.

import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { look, type Looking, toolsFor } from "../core/agent_tools.ts";
import { assert, assertEquals } from "./assert.ts";
import { board, hubWith, SIM, SWITCH, until } from "./helpers.ts";

Deno.test("a definition says a value can be set only on a device that says it can set it", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-settable-" });
  const definition = (value: Record<string, unknown>) => ({
    capability: "sample",
    version: 1,
    title: "Sample",
    description: "A made-up kind of thing, for a test.",
    options: { type: "object" },
    values: [{ key: "label", title: "Label", kind: "text", ...value }],
  });
  const loaded = async (value: Record<string, unknown>) => {
    await Deno.writeTextFile(`${dir}/sample.json`, JSON.stringify(definition(value)));
    return await Capabilities.load(dir);
  };
  try {
    const all = await loaded({ writable: false, writableWhen: "relabel" });
    // A device that says nothing reads it. One that says it can set it, sets it.
    assertEquals(all.resolve({ sample: {} }, "sample/label")!.def.writable, false);
    assertEquals(all.resolve({ sample: { relabel: true } }, "sample/label")!.def.writable, true);
    assertEquals(all.writeProblem({ sample: {} }, "sample/label", "x")?.code, "read_only");
    assertEquals(all.writeProblem({ sample: { relabel: true } }, "sample/label", "x"), null);
    assertEquals(all.writeProblem({ sample: { relabel: true } }, "sample/label", 3)?.code, "invalid");
    // What it promises to report says the same.
    assertEquals(all.promised({ sample: { relabel: true } })[0].def.writable, true);
    assertEquals(all.promised({ sample: {} })[0].def.writable, false);
    // A value that can always be set has no use for an option that says when.
    const refused = await loaded({ writable: true, writableWhen: "relabel" }).then(
      () => "",
      (e) => String(e.message),
    );
    assert(/can always be set, and also names an option/.test(refused), refused);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
});

Deno.test("a board's names can be set when the board says so, and what feeds an input is read", async () => {
  const console = (await Capabilities.load(CAPABILITIES_DIR)).get("console")!;
  const base = { inputs: 8, buses: 4, level: { min: -90, max: 10 } };
  const can = {
    ...base,
    rename: true,
    source: true,
    bus: { name: true, rename: true },
    section: { name: true, rename: true },
  };
  const some = { ...base, bus: { name: true }, section: { name: true } };
  const settable = (o: Record<string, unknown>) =>
    ["input/3/name", "bus/2/name", "section/dca/1/name"].map((k) => console.resolve(o, k)?.def.writable);
  assertEquals(settable(can), [true, true, true]);
  assertEquals(settable(some), [false, false, false]);
  // Each on its own: a board may let its inputs be renamed and not its buses.
  assertEquals(settable({ ...some, rename: true }), [true, false, false]);
  const source = console.resolve(can, "input/3/source")!;
  assertEquals([source.def.kind, source.def.writable], ["text", false]);
  assertEquals([console.resolve(base, "input/3/source"), console.resolve(can, "input/9/source")], [
    null,
    null,
  ]);
});

Deno.test("the simulated board is renamed, keeps as much of a name as it keeps, and says what feeds each input", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    const desk = board(hub);
    const by = { actor: hub.owner.id, via: "test" };
    const named = await desk.set("console/input/17/name", "Snare top", by);
    assertEquals([named.ok, desk.state.get("console/input/17/name")], [true, "Snare top"]);
    // The board keeps 16 characters. What it then holds is what is reported, and said to differ.
    const long = await desk.set("console/bus/3/name", "Monitors stage left", by);
    assertEquals(long.ok && !long.superseded ? [long.value, long.adjusted] : long, [
      "Monitors stage l",
      true,
    ]);
    const dca = await desk.set("console/section/dca/2/name", "Band", by);
    assertEquals([dca.ok, desk.state.get("console/section/dca/2/name")], [true, "Band"]);
    const not = await desk.set("console/input/17/name", 17, by);
    assertEquals(not.ok ? "set" : not.error.code, "invalid");
    // What feeds an input is the board's to say.
    assertEquals(
      [desk.state.get("console/input/17/source"), desk.state.get("console/input/40/source")],
      ["Socket 17", "USB 8"],
    );
    const patch = await desk.set("console/input/17/source", "Socket 1", by);
    assertEquals(patch.ok ? "set" : patch.error.code, "read_only");
    // A rule is told a name is something it can set, and what feeds an input is not.
    const offered = (find: string, key: string) =>
      hub.automations.values({ find, use: "read", device: "sim-console" }).values.find((v) => v.key === key)!;
    assertEquals(
      [
        offered("input name 17", "console/input/17/name").writable,
        offered("fed by 17", "console/input/17/source").writable,
      ],
      [true, false],
    );
  } finally {
    await hub.stop();
  }
});

Deno.test("the agent reads what a device's meters say right now, as far as it may see", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: SWITCH, mode: "act" }]);
  try {
    const desk = board(hub), plug = hub.hosts.get("sim-switch")!;
    await plug.whenReady();
    const looking = (hosts: unknown[], see: (key: string) => boolean = () => true) =>
      ({
        hosts: () => hosts,
        sees: () => true,
        seer: () => see,
        writesThrough: () => "controls",
        readsLog: false,
        entry: () => false,
        capabilities: hub.capabilities,
        log: hub.log,
        kept: { screens: () => [] },
      }) as unknown as Looking;
    const l = looking([desk, plug]);
    const names = (x: Looking) => toolsFor(x).map((t) => t.name);
    // On offer where a device in reach has meters, and not otherwise.
    assert(names(l).includes("read_meters"));
    assert(!names(looking([plug])).includes("read_meters"));

    const by = { actor: hub.owner.id, via: "test" };
    await desk.set("console/input/3/fader", 0, by);
    await desk.set("console/input/4/mute", true, by);
    await desk.set("console/input/4/fader", 0, by);
    await until("the board's meters are heard", () => (desk.metersNow?.().size ?? 0) > 60);
    await new Promise((r) => setTimeout(r, 450));
    const read = async (x: Looking, input: Record<string, unknown>) =>
      JSON.parse((await look(x, "read_meters", { device: "sim-console", ...input })).content);
    const two = await read(l, { meters: ["console/input/3/meter", "console/input/4/meter"] });
    // An input that is up reads something. One that is muted reads the bottom of its range: nothing.
    assert(two.reads["console/input/3/meter"] > -40, JSON.stringify(two.reads));
    assertEquals(two.reads["console/input/4/meter"], -90);
    assertEquals(two.kinds, [{
      meter: "console/input/{input}/meter",
      title: "Input meter",
      unit: "dB",
      nothing_at: -90,
      most: 0,
    }]);
    assert(!Number.isNaN(Date.parse(two.at)));
    // A star stands for any one part, and everything is read when nothing is named.
    const buses = await read(l, { meters: ["console/bus/*/meter"] });
    assertEquals(Object.keys(buses.reads).length, 16);
    const all = await read(l, { limit: 200 });
    assertEquals([Object.keys(all.reads).length, all.more], [48 + 16 + 1, 0]);
    // Only what this person may see.
    const narrow = await read(looking([desk], (key) => key === "console/input/3/meter"), {});
    assertEquals(Object.keys(narrow.reads), ["console/input/3/meter"]);
    const none = await read(l, { meters: ["console/input/99/meter"] });
    assertEquals([none.reads, none.note], [{}, "No meter by those names is being read that you can see."]);
    // What a meter read is never written down: the log says which tool and how many.
    const noted = (await look(l, "read_meters", { device: "sim-console" })).note;
    assertEquals(Object.keys(noted).sort(), ["device", "found", "more", "tool"]);
  } finally {
    await hub.stop();
  }
});
