// A value that is one of a few fixed words: how a definition says what kind of thing something is, in
// words every driver uses alike.

import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { assert, assertEquals } from "./assert.ts";
import { board, hubWith, SIM } from "./helpers.ts";

const definition = (value: Record<string, unknown>) => ({
  capability: "sample",
  version: 1,
  title: "Sample",
  description: "A made-up kind of thing, for a test.",
  options: { type: "object" },
  values: [{ key: "shape", title: "Shape", writable: true, ...value }],
});
const ROUND = { value: "round", title: "Round", description: "No corners." };
const SQUARE = { value: "square", title: "Square" };

Deno.test("a definition says a value is one of a few fixed words, and the hub holds it to them", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-choices-" });
  const loaded = async (value: Record<string, unknown>) => {
    await Deno.writeTextFile(`${dir}/sample.json`, JSON.stringify(definition(value)));
    return await Capabilities.load(dir);
  };
  const refused = async (value: Record<string, unknown>) =>
    await loaded(value).then(() => "", (e) => String(e.message));
  try {
    const all = await loaded({ kind: "text", choices: [ROUND, SQUARE] });
    const found = all.resolve({ sample: {} }, "sample/shape")!;
    assertEquals(found.def.choices, [ROUND, SQUARE]);
    assertEquals(all.kindProblem(found, "round"), null);
    // Anything else is refused, with what it can be. So is something that is not text at all.
    assertEquals(all.kindProblem(found, "oval"), {
      code: "invalid",
      message: "Shape is one of: round, square",
    });
    assertEquals(all.kindProblem(found, "Round")?.code, "invalid");
    assertEquals(all.kindProblem(found, "")?.code, "invalid");
    assertEquals(all.kindProblem(found, 1)?.message, "Shape must be a text");
    assertEquals(all.writeProblem({ sample: {} }, "sample/shape", "square"), null);
    assertEquals(all.writeProblem({ sample: {} }, "sample/shape", "oval")?.code, "invalid");

    // Only plain text can be one of a set, a word is there once, and a word is a plain lowercase one.
    assert(
      /has choices, and only plain text can/.test(
        await refused({ kind: "number", choices: [ROUND, SQUARE] }),
      ),
    );
    assert(
      /only plain text can/.test(
        await refused({ kind: "text", format: "date-time", choices: [ROUND, SQUARE] }),
      ),
    );
    assert(/gives the same choice twice/.test(await refused({ kind: "text", choices: [ROUND, ROUND] })));
    assert(/not a valid capability definition/.test(await refused({ kind: "text", choices: [ROUND] })));
    assert(
      /not a valid capability definition/.test(
        await refused({ kind: "text", choices: [ROUND, { value: "Not A Word", title: "x" }] }),
      ),
    );
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
});

Deno.test("a board says what kind of thing each of its sections is, in words every board shares", async () => {
  const console = (await Capabilities.load(CAPABILITIES_DIR)).get("console")!;
  const base = { inputs: 8, buses: 4, level: { min: -90, max: 10 } };
  const o = {
    ...base,
    linked: true,
    width: true,
    bus: { linked: true, width: true },
    section: { kind: true, linked: true, width: true },
  };
  assertEquals(console.optionsProblem(o), null);
  const kind = console.resolve(o, "section/st/1/kind")!;
  assertEquals(
    [kind.def.kind, kind.def.writable, kind.def.choices?.map((c) => c.value)],
    ["text", false, ["main", "matrix", "group", "mute-group", "effect", "other"]],
  );
  // Each word says what it means, since it is what a person, a screen and an agent go by.
  assert(kind.def.choices!.every((c) => c.title && (c.description ?? "").length > 20));
  assertEquals(console.resolve(base, "section/st/1/kind"), null, "not unless the board says so");
  // Which strips are tied as a stereo pair: the other one's number, or its name among sections.
  const input = console.resolve(o, "input/3/linked")!, bus = console.resolve(o, "bus/4/linked")!;
  assertEquals([input.def.kind, input.min, input.max, input.def.writable], ["number", 0, 8, false]);
  assertEquals([bus.def.kind, bus.min, bus.max], ["number", 0, 4]);
  assertEquals(console.resolve(o, "section/mtx/2/linked")!.def.kind, "text");
  // Or the strip is stereo in itself, on a board built that way. One or the other, as the board is made.
  for (const key of ["input/3/width", "bus/4/width", "section/mtx/2/width"]) {
    const width = console.resolve(o, key)!;
    assertEquals([key, width.def.writable, width.def.choices?.map((c) => c.value)], [key, false, [
      "mono",
      "stereo",
      "mid-side",
    ]]);
    assertEquals(console.resolve(base, key), null);
  }
  assertEquals(
    [
      console.resolve(o, "input/9/linked"),
      console.resolve(base, "input/3/linked"),
      console.resolve(base, "bus/1/linked"),
    ],
    [null, null, null],
  );
});

Deno.test("the simulated board's sections say what they are, and a kind it does not have is not passed on", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    const desk = board(hub);
    assertEquals(
      ["fx/1", "fx/4", "dca/2", "main/1"].map((s) => desk.state.get(`console/section/${s}/kind`)),
      ["effect", "effect", "group", "main"],
    );
    // What kind of thing something is belongs to the board to say. Nobody sets it.
    const r = await desk.set("console/section/main/1/kind", "matrix", { actor: hub.owner.id, via: "test" });
    assertEquals(r.ok ? "set" : r.error.code, "read_only");
    // The rules' list of values offers the words it can be, as it does for a tag that is a choice.
    const offered = hub.automations.values({ find: "section kind", use: "read", device: "sim-console" })
      .values.find((v) => v.key === "console/section/main/1/kind")!;
    assertEquals([offered.label, offered.options], [
      "Section kind (main 1)",
      ["main", "matrix", "group", "mute-group", "effect", "other"],
    ]);
  } finally {
    await hub.stop();
  }
});
