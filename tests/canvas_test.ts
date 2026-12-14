// Canvas, as this hub ships it: what the hub lets the person in front of a canvas reach, and that the pieces
// Canvas draws fit the definitions this hub holds. What a canvas is and where its pieces go is tested with
// Canvas, in the store. These run against the copy starter.json names (see tools/starter.ts).

import { assert, assertEquals } from "./assert.ts";
import { ajv } from "../contract/mod.ts";
import schema from "../starter/canvas/canvas.schema.json" with { type: "json" };
import "../starter/canvas/canvas.js";
import "../starter/canvas/starters.js";
import { CANVAS, hubWith, ofType, Phone, SIM, SWITCH, until } from "./helpers.ts";

// deno-lint-ignore no-explicit-any
const C = (globalThis as any).SkillfullyCanvas;
// deno-lint-ignore no-explicit-any
const STARTERS = (globalThis as any).SkillfullyCanvasStarters as { id: string; needs: string; doc: any }[];
const valid = ajv.compile(schema);
// deno-lint-ignore no-explicit-any
const canvas = (pieces: any[], more = {}) => ({
  kind: "canvas",
  name: "Test",
  pages: [{ name: "One", pieces }],
  ...more,
});

Deno.test("a section of a board is described by the names the board gives it", async () => {
  const { Capabilities, CAPABILITIES_DIR } = await import("../core/capabilities.ts");
  const defs = { console: (await Capabilities.load(CAPABILITIES_DIR)).get("console")!.def };
  const board = {
    id: "b",
    name: "Board",
    capabilities: { console: { section: { fader: { min: -90, max: 10 } } } },
  };
  const fader = C.describe("console/section/dca/3/fader", defs, board);
  assertEquals(
    [fader.kind, fader.writable, fader.title, fader.which, fader.unit, fader.min, fader.max],
    ["number", true, "Section fader", "dca 3", "dB", -90, 10],
  );
  assertEquals(C.describe("console/section/main/st/mute", defs, board).kind, "boolean");
  // The same goes for any part of a name the device chose.
  assertEquals(C.describe("console/input/2/own/eq/1g", defs, board).which, "input 2, eq 1g");
  // A section's meter cannot be counted out from the definition. It is listed when the hub says the device
  // has sent it, and only if it is a meter this device says it has.
  const main = "console/section/main/st/meter";
  const metered = {
    ...board,
    capabilities: { console: { section: { meter: { min: -90, max: 0 } } } },
    meters: [main, "console/section/main/st/fader", "nothing/at/all"],
  };
  assertEquals(C.meters(defs, metered), [main]);
  assertEquals([
    C.meters(defs, { ...metered, meters: undefined }),
    C.meters(defs, { ...board, meters: [main] }),
  ], [
    [],
    [],
  ]);
  const m = C.describe(main, defs, metered);
  assertEquals([m.meter, m.which, m.min, m.max, m.high, m.over], [true, "main st", -90, 0, -12, -3]);
  // What kind of thing a section is: one of a few words, each with what a person is shown for it.
  const kind = C.describe("console/section/main/st/kind", defs, board);
  assertEquals([kind.kind, kind.writable, kind.choices.length, kind.choices[2]], [
    "text",
    false,
    6,
    { value: "group", title: "Control group" },
  ]);
  // Where a device has only some of the words, a screen is told those.
  const has = (more: Record<string, unknown>) => ({
    ...board,
    capabilities: { console: { ...board.capabilities.console, ...more } },
  });
  assertEquals(C.describe("console/input/3/bus/2/tap", defs, has({ taps: ["post", "pre"] })).choices, [
    { value: "pre", title: "Before fader" },
    { value: "post", title: "After fader" },
  ]);
  // A name can be set on a board that says its names can be, and is only read on one that does not.
  assertEquals(
    [
      C.describe("console/section/dca/1/name", defs, has({ section: { name: true, rename: true } })).writable,
      C.describe("console/section/dca/1/name", defs, has({ section: { name: true } })).writable,
    ],
    [true, false],
  );
  // A fixed word between two things the board names keeps them apart.
  assertEquals(C.describe("console/input/3/to/main/st/on", defs, has({ to: {} })).which, "input 3, main st");
  assertEquals(
    C.describe("console/section/main/st/to/mtx/2/on", defs, has({ section: { to: {} } })).which,
    "main st, mtx 2",
  );
});

Deno.test("whatever a canvas has on it, the hub holds each person to their own reach", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: SWITCH, mode: "act" }, { dir: CANVAS }]);
  try {
    const role = (name: string, abilities: string[]) => {
      const r = hub.accounts.saveRole(hub.owner.id, { name, grants: { canvas: abilities } }, () => true);
      assert(r.ok);
      return r.role.id;
    };
    const players = role("Players", ["see-my-ears", "adjust-my-ears"]);
    const builders = role("Builders", ["see", "use", "arrange"]);
    const sam = await Phone.connect(
      hub,
      await hub.member("Sam", { roles: [players], slots: { ears: 3 } }),
      "canvas",
    );
    const kim = await Phone.connect(hub, await hub.member("Kim", { roles: [builders], slots: {} }), "canvas");
    await until("both are greeted", () => sam.hello !== null && kim.hello !== null);

    // The hub tells each screen its own person's reach, with their slots already filled in.
    assertEquals(sam.hello.reach.write, { console: ["input/*/bus/3/level", "input/*/bus/3/pan"] });
    assertEquals(sam.hello.reach.read.documents, ["**"]);
    assertEquals(sam.hello.reach.write.documents, undefined);
    assertEquals(kim.hello.reach.write, { any: ["**"], documents: ["**"] });

    // Kim starts a canvas for everyone's ears. Sam is given it, and may not change it.
    const ears = STARTERS.find((s) => s.id === "my-ears")!.doc;
    assert((await kim.putDoc("my-ears", ears)).ok);
    const given = await sam.docs();
    assertEquals(given.docs.map((d: { id: string; write: boolean }) => [d.id, d.write]), [[
      "my-ears",
      false,
    ]]);
    assertEquals(given.create, false);
    assert(!(await sam.putDoc("my-ears", { ...ears, name: "Mine now" })).ok);

    // What Sam's copy of that canvas is tied to is Sam's own bus, and it works.
    const mine = C.layout(given.docs[0].doc, 0, sam.hello.me.slots).pieces.find((p: { type: string }) =>
      p.type === "slider"
    );
    assertEquals(mine.key, "console/input/1/bus/3/level");
    assert(C.may(sam.hello.reach.write, mine.key));
    assert((await sam.set(mine.key, -12)).ok);

    // A canvas that reaches further does not carry Sam further: the hub refuses, and writes it down.
    const strips = STARTERS.find((s) => s.id === "channel-strips")!.doc;
    assert((await kim.putDoc("channel-strips", strips)).ok);
    const theirs = C.layout(strips, 0, sam.hello.me.slots).pieces.find((p: { type: string }) =>
      p.type === "slider"
    );
    assertEquals(theirs.key, "console/input/1/bus/1/level");
    assert(!C.may(sam.hello.reach.write, theirs.key));
    const refused = await sam.set(theirs.key, 0);
    assertEquals([refused.ok, refused.error.code], [false, "not_allowed"]);
    assert(
      ofType(hub, "skillfully.command.rejected").some((e) =>
        e.actor === sam.id && e.subject === `sim-console:${theirs.key}`
      ),
    );
    assert(!(await sam.set("switch/outlet/1/on", true, "sim-switch")).ok);
    // Kim, who was given everything on a canvas, can.
    assert((await kim.set(theirs.key, -3)).ok);
    assert((await kim.set("switch/outlet/1/on", true, "sim-switch")).ok);

    assertEquals((await kim.docs()).docs.map((d: { id: string }) => d.id), ["channel-strips", "my-ears"]);
    await sam.close();
    await kim.close();
  } finally {
    await hub.stop();
  }
});

Deno.test("a canvas can have a desktop layout of its own: a whole screen of fine cells", async () => {
  await import("../starter/canvas/changes.js");
  const E = C.edit;
  const desk = {
    columns: 48,
    rows: 27,
    pages: [
      {
        name: "Mix",
        pieces: [
          { type: "label", at: [1, 1, 16, 2], text: "Front of house", size: "large" },
          { type: "slider", at: [1, 4, 3, 12], key: "console/input/1/bus/1/level", title: "In 1" },
          { type: "goto", at: [43, 26, 6, 2], page: "Lights" },
        ],
      },
      {
        name: "Lights",
        pieces: [{ type: "button", at: [1, 1, 8, 4], key: "switch/outlet/1/on", value: true }],
      },
    ],
  };
  // deno-lint-ignore no-explicit-any
  const doc: any = canvas([{ type: "toggle", at: [1, 1, 2, 1], key: "switch/outlet/1/on" }], {
    desktop: desk,
  });
  assertEquals(C.check(doc), []);
  assert(valid(doc), "the schema refuses a desktop layout as the guide writes it");
  // The guide's own example is a canvas.
  const guide = await Deno.readTextFile(`${CANVAS}/README.md`);
  const shown = JSON.parse(/## Desktop and mobile[\s\S]*?```json\n([\s\S]*?)```/.exec(guide)![1]);
  assertEquals(C.check(shown), []);
  assert(valid(shown), "the schema refuses the guide's desktop example");

  // Each layout as a canvas of its own.
  assertEquals(C.face(doc, "mobile"), doc);
  const face = C.face(doc, "desktop");
  assertEquals([face.columns, face.rows, face.fixed, face.pages.length], [48, 27, true, 2]);
  assertEquals(C.face(canvas([]), "desktop"), null);
  const plan = C.layout(face, 0);
  assertEquals([plan.columns, plan.rows, plan.fixed, plan.pieces.length], [48, 27, true, 3]);
  assertEquals(C.layout(doc, 0).fixed, false);
  // Left out, the grid is 48 by 27.
  const bare = C.face({ ...doc, desktop: { pages: desk.pages } }, "desktop");
  assertEquals([bare.columns, bare.rows], [48, 27]);
  assertEquals(C.face({ ...doc, desktop: { columns: 32, pages: desk.pages } }, "desktop").rows, 18);

  // Changing one layout keeps the other.
  const moved = E.move(face, 0, "2", 3, 1);
  const back = C.unface(doc, moved, "desktop");
  assertEquals(back.pages, doc.pages);
  assertEquals(back.desktop.pages[0].pieces[1].at, [4, 5, 3, 12]);
  assertEquals(C.check(back), []);
  const mobile = C.unface(doc, E.move(doc, 0, "1", 1, 0), "mobile");
  assertEquals(mobile.desktop, doc.desktop);
  assertEquals(mobile.pages[0].pieces[0].at, [2, 1, 2, 1]);
  assert(!("fixed" in mobile) && !("rows" in mobile));

  // A desktop grid has no row past its last: a piece stops there, and one written past it is refused.
  const low = E.move(face, 0, "2", 0, 40);
  assertEquals(C.face(C.unface(doc, low, "desktop"), "desktop").pages[0].pieces[1].at, [1, 16, 3, 12]);
  assertEquals(E.resize(face, 0, "1", 0, 40).pages[0].pieces[0].at, [1, 1, 16, 27]);
  const past = {
    ...doc,
    desktop: { ...desk, pages: [{ name: "Mix", pieces: [{ type: "clock", at: [1, 26, 4, 4] }] }] },
  };
  assert(
    C.check(past).some((p: string) => p.includes("Desktop page 1, piece 1 (clock) reaches below row 27")),
  );
  // A piece added to a desktop layout is about the size it would be on a phone, and lands where there is room.
  const added = E.add(face, 1, null, E.fresh("button", 48, true));
  assertEquals(added.doc.pages[1].pieces[1].at, [9, 1, 4, 2]);
  // A goto goes to a page of its own layout.
  const lost = { ...doc, desktop: { ...desk, pages: [desk.pages[0]] } };
  assert(C.check(lost).some((p: string) => p.includes('"Lights", which this canvas does not have')));

  // What a desktop layout may be.
  const wrong: [string, unknown][] = [
    ['"desktop.columns" is how many columns', { ...doc, desktop: { ...desk, columns: 200 } }],
    ['"desktop.rows" is how many rows', { ...doc, desktop: { ...desk, rows: 3 } }],
    ['"desktop" has "zoom"', { ...doc, desktop: { ...desk, zoom: 2 } }],
    ['"desktop" needs "pages"', { ...doc, desktop: { columns: 48 } }],
    ['"desktop" is the layout for a computer', { ...doc, desktop: [] }],
  ];
  for (const [words, bad] of wrong) {
    const problems: string[] = C.check(bad);
    assert(problems.some((p) => p.includes(words)), `${words}: ${JSON.stringify(problems)}`);
    assert(!valid(bad), `the schema took: ${words}`);
  }
  // An empty desktop layout has a page for each of the canvas's pages.
  assertEquals(C.emptyDesktop(doc), { columns: 48, rows: 27, pages: [{ name: "One", pieces: [] }] });
});

Deno.test("a button with steps does several things in turn, each a value or an action, or a wait", async () => {
  const movie = {
    type: "button",
    at: [1, 1, 2, 1],
    title: "Movie night",
    steps: [
      { key: "switch/outlet/1/on", value: true },
      { wait: 2.5 },
      { key: "console/input/{ears}/bus/1/level", device: "sim-console", value: -10 },
      { key: "generic/action/launch", value: { app: "youtube" } },
    ],
  };
  const doc = canvas([movie]);
  assertEquals(C.check(doc), []);
  assert(valid(doc), "the schema refuses a button with steps");
  // The guide's own example is a canvas.
  const guide = await Deno.readTextFile(`${CANVAS}/README.md`);
  const block = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1])
    .find((b) => b.includes("Movie night"))!;
  const shown = JSON.parse(block);
  assertEquals(C.check(canvas([shown])), []);
  // Names in braces are filled in each step, from the person's slots; a missing one is reported.
  const [made] = C.layout(doc, 0, { ears: "3" }).pieces;
  assertEquals(made.steps[2], { key: "console/input/3/bus/1/level", device: "sim-console", value: -10 });
  assertEquals(made.steps[1], { wait: 2.5 });
  assertEquals(C.layout(doc, 0, {}).pieces[0].missing, ["ears"]);

  const wrong: [string, unknown][] = [
    ['a button with "steps" has no "key"', canvas([{ ...movie, key: "switch/outlet/1/on" }])],
    ['a button with "steps" needs a "title"', canvas([{ ...movie, title: undefined }])],
    ['"steps" is a list of 1 to 16', canvas([{ ...movie, steps: [] }])],
    ['"steps" is a list of 1 to 16', canvas([{ ...movie, steps: Array(17).fill({ wait: 1 }) }])],
    ['"wait" is a number of seconds', canvas([{ ...movie, steps: [{ wait: 60 }] }])],
    ["a wait has nothing but", canvas([{ ...movie, steps: [{ wait: 1, key: "a/b" }] }])],
    ['step 1 has "values"', canvas([{ ...movie, steps: [{ key: "a/b", values: 1 }] }])],
    ["step 1 needs a key such as", canvas([{ ...movie, steps: [{ value: 1 }] }])],
    ["needs a key such as", canvas([{ type: "button", at: [1, 1] }])],
  ];
  for (const [words, bad] of wrong) {
    const problems: string[] = C.check(JSON.parse(JSON.stringify(bad)));
    assert(problems.some((p) => p.includes(words)), `${words}: ${JSON.stringify(problems)}`);
    assert(!valid(JSON.parse(JSON.stringify(bad))), `the schema took: ${words}`);
  }
});

Deno.test("a list piece shows a list a device holds, and says which row to mark", async () => {
  const list = (more = {}) => canvas([{ type: "list", at: [1, 1, 4, 5], key: "plan/items", ...more }]);
  const good = [
    list(),
    list({ title: "Order", device: "sim-plan", show: ["title", "key", "length"] }),
    list({ mark: { field: "number", key: "plan/now/item/number" } }),
    list({ mark: { field: "number", key: "plan/now/item/number", device: "sim-plan" } }),
  ];
  for (const doc of good) {
    assertEquals(C.check(doc), [], JSON.stringify(doc));
    assert(valid(doc), JSON.stringify(valid.errors));
  }
  const wrong: [string, unknown][] = [
    ["it needs a key", canvas([{ type: "list", at: [1, 1, 4, 5] }])],
    ['"show" is 1 to 12 names', list({ show: [] })],
    ['"show" is 1 to 12 names', list({ show: ["title", "title"] })],
    ['"show" is 1 to 12 names', list({ show: ["Title"] })],
    ['"show" is 1 to 12 names', list({ show: "title" })],
    ["its mark needs a key", list({ mark: { field: "number" } })],
    ['"mark" is { "field"', list({ mark: { key: "plan/now/item/number" } })],
    ['"mark" is { "field"', list({ mark: { field: "number", key: "plan/now/item/number", is: 3 } })],
    ["which a list does not have", list({ value: 1 })],
  ];
  for (const [words, bad] of wrong) {
    const problems: string[] = C.check(bad);
    assert(problems.some((p) => p.includes(words)), `${words}: ${JSON.stringify(problems)}`);
    assert(!valid(bad), `the schema took: ${words}`);
  }

  // Laid out, the mark keeps its field and has its key filled like any other key.
  const placed = C.layout(good[3], 0, {}).pieces[0];
  assertEquals(placed.mark, { field: "number", key: "plan/now/item/number", device: "sim-plan" });

  // What each row holds comes from the device's definition, which is all a canvas needs to draw any list.
  const { Capabilities, CAPABILITIES_DIR } = await import("../core/capabilities.ts");
  const defs = { plan: (await Capabilities.load(CAPABILITIES_DIR)).get("plan")!.def };
  const info = C.describe("plan/items", defs, null);
  assertEquals([info.kind, info.fields.map((f: { name: string }) => f.name).slice(0, 2)], ["list", [
    "number",
    "title",
  ]]);
  assertEquals(C.describe("plan/next/title", defs, null).fields, undefined);
  // A list about people says which field is the person, so a screen can leave that one out of what it shows.
  assertEquals(C.describe("plan/people", defs, null).people, { id: "person", name: "name" });
  assertEquals(info.people, undefined);
});
