// The Team screen's profiles, with no page: what is read from an input, kept, and asked for when it is put back.

import { assert, assertEquals } from "./assert.ts";
import { ajv } from "../contract/mod.ts";
import schema from "../plugins/team/team.schema.json" with { type: "json" };
import "../plugins/team/profiles.js";

// deno-lint-ignore no-explicit-any
const T = (globalThis as any).SkillfullyTeam;
const valid = ajv.compile(schema);

const board = new Map<string, unknown>([
  ["console/input/9/name", "Lead Vox"],
  ["console/input/9/mute", false],
  ["console/input/9/fader", -5],
  ["console/input/9/bus/10/level", -20],
  ["console/input/9/bus/2/level", -6],
  ["console/input/9/bus/2/on", true],
  ["console/input/9/preamp/gain", 30],
  ["console/input/9/preamp/phantom", true],
  ["console/input/9/own/eq/2g", "-3.5"],
  ["console/input/9/own/eq/10g", "1.0"],
  ["console/input/9/own/eq/mdl", "STD"],
  ["console/input/9/own/send/3.mode", "PRE"],
  ["console/input/9/own/strip/col", "1"],
  ["console/input/90/mute", true],
  ["console/input/1/mute", true],
  ["plan/items", [{ title: "not a setting" }]],
]);

Deno.test("what a board reports is read under names that say whose it is, by place and not by number", () => {
  // One input and no buses: every setting of that input, and nothing of any other.
  const one = T.read(board, "console", { inputs: [9], ears: [] });
  assertEquals(Object.keys(one).sort(), [
    "in/1/bus/10/level",
    "in/1/bus/2/level",
    "in/1/bus/2/on",
    "in/1/fader",
    "in/1/mute",
    "in/1/own/eq/10g",
    "in/1/own/eq/2g",
    "in/1/own/eq/mdl",
    "in/1/own/send/3.mode",
    "in/1/own/strip/col",
    "in/1/preamp/gain",
    "in/1/preamp/phantom",
  ]);
  // The name is not a setting: a board does not let it be set. Input 90 is not input 9.
  assert(!("in/1/name" in one) && one["in/1/mute"] === false);
  assertEquals(T.read(Object.fromEntries(board), "console", { inputs: [9], ears: [] }), one);
  assertEquals(T.read(board, "console", { inputs: [2], ears: [] }), {});

  // Two inputs and the bus they are heard in. A send into that bus is theirs when it is from one of their
  // inputs, and is otherwise the send from another input, by that input's number.
  const mix = new Map<string, unknown>([
    ...board,
    ["console/input/1/bus/2/level", -12],
    ["console/input/1/bus/2/on", true],
    ["console/input/1/bus/3/level", -30],
    ["console/input/90/bus/2/level", -40],
  ]);
  const both = T.read(mix, "console", { inputs: [9, 1], ears: [2] });
  assertEquals(
    [both["in/1/ear/1/level"], both["in/1/ear/1/on"], both["in/1/bus/10/level"], both["in/2/mute"]],
    [-6, true, -20, true],
  );
  assertEquals([both["in/2/ear/1/level"], both["in/2/bus/3/level"], both["ear/1/from/90/level"]], [
    -12,
    -30,
    -40,
  ]);
  assert(!("in/1/bus/2/level" in both), "a send into their bus is kept once, as theirs");
  // A profile can be nothing but a mix: no inputs, and every input's send into the bus.
  assertEquals(T.read(mix, "console", { inputs: [], ears: [2] }), {
    "ear/1/from/9/level": -6,
    "ear/1/from/9/on": true,
    "ear/1/from/1/level": -12,
    "ear/1/from/1/on": true,
    "ear/1/from/90/level": -40,
  });

  // Shown: each input, then each bus, and in each the groups the names already say, the shared ones first.
  type Group = {
    id: string;
    kind: string;
    title: string;
    own: boolean;
    settings: { name: string; label: string }[];
  };
  type Place = { where: string; at: number; from: number; groups: Group[] };
  const shown: Place[] = T.sections(both, { inputs: [9, 1], ears: [2] });
  assertEquals(shown.map((p) => [p.where, p.at, p.from, p.groups.map((g) => g.title).join("|")]), [
    ["in", 1, 9, "Mute and fader|Sends|Sends into the ears|Gain and phantom power|eq|send|strip"],
    ["in", 2, 1, "Mute and fader|Sends|Sends into the ears"],
    ["ear", 1, 2, "From the other inputs"],
  ]);
  const names = (place: number, kind: string) =>
    shown[place].groups.find((g) => g.kind === kind)!.settings.map((s) => [s.name, s.label]);
  assertEquals(names(0, "strip"), [["in/1/fader", "fader"], ["in/1/mute", "mute"]]);
  // Numbers sort as numbers.
  assertEquals(names(0, "bus"), [["in/1/bus/10/level", "10 level"]]);
  assertEquals(names(0, "ears"), [["in/1/ear/1/level", "bus 2 level"], ["in/1/ear/1/on", "bus 2 on"]]);
  assertEquals(names(0, "own/eq"), [["in/1/own/eq/2g", "2g"], ["in/1/own/eq/10g", "10g"], [
    "in/1/own/eq/mdl",
    "mdl",
  ]]);
  assertEquals(names(0, "own/send"), [["in/1/own/send/3.mode", "3.mode"]]);
  assertEquals(names(2, "ears"), [["ear/1/from/90/level", "90 level"]]);
  assertEquals(shown[0].groups[0].id, "in/1/strip");
  // What there is to choose from when reading: each group once, whichever input it is on.
  assertEquals(
    T.offered(both).map((g: { kind: string; title: string; count: number }) => [g.kind, g.title, g.count]),
    [
      ["strip", "Mute and fader", 3],
      ["bus", "Sends", 2],
      ["ears", "Sends into the ears", 5],
      ["preamp", "Gain and phantom power", 2],
      ["own/eq", "eq", 3],
      ["own/send", "send", 1],
      ["own/strip", "strip", 1],
    ],
  );
});

Deno.test("a profile keeps the checked groups, and goes back on any inputs and buses", () => {
  const at = { inputs: [9], ears: [] };
  const kept = T.capture(board, "console", at, ["own/eq", "strip", "preamp"]);
  assertEquals(kept, {
    "in/1/fader": -5,
    "in/1/mute": false,
    "in/1/preamp/gain": 30,
    "in/1/preamp/phantom": true,
    "in/1/own/eq/2g": "-3.5",
    "in/1/own/eq/10g": "1.0",
    "in/1/own/eq/mdl": "STD",
  });
  assertEquals(T.capture(board, "console", at, []), {});

  const version = {
    at: "2026-11-29T18:00:00Z",
    ...at,
    values: kept,
    left_out: ["in/1/preamp/gain", "in/1/own/eq/mdl"],
  };
  const asked = T.changesFor(version, "console", { inputs: [12], ears: [] });
  assertEquals(asked.values, {
    "console/input/12/fader": -5,
    "console/input/12/mute": false,
    "console/input/12/preamp/phantom": true,
    "console/input/12/own/eq/2g": "-3.5",
    "console/input/12/own/eq/10g": "1.0",
  });
  // Each value asked for can be traced back to the setting it is kept as.
  assertEquals(asked.names["console/input/12/own/eq/2g"], "in/1/own/eq/2g");
  assertEquals(
    Object.keys(
      T.changesFor({ ...version, left_out: Object.keys(kept) }, "console", { inputs: [12], ears: [] }).values,
    ),
    [],
  );
  // With nowhere to go, nothing is asked for.
  assertEquals(T.changesFor(version, "console", { inputs: [], ears: [] }).values, {});

  // What it writes is a document the schema takes.
  const doc = {
    kind: "profile",
    name: "Wireless vocal",
    part: "Lead vocal",
    device: "board",
    versions: [version],
  };
  assert(valid(doc), JSON.stringify(valid.errors));
  assert(
    valid({
      ...doc,
      versions: [{ at: "x", inputs: [], ears: [5, 6], values: { "ear/1/from/3/level": -10 } }],
    }),
  );
  assert(
    valid({
      kind: "undo",
      profile: "profile-wireless-vocal",
      at: "2026-11-29T18:05:00Z",
      before: { "console/input/12/mute": true, "console/input/12/own/eq/2g": "0.0" },
    }),
  );
  assert(
    !valid({ ...doc, versions: [] }) && !valid({ ...doc, kind: "canvas" }) && !valid({ ...doc, extra: 1 }),
  );
  assert(!valid({ ...doc, versions: [{ ...version, inputs: [], ears: [] }] }), "read from nowhere");
  assert(!valid({ ...doc, versions: [{ ...version, values: { "in/1/own/eq/2g": { nested: true } } }] }));
  assert(!valid({ ...doc, versions: [{ ...version, values: { "has space": 1 } }] }));
});

Deno.test("a mix goes with its person: their own input's send first, and what is unchecked is not touched", () => {
  // Read from input 7 with the mix in bus 5. Input 9 was somebody else's then.
  const version = {
    at: "x",
    inputs: [7],
    ears: [5],
    values: {
      "in/1/mute": false,
      "in/1/bus/6/level": -30,
      "in/1/ear/1/level": -3,
      "ear/1/from/9/level": -20,
      "ear/1/from/10/level": -15,
    } as Record<string, unknown>,
  };
  // Put back where it was read from, every setting is where it was.
  assertEquals(T.changesFor(version, "console", { inputs: [7], ears: [5] }).values, {
    "console/input/7/mute": false,
    "console/input/7/bus/6/level": -30,
    "console/input/7/bus/5/level": -3,
    "console/input/9/bus/5/level": -20,
    "console/input/10/bus/5/level": -15,
  });
  // This week they are on input 9 and hear bus 6. Their own input's send into their ears is theirs, so it
  // stands before what input 9 used to send, and before what their input used to send to bus 6.
  const moved = T.changesFor(version, "console", { inputs: [9], ears: [6] });
  assertEquals(moved.values, {
    "console/input/9/mute": false,
    "console/input/9/bus/6/level": -3,
    "console/input/10/bus/6/level": -15,
  });
  assertEquals(moved.names["console/input/9/bus/6/level"], "in/1/ear/1/level");
  // Unchecked, that send is left as the board has it. Nothing else is put there in its place.
  const left = T.changesFor({ ...version, left_out: ["in/1/ear/1/level"] }, "console", {
    inputs: [9],
    ears: [6],
  });
  assertEquals(Object.keys(left.values), ["console/input/9/mute", "console/input/10/bus/6/level"]);
  // A profile headed for fewer places than it holds asks only for what has somewhere to go.
  assertEquals(Object.keys(T.changesFor(version, "console", { inputs: [9], ears: [] }).values), [
    "console/input/9/mute",
    "console/input/9/bus/6/level",
  ]);
});

Deno.test("a mix is kept against who was on each input, and a person's level follows them", () => {
  // Bus 5 is what the listener hears. Sam sings on input 3, Alex plays keys on 11 and 12, and nobody is
  // on input 20, where the tracks come in.
  const send = (input: number, level: number) => [`console/input/${input}/bus/5/level`, level] as const;
  const heard = new Map<string, unknown>([
    send(3, -10),
    send(11, -6),
    send(12, -8),
    send(20, -15),
    send(21, -90),
  ]);
  const sam = { person: "person_sam", part: "part_vox", nth: 1 };
  const on = new Map([
    [3, sam],
    [11, { person: "person_alex", part: "part_keys", nth: 1 }],
    [12, { person: "person_alex", part: "part_keys", nth: 2 }],
  ]);
  const at = { inputs: [], ears: [5] };
  const kept = T.read(heard, "console", at, on);
  // Each person's send is kept against them, and once more for whoever is next on that part.
  assertEquals(kept, {
    "ear/1/of/person_sam/part_vox/1/level": -10,
    "ear/1/part/part_vox/1/level": -10,
    "ear/1/of/person_alex/part_keys/1/level": -6,
    "ear/1/part/part_keys/1/level": -6,
    "ear/1/of/person_alex/part_keys/2/level": -8,
    "ear/1/part/part_keys/2/level": -8,
    "ear/1/from/20/level": -15,
    "ear/1/from/21/level": -90,
  });
  assertEquals(T.sourceOf("ear/1/of/person_sam/part_vox/1/level"), { by: "person", tail: "level", ...sam });
  assertEquals(T.sourceOf("ear/1/part/part_keys/2/level"), {
    by: "part",
    tail: "level",
    part: "part_keys",
    nth: 2,
  });
  assertEquals(T.sourceOf("ear/1/from/20/level"), { by: "number", tail: "level", from: 20 });
  assertEquals(T.sourceOf("in/1/ear/1/level"), null);
  // Shown: people, then parts, then the inputs kept by number.
  assertEquals(
    T.sections(kept, at)[0].groups.map((g: { id: string; title: string; settings: unknown[] }) => [
      g.id,
      g.title,
      g.settings.length,
    ]),
    [["ear/1/ears/person", "From people", 3], ["ear/1/ears/part", "For anyone on a part", 3], [
      "ear/1/ears/number",
      "From the other inputs",
      2,
    ]],
  );
  // A profile with no person on it is kept for its part alone, and one with no part by number.
  assertEquals(
    Object.keys(
      T.read(
        heard,
        "console",
        at,
        new Map([[3, { person: "", part: "part_vox", nth: 1 }], [11, { person: "p", part: "", nth: 1 }]]),
      ),
    ).slice(0, 2),
    ["ear/1/part/part_vox/1/level", "ear/1/from/11/level"],
  );

  const version = { at: "x", ...at, values: kept };
  const asked = (who: Map<number, unknown> | null, to = at) => T.changesFor(version, "console", to, who);
  // Put back with everyone where they were, every send is where it was.
  assertEquals(asked(on).values, Object.fromEntries(heard));
  assertEquals(asked(on).names["console/input/3/bus/5/level"], "ear/1/of/person_sam/part_vox/1/level");
  // This week Sam is on input 7, the listener hears bus 6, and someone new sings on input 3. Sam's level
  // goes to input 7. The new singer starts from what was last kept for that part, not from nothing. Alex
  // is not on, so nothing of theirs is sent anywhere.
  const moved = asked(new Map([[7, sam], [3, { person: "person_new", part: "part_vox", nth: 1 }]]), {
    inputs: [],
    ears: [6],
  });
  assertEquals(moved.values, {
    "console/input/7/bus/6/level": -10,
    "console/input/3/bus/6/level": -10,
    "console/input/20/bus/6/level": -15,
    "console/input/21/bus/6/level": -90,
  });
  assertEquals(
    [moved.names["console/input/7/bus/6/level"], moved.names["console/input/3/bus/6/level"]],
    ["ear/1/of/person_sam/part_vox/1/level", "ear/1/part/part_vox/1/level"],
  );
  // What was kept by number was kept for whatever was on that input. With somebody on it now it is passed
  // over, and the answer says for which inputs.
  const taken = asked(new Map([[20, { person: "person_new", part: "part_new", nth: 1 }]]));
  assertEquals(taken.values, { "console/input/21/bus/5/level": -90 });
  assertEquals(taken.passed, [20]);
  // Not when something has been kept for whoever is on it: then that is what goes there, and nothing is missing.
  const known = T.changesFor(
    { ...version, values: { ...kept, "ear/1/from/3/level": -50 } },
    "console",
    at,
    on,
  );
  assertEquals([known.values["console/input/3/bus/5/level"], known.passed], [-10, []]);
  assertEquals(asked(on).passed, []);
  // With no lineup to go by, only what was kept by number has anywhere to go.
  assertEquals(asked(null).values, {
    "console/input/20/bus/5/level": -15,
    "console/input/21/bus/5/level": -90,
  });
  // A level left out for a person keeps the part's level off their input as well.
  const without = T.changesFor(
    { ...version, left_out: ["ear/1/of/person_sam/part_vox/1/level"] },
    "console",
    at,
    on,
  );
  assert(!("console/input/3/bus/5/level" in without.values));
  // The profile's own inputs are its own, whoever the lineup says is on them.
  const own = T.changesFor(
    { at: "x", inputs: [3], ears: [5], values: { ...kept, "in/1/ear/1/level": -2 } },
    "console",
    { inputs: [3], ears: [5] },
    on,
  );
  assertEquals(own.values["console/input/3/bus/5/level"], -2);

  // Saved again the week Sam is away and Alex has turned the tracks down: what was kept for Sam is still
  // there for when Sam is back, and what is read now takes the place of what was kept for the same thing.
  const later = T.read(
    new Map<string, unknown>([send(11, -4), send(12, -8), send(20, -25), send(3, -90)]),
    "console",
    at,
    new Map([[11, on.get(11)!], [12, on.get(12)!]]),
  );
  const everyone = new Set(["person_sam", "person_alex", "part_vox", "part_keys"]);
  const next = T.withRemembered(later, kept, at, everyone);
  assertEquals(
    [
      next["ear/1/of/person_sam/part_vox/1/level"],
      next["ear/1/part/part_vox/1/level"],
      next["ear/1/from/3/level"],
    ],
    [-10, -10, -90],
  );
  assertEquals([next["ear/1/of/person_alex/part_keys/1/level"], next["ear/1/from/20/level"]], [-4, -25]);
  assertEquals(next["ear/1/from/21/level"], -90, "an input that reported nothing this time is still kept");
  // What was kept for a person or a part that is gone from the team is let go, and so is what was kept by
  // number for an input that is now the profile's own, or for a bus the profile no longer has.
  const fewer = T.withRemembered(later, kept, at, new Set(["person_alex", "part_vox", "part_keys"]));
  assert(!("ear/1/of/person_sam/part_vox/1/level" in fewer) && fewer["ear/1/part/part_vox/1/level"] === -10);
  assert(!("ear/1/from/20/level" in T.withRemembered({}, kept, { inputs: [20], ears: [5] }, everyone)));
  assertEquals(T.withRemembered({}, kept, { inputs: [], ears: [] }, everyone), {});
  // Only a mix is remembered. A channel's own settings are what was read, and nothing else.
  assertEquals(
    T.withRemembered({ "in/1/mute": true }, { "in/1/fader": -5 }, { inputs: [1], ears: [] }, everyone),
    {
      "in/1/mute": true,
    },
  );
  // Under names like these, a version is still something the schema takes.
  assert(
    valid({ kind: "profile", name: "Ears", device: "board", versions: [version] }),
    JSON.stringify(valid.errors),
  );
});

Deno.test("a profile holds the bus they hear itself, and other sections of the board such as an effect", () => {
  const heard = new Map<string, unknown>([
    ["console/bus/5/name", "Sam ears"],
    ["console/bus/5/mute", false],
    ["console/bus/5/fader", -3],
    ["console/bus/5/own/eq/1g", "2.0"],
    ["console/bus/5/own/dyn/thr", "-12.0"],
    ["console/bus/6/fader", 0],
    ["console/input/3/bus/5/level", -10],
    ["console/input/3/mute", true],
    ["console/section/fx/3/model/name", "REVERB"],
    ["console/section/fx/3/par/time", "1.5"],
    ["console/section/fx/4/par/time", "0.3"],
    ["console/section/dca/1/strip/mute", "0"],
    ["console/section/mtx/L/dyn/thr", "-6"],
  ]);
  const at = { inputs: [3], ears: [5], sections: [{ sort: "fx", which: "3" }, { sort: "mtx", which: "L" }] };
  const kept = T.read(heard, "console", at);
  // The bus's name is not a setting. Bus 6, effect 4 and the DCA are not this profile's.
  assertEquals(kept, {
    "ear/1/strip/mute": false,
    "ear/1/strip/fader": -3,
    "ear/1/own/eq/1g": "2.0",
    "ear/1/own/dyn/thr": "-12.0",
    "in/1/ear/1/level": -10,
    "in/1/mute": true,
    "sec/1/model/name": "REVERB",
    "sec/1/par/time": "1.5",
    "sec/2/dyn/thr": "-6",
  });
  assertEquals(T.read(heard, "console", { inputs: [], ears: [] }), {});
  assertEquals(T.sourceOf("ear/1/strip/mute"), null);

  type Place = {
    where: string;
    from: unknown;
    groups: { id: string; title: string; settings: { label: string }[] }[];
  };
  const shown: Place[] = T.sections(kept, at);
  // Each input, then each bus with what is its own before what is sent into it, then each other section.
  assertEquals(shown.map((p) => [p.where, p.from, p.groups.map((g) => `${g.id}=${g.title}`).join(" ")]), [
    ["in", 3, "in/1/strip=Mute and fader in/1/ears=Sends into the ears"],
    ["ear", 5, "ear/1/bus-strip=Mute and fader ear/1/bus-own/dyn=dyn ear/1/bus-own/eq=eq"],
    ["sec", { sort: "fx", which: "3" }, "sec/1/model=model sec/1/par=par"],
    ["sec", { sort: "mtx", which: "L" }, "sec/2/dyn=dyn"],
  ]);
  assertEquals(shown[1].groups[0].settings.map((s) => s.label), ["fader", "mute"]);
  assertEquals(shown[2].groups[1].settings.map((s) => s.label), ["time"]);
  // To choose from when reading: the inputs' groups, the mix, what is the bus's own, and other sections whole.
  assertEquals(
    T.offered(kept).map((g: { kind: string; title: string; count: number }) => [g.kind, g.title, g.count]),
    [
      ["strip", "Mute and fader", 1],
      ["ears", "Sends into the ears", 1],
      ["bus-strip", "Bus mute and fader", 2],
      ["bus-own/dyn", "Bus dyn", 1],
      ["bus-own/eq", "Bus eq", 1],
      ["sections", "Other sections", 3],
    ],
  );
  assertEquals(Object.keys(T.capture(heard, "console", at, ["bus-own/eq", "sections"])), [
    "ear/1/own/eq/1g",
    "sec/1/model/name",
    "sec/1/par/time",
    "sec/2/dyn/thr",
  ]);

  const version = { at: "x", ...at, values: kept, left_out: ["ear/1/strip/mute"] };
  // Put on another input, another bus and another effect, each goes where its own kind of thing is.
  const to = { inputs: [9], ears: [7], sections: [{ sort: "fx", which: "4" }, { sort: "mtx", which: "L" }] };
  const asked = T.changesFor(version, "console", to);
  assertEquals(asked.values, {
    "console/bus/7/fader": -3,
    "console/bus/7/own/eq/1g": "2.0",
    "console/bus/7/own/dyn/thr": "-12.0",
    "console/input/9/bus/7/level": -10,
    "console/input/9/mute": true,
    "console/section/fx/4/model/name": "REVERB",
    "console/section/fx/4/par/time": "1.5",
    "console/section/mtx/L/dyn/thr": "-6",
  });
  assertEquals(asked.names["console/section/fx/4/par/time"], "sec/1/par/time");
  // With nowhere said for a section, nothing of it is asked for.
  assert(
    !Object.keys(T.changesFor(version, "console", { inputs: [9], ears: [7] }).values).some((k) =>
      k.includes("/section/")
    ),
  );
  // Reading again does not carry a bus's own settings from before: they are what the board has, or nothing.
  assertEquals(T.withRemembered({}, kept, at, new Set()), {});
  // A profile can be an effect and nothing else, and the schema takes all of it.
  const only = {
    at: "x",
    inputs: [],
    ears: [],
    sections: [{ sort: "fx", which: "3" }],
    values: { "sec/1/par/time": "1.5" },
  };
  const doc = (v: unknown) => ({ kind: "profile", name: "Vocal reverb", device: "board", versions: [v] });
  assert(valid(doc(only)), JSON.stringify(valid.errors));
  assert(valid(doc(version)), JSON.stringify(valid.errors));
  assert(!valid(doc({ ...only, sections: [] })), "read from nowhere");
  assert(!valid(doc({ ...only, sections: [{ sort: "fx" }] })));
  assert(!valid(doc({ ...only, sections: [{ sort: "f x", which: "3" }] })));
});

Deno.test("what a profile holds can be changed by hand, and copied from one place to another of its kind", () => {
  const kept = {
    "in/1/mute": false,
    "in/1/own/eq/1g": "2.0",
    "in/1/own/eq/2g": "-3.5",
    "in/1/own/dyn/thr": "-12",
    "in/1/ear/1/level": -6,
    "in/1/ear/2/level": -8,
    "in/2/own/eq/1g": "0.0",
    "ear/1/strip/fader": -3,
    "ear/1/own/eq/1g": "1.0",
    "ear/1/of/person_a/part_b/1/level": -10,
    "sec/1/par/time": "1.5",
  };
  // One group of one input, by names that leave out which input it is.
  assertEquals(T.lifted(kept, "in", 1, "in/1/own/eq"), { "own/eq/1g": "2.0", "own/eq/2g": "-3.5" });
  // The whole of an input, a bus and a section.
  assertEquals(Object.keys(T.lifted(kept, "in", 1)), [
    "mute",
    "own/eq/1g",
    "own/eq/2g",
    "own/dyn/thr",
    "ear/1/level",
    "ear/2/level",
  ]);
  assertEquals(T.lifted(kept, "ear", 1), {
    "strip/fader": -3,
    "own/eq/1g": "1.0",
    "of/person_a/part_b/1/level": -10,
  });
  assertEquals(T.lifted(kept, "sec", 1), { "par/time": "1.5" });
  assertEquals(T.lifted(kept, "in", 3), {});

  // Put down on the second input of a profile that has one bus: the send into a second bus has nowhere to go.
  const places = { inputs: [7, 8], ears: [5], sections: [] };
  assertEquals(T.putDown(T.lifted(kept, "in", 1), "in", 2, places), {
    "in/2/mute": false,
    "in/2/own/eq/1g": "2.0",
    "in/2/own/eq/2g": "-3.5",
    "in/2/own/dyn/thr": "-12",
    "in/2/ear/1/level": -6,
  });
  assertEquals(T.putDown(T.lifted(kept, "ear", 1), "ear", 2, places)["ear/2/own/eq/1g"], "1.0");
  assertEquals(T.putDown(T.lifted(kept, "sec", 1), "sec", 3, places), { "sec/3/par/time": "1.5" });
  // Only what differs from what is held is a change. What it does not hold yet is new to it.
  const wanted = T.putDown(T.lifted(kept, "in", 1, "in/1/own/eq"), "in", 2, places);
  assertEquals(T.changed(kept, wanted), { "in/2/own/eq/1g": "2.0", "in/2/own/eq/2g": "-3.5" });
  assertEquals(T.changed(kept, { "in/1/mute": false, "in/1/own/eq/1g": "2.0" }), {});

  // A value typed in is the kind of thing the setting holds.
  assertEquals([T.typed("-4.5", -3), T.typed(" 7 ", 0), T.typed("", 0), T.typed("loud", 0)], [
    -4.5,
    7,
    undefined,
    undefined,
  ]);
  assertEquals([T.typed(true, false), T.typed("true", false)], [true, undefined]);
  assertEquals([T.typed("2.50", "2.0"), T.typed(3, "x"), T.typed("", "x")], ["2.50", "3", ""]);
});

Deno.test("a profile written when it held one input is read as one input and no buses", () => {
  const old = {
    kind: "profile",
    name: "Telecaster",
    device: "board",
    versions: [
      { at: "v2", from: 3, values: { mute: true, "own/eq/2g": "1.0" }, left_out: ["mute"] },
      { at: "v1", from: 4, label: "First", values: { fader: -5 } },
    ],
    undo: { input: 3, at: "x", before: { mute: false } },
  };
  assert(!valid(old), "the schema is of profiles as they are written now");
  const now = T.current(old);
  assertEquals(now.versions, [
    {
      at: "v2",
      inputs: [3],
      ears: [],
      sections: [],
      values: { "in/1/mute": true, "in/1/own/eq/2g": "1.0" },
      left_out: ["in/1/mute"],
    },
    { at: "v1", inputs: [4], ears: [], sections: [], label: "First", values: { "in/1/fader": -5 } },
  ]);
  assert(valid(now), JSON.stringify(valid.errors));
  assertEquals(T.changesFor(now.versions[0], "console", T.places(now.versions[0])).values, {
    "console/input/3/own/eq/2g": "1.0",
  });
  // One already written this way is left as it is, and what is not a profile is not touched.
  assertEquals(T.current(now), now);
  assertEquals(T.current({ kind: "team", parts: [] }), { kind: "team", parts: [] });
});

Deno.test("reading again shows what differs, and a profile keeps its five newest versions", () => {
  const was = {
    "in/1/mute": false,
    "in/1/fader": -5,
    "in/1/own/eq/2g": "-3.5",
    "in/1/own/dynxo/depth": "10.0",
  };
  const now = { "in/1/mute": false, "in/1/fader": -3, "in/1/own/eq/2g": "-3.5", "in/1/own/eq/3g": "2.0" };
  assertEquals(
    T.differences(was, now).map((d: { name: string; was: unknown; now: unknown }) => [d.name, d.was, d.now]),
    [["in/1/fader", -5, -3], ["in/1/own/dynxo/depth", "10.0", undefined], [
      "in/1/own/eq/3g",
      undefined,
      "2.0",
    ]],
  );
  assertEquals(T.differences(was, { ...was }), []);

  let profile: { versions: { at: string }[] } = { versions: [] };
  for (let i = 1; i <= 7; i++) {
    profile = T.withVersion(profile, { at: `v${i}`, inputs: [1], ears: [], values: {} });
  }
  assertEquals(profile.versions.map((v) => v.at), ["v7", "v6", "v5", "v4", "v3"]);

  assertEquals(T.slug("Sam's Telecaster!"), "profile-sam-s-telecaster");
  assertEquals(T.slug("Kit", ["profile-kit", "profile-kit-2"]), "profile-kit-3");
  assertEquals(T.slug("???"), "profile-unnamed");
  assert(/^[a-z0-9-]{1,59}$/.test(T.slug("x".repeat(200))), "and there is room for undo- before it");
});

Deno.test("a version too big for one document is kept in pages, and read back whole", () => {
  const bytes = (doc: unknown) => new TextEncoder().encode(JSON.stringify(doc)).length;
  const names = (() => {
    let n = 0;
    return () => `page-${++n}`;
  })();
  type Version = { at: string; values?: Record<string, unknown>; pages?: string[]; missing?: boolean };
  type Kept = {
    kept: { versions: Version[] };
    whole: { versions: Version[] };
    pages: { id: string; doc: { kind: string; profile: string; values: Record<string, unknown> } }[];
  };
  // One channel of a large board is a few hundred settings. Ten of them are far more than a document holds.
  const channels = (count: number, text: string) =>
    Object.fromEntries(
      Array.from({ length: count * 300 }, (_, i) => [`in/${1 + (i % count)}/own/group/setting-${i}`, text]),
    );
  const version = (at: string, values: Record<string, unknown>) => ({ at, inputs: [1], ears: [], values });
  const small = {
    kind: "profile",
    name: "Vocal",
    device: "board",
    versions: [version("v1", channels(1, "-3.5"))],
  };
  // A profile that fits is one document, as it always was.
  const one: Kept = T.packed("profile-vocal", small, names);
  assertEquals([one.kept, one.whole, one.pages], [small, small, []]);
  assertEquals(T.pageIds(one.kept), []);

  const kit = {
    kind: "profile",
    name: "Kit",
    device: "board",
    versions: [version("v2", channels(10, "-12.5")), version("v1", channels(1, "0.0"))],
  };
  assert(bytes(kit) > 64 * 1024);
  const big: Kept = T.packed("profile-kit", kit, names);
  // The big version is moved out, in as many pages as it takes. The small one stays where it was.
  assert(big.pages.length >= 2, String(big.pages.length));
  assertEquals(big.kept.versions.map((v) => [v.at, "values" in v, v.pages?.length ?? 0]), [
    ["v2", false, big.pages.length],
    ["v1", true, 0],
  ]);
  assertEquals(T.pageIds(big.kept), big.pages.map((p) => p.id));
  // Every document it writes is one the hub takes, and one the schema takes.
  for (const doc of [big.kept, ...big.pages.map((p) => p.doc)]) {
    assert(bytes(doc) < 64 * 1024, String(bytes(doc)));
    assert(valid(doc), JSON.stringify(valid.errors));
  }
  assertEquals(big.pages[0].doc, { kind: "values", profile: "profile-kit", values: big.pages[0].doc.values });
  // The page goes on with every value in it, and the names of the pages they are kept in.
  assertEquals(big.whole.versions[0].values, kit.versions[0].values);
  assertEquals(big.whole.versions[0].pages, T.pageIds(big.kept));

  // Read back, it is whole again.
  const shelf = new Map(big.pages.map((p) => [p.id, p.doc]));
  const back = T.unpacked(big.kept, (id: string) => shelf.get(id));
  assertEquals(back, big.whole);
  assertEquals(Object.keys(back.versions[0].values).length, 3000);
  // Kept again with a version added, what is already in pages is not written again.
  const more = T.withVersion(back, version("v3", channels(1, "1.0")));
  const again: Kept = T.packed("profile-kit", more, names);
  assertEquals(again.pages, []);
  assertEquals(again.kept.versions.map((v) => [v.at, "values" in v]), [["v3", true], ["v2", false], [
    "v1",
    true,
  ]]);
  // Five big versions are five sets of pages, and the profile's own document stays small.
  let grown = back;
  for (let i = 3; i <= 9; i++) {
    grown = T.packed("profile-kit", T.withVersion(grown, version(`v${i}`, channels(10, "x"))), names).whole;
  }
  const full: Kept = T.packed("profile-kit", grown, names);
  assertEquals(full.kept.versions.map((v) => "values" in v), [false, false, false, false, false]);
  assert(bytes(full.kept) < 4096 && valid(full.kept), JSON.stringify(valid.errors));

  // A page that is not there leaves a version short, and it says so. Kept again, it still names its pages:
  // what is missing is not written over with less.
  shelf.delete(big.pages[1].id);
  const short = T.unpacked(big.kept, (id: string) => shelf.get(id));
  assert(short.versions[0].missing === true && Object.keys(short.versions[0].values).length < 3000);
  assert(!("missing" in short.versions[1]));
  assertEquals(T.packed("profile-kit", short, names).kept, big.kept);

  // The way back from a big recall is kept the same way.
  const before = Object.fromEntries(
    Array.from({ length: 2500 }, (_, i) => [`console/input/${i}/own/group/setting`, "x".repeat(12)]),
  );
  const undo = { kind: "undo", profile: "profile-kit", at: "x", before };
  const way = T.packed("undo-profile-kit", undo, names);
  assert(way.pages.length >= 2 && !("before" in way.kept) && valid(way.kept), JSON.stringify(valid.errors));
  assertEquals(way.pages[0].doc.profile, "undo-profile-kit");
  const ways = new Map<string, unknown>(way.pages.map((p: { id: string; doc: unknown }) => [p.id, p.doc]));
  assertEquals(T.unpacked(way.kept, (id: string) => ways.get(id)).before, before);
  const little = { kind: "undo", profile: "profile-kit", at: "x", before: { "console/input/1/mute": true } };
  assertEquals(T.packed("undo-profile-kit", little, names), { kept: little, whole: little, pages: [] });
  // The team's document, and anything that is not one of these, is kept as it is.
  assertEquals(T.packed("team", { kind: "team", parts: [] }, names).kept, { kind: "team", parts: [] });
  assertEquals(T.unpacked({ kind: "team", parts: [] }, () => undefined), { kind: "team", parts: [] });
  // A version says where its values are one way or the other, never both and never neither.
  assert(!valid({ ...small, versions: [{ at: "x", inputs: [1], ears: [] }] }));
  assert(!valid({ ...small, versions: [{ at: "x", inputs: [1], ears: [], values: {}, pages: ["page-1"] }] }));
});

Deno.test("what the hub answers is sorted for a person: before anything is sent, and after", () => {
  const at = { inputs: [12], ears: [4] };
  const names = {
    "console/input/12/mute": "in/1/mute",
    "console/input/12/fader": "in/1/fader",
    "console/input/12/preamp/phantom": "in/1/preamp/phantom",
    "console/input/12/preamp/gain": "in/1/preamp/gain",
    "console/input/12/own/gate/on": "in/1/own/gate/on",
    "console/input/12/own/eq/2g": "in/1/own/eq/2g",
    "console/input/3/bus/4/level": "ear/1/from/3/level",
  };
  const first = T.preview(
    {
      held: { code: "listen_mode", message: "in Listen" },
      values: {
        "console/input/3/bus/4/level": { ok: true, would: -10, now: -20, changes: true },
        "console/input/12/mute": { ok: true, would: true, now: false, changes: true },
        "console/input/12/fader": { ok: true, would: -5, now: -5, changes: false },
        "console/input/12/preamp/phantom": {
          ok: true,
          would: true,
          now: false,
          changes: true,
          caution: "48 volts.",
        },
        "console/input/12/preamp/gain": { ok: true, would: 30, now: 30, changes: false, caution: "Loud." },
        "console/input/12/own/gate/on": {
          ok: false,
          error: { code: "unknown_key", message: "Not on this board." },
        },
        "console/input/12/own/eq/2g": { ok: true, would: "1.0" },
      },
    },
    names,
    at,
  );
  // In the order of the profile: its inputs, then its buses, and on each the shared groups first.
  assertEquals(first.changes.map((c: { name: string }) => c.name), [
    "in/1/mute",
    "in/1/preamp/phantom",
    "in/1/own/eq/2g",
    "ear/1/from/3/level",
  ]);
  assertEquals(first.changes[3].group, {
    id: "ear/1/ears/number",
    kind: "ears",
    title: "From the other inputs",
    own: false,
    where: "ear",
    at: 1,
  });
  assertEquals(first.same, 2);
  // Care is called out for what would change. A value that already matches is not being set.
  assertEquals(first.careful.map((c: { name: string; why: string }) => [c.name, c.why]), [[
    "in/1/preamp/phantom",
    "48 volts.",
  ]]);
  assertEquals(first.refused.map((r: { name: string; why: string }) => [r.name, r.why]), [[
    "in/1/own/gate/on",
    "Not on this board.",
  ]]);
  assertEquals(first.held.code, "listen_mode");

  const done = T.outcome(
    {
      values: {
        "console/input/12/mute": {
          ok: true,
          superseded: false,
          value: true,
          requested: true,
          adjusted: false,
          before: false,
        },
        "console/input/12/own/eq/2g": {
          ok: true,
          superseded: false,
          value: "2.5",
          requested: "2.54",
          adjusted: true,
          before: "0.0",
        },
        "console/input/12/fader": {
          ok: true,
          superseded: false,
          value: -5,
          requested: -5,
          adjusted: false,
          before: -5,
        },
        "console/input/12/own/gate/on": {
          ok: false,
          error: { code: "unknown_key", message: "Not on this board." },
        },
      },
    },
    names,
    at,
  );
  assertEquals([done.set, done.adjusted.length, done.refused.length], [3, 1, 1]);
  assertEquals(done.adjusted[0], {
    name: "in/1/own/eq/2g",
    label: "2g",
    group: T.groupOf("in/1/own/eq/2g"),
    asked: "2.54",
    holds: "2.5",
  });
  // The way back is what each value was, by its full name, for the ones that changed.
  assertEquals(done.before, { "console/input/12/mute": false, "console/input/12/own/eq/2g": "0.0" });
  // Putting it back is counted the same way, with no names to go by.
  assertEquals(
    T.outcome({ values: { "console/input/12/mute": { ok: true, value: false, before: true } } }).set,
    1,
  );
  assertEquals([T.shown(true), T.shown(false), T.shown(""), T.shown(undefined), T.shown(-3.5)], [
    "On",
    "Off",
    "–",
    "–",
    "-3.5",
  ]);
});

import "../plugins/team/tree.js";

Deno.test("the team is parts in a tree and people, and a profile is a save slot under a person tagged with a part", () => {
  let team = T.emptyTeam();
  const add = (made: { team: unknown; id: string }) => ((team = made.team), made.id);
  const guitars = add(T.withPart(team, "Guitars"));
  const electric = add(T.withPart(team, "Electric", guitars));
  const vocals = add(T.withPart(team, "  Vocals  "));
  const sam = add(T.withPerson(team, "Sam")), alex = add(T.withPerson(team, "Alex"));
  assertEquals(
    T.parts(team).map((
      p: { name: string; depth: number; path: string[] },
    ) => [p.name, p.depth, p.path.join("/")]),
    [
      ["Guitars", 0, "Guitars"],
      ["Electric", 1, "Guitars/Electric"],
      ["Vocals", 0, "Vocals"],
    ],
  );
  assert(valid(team), JSON.stringify(valid.errors));

  const profile = (name: string, person: string, part: string, from: number) => ({
    doc: {
      kind: "profile",
      name,
      person,
      part,
      device: "board",
      versions: [{ at: "2026-11-29T18:00:00Z", inputs: [from], ears: [], values: { "in/1/mute": true } }],
    },
  });
  const docs = new Map<string, unknown>([
    ["team", { doc: team }],
    ["profile-white", profile("White Schecter", sam, electric, 7)],
    ["profile-black", profile("Black G&L", sam, electric, 7)],
    ["profile-vox", profile("Lead vocal", sam, vocals, 14)],
    ["profile-old", {
      doc: {
        kind: "profile",
        name: "From before",
        person: "Sam",
        part: "Electric guitar",
        device: "board",
        versions: [{ at: "x", inputs: [2], ears: [], values: {} }],
      },
    }],
  ]);
  const profiles = T.profilesOf(docs);
  assertEquals(profiles.length, 4, "the team document is not a profile");
  assert(valid(profiles[0].doc), JSON.stringify(valid.errors));

  // Two ways to look at the same facts.
  type Node = { type: string; name: string; part?: string; usual?: boolean; on?: boolean; children?: Node[] };
  const flat = (nodes: Node[], depth = 0): string[] =>
    nodes.flatMap((
      n,
    ) => [
      `${"  ".repeat(depth)}${n.type} ${n.name}${n.usual ? " (usual)" : ""}`,
      ...flat(n.children || [], depth + 1),
    ]);
  assertEquals(flat(T.byPart(team, profiles)), [
    "part Guitars",
    "  part Electric",
    "    person Sam",
    "      profile Black G&L (usual)",
    "      profile White Schecter",
    "part Vocals",
    "  person Sam",
    "    profile Lead vocal (usual)",
  ]);
  assertEquals(flat(T.byPerson(team, profiles)), [
    "person Alex",
    "person Sam",
    "  profile Black G&L (usual)",
    "  profile Lead vocal (usual)",
    "  profile White Schecter",
  ]);
  // One made before there was a tree is not lost: it is shown as not placed until it is given a place.
  assertEquals(T.unplaced(team, profiles).map((p: { id: string }) => p.id), ["profile-old"]);

  // The usual one is the one marked, or the first by name.
  assertEquals(T.usual(team, profiles, sam, electric), "profile-black");
  team = T.withUsual(team, sam, electric, "profile-white");
  assertEquals(T.usual(team, profiles, sam, electric), "profile-white");
  assertEquals(T.usual(team, profiles, alex, electric), "");

  // Who is on. Under a part it is the usual profile for that part, headed for where it was read from.
  team = T.personOn(team, profiles, sam, electric, true);
  assertEquals(team.queue, [{ profile: "profile-white", inputs: [7], ears: [], sections: [] }]);
  // With no part it is the usual for every part they have, and what is already on stays.
  team = T.personOn(team, profiles, sam, null, true);
  assertEquals(team.queue, [{ profile: "profile-white", inputs: [7], ears: [], sections: [] }, {
    profile: "profile-vox",
    inputs: [14],
    ears: [],
    sections: [],
  }]);
  // Another of theirs for the same part takes the place of the first, and keeps where it was headed.
  team = T.headedFor(team, "profile-white", { inputs: [9], ears: [] });
  team = T.queued(team, profiles, "profile-black", true);
  assertEquals(team.queue, [{ profile: "profile-vox", inputs: [14], ears: [], sections: [] }, {
    profile: "profile-black",
    inputs: [9],
    ears: [],
    sections: [],
  }]);
  assertEquals(T.queued(team, profiles, "profile-black", true).queue.length, 2, "queuing twice is once");
  assertEquals(T.queued(team, profiles, "no-such", true).queue.length, 2);
  assert(valid(team), JSON.stringify(valid.errors));

  // The lineup, in the order of the board, with two headed for one input pointed out.
  const lineup = T.lineup(T.headedFor(team, "profile-vox", { inputs: [9], ears: [] }), profiles);
  assertEquals(
    lineup.rows.map((
      r: { name: string; person: string; part: string; inputs: number[] },
    ) => [r.name, r.person, r.part, r.inputs]),
    [
      ["Black G&L", "Sam", "Electric", [9]],
      ["Lead vocal", "Sam", "Vocals", [9]],
    ],
  );
  assertEquals(lineup.clashes, { inputs: [9], ears: [], sections: [] });
  assertEquals(T.lineup(team, profiles).clashes, { inputs: [], ears: [], sections: [] });
  // A profile that has been removed is not in the lineup, whatever the queue still says.
  assertEquals(T.lineup(team, profiles.filter((p: { id: string }) => p.id !== "profile-vox")).rows.length, 1);

  // A profile of two inputs and the bus they are heard in is headed for as many of each.
  const keys = {
    id: "profile-keys",
    doc: {
      kind: "profile",
      name: "Keys",
      person: alex,
      part: vocals,
      device: "board",
      versions: [{
        at: "x",
        inputs: [11, 12],
        ears: [5],
        values: { "in/2/mute": true, "ear/1/from/7/level": -9 },
      }],
    },
  };
  const more = [...profiles, keys];
  let wide = T.queued(team, more, "profile-keys", true);
  assertEquals(wide.queue[2], { profile: "profile-keys", inputs: [11, 12], ears: [5], sections: [] });
  wide = T.headedFor(wide, "profile-keys", { inputs: [13, 14], ears: [6] });
  assert(valid(wide), JSON.stringify(valid.errors));
  assertEquals(
    T.lineup(wide, more).rows.map((r: { name: string; inputs: number[]; ears: number[] }) => [
      r.name,
      r.inputs,
      r.ears,
    ]),
    [["Black G&L", [9], []], ["Keys", [13, 14], [6]], ["Lead vocal", [14], []]],
  );
  // Any input or bus that two things are headed for is pointed out, whichever of a profile's it is.
  assertEquals(T.lineup(wide, more).clashes, { inputs: [14], ears: [], sections: [] });
  // One with no inputs comes after those that have some. A queue that says less than the profile holds is
  // filled from where the profile was read.
  const mix = {
    id: "profile-mix",
    doc: {
      ...keys.doc,
      name: "Ears",
      part: electric,
      versions: [{ at: "x", inputs: [], ears: [6], values: {} }],
    },
  };
  const all = [...more, mix];
  const withMix = {
    ...wide,
    queue: [...wide.queue, { profile: "profile-mix", inputs: [], ears: [], sections: [] }],
  };
  assertEquals(T.lineup(withMix, all).rows.map((r: { name: string }) => r.name).pop(), "Ears");
  assertEquals(T.lineup(withMix, all).clashes, { inputs: [14], ears: [6], sections: [] });
  // Who is on each input, for a mix to be kept against: the person and part of the profile headed there, and
  // which of its inputs it is. One profile can be left out, because its own inputs are its own.
  assertEquals([...T.seats(wide, more)], [
    [9, { person: sam, part: electric, nth: 1 }],
    [13, { person: alex, part: vocals, nth: 1 }],
    [14, { person: alex, part: vocals, nth: 2 }],
  ]);
  assertEquals([...T.seats(wide, more, "profile-keys").keys()], [9, 14]);
  assert(T.known(wide).has(sam) && T.known(wide).has(electric) && !T.known(wide).has("profile-keys"));
  // An effect is headed for an effect. A queue that says some other sort of section is not believed.
  const verb = {
    id: "profile-verb",
    doc: {
      ...keys.doc,
      name: "Vocal reverb",
      versions: [{ at: "x", inputs: [], ears: [], sections: [{ sort: "fx", which: "3" }], values: {} }],
    },
  };
  const fx = [...more, verb];
  let wet = T.queued({ ...wide, queue: [] }, fx, "profile-verb", true);
  assertEquals(wet.queue, [{
    profile: "profile-verb",
    inputs: [],
    ears: [],
    sections: [{ sort: "fx", which: "3" }],
  }]);
  wet = T.headedFor(wet, "profile-verb", { inputs: [], ears: [], sections: [{ sort: "fx", which: "4" }] });
  assert(valid(wet), JSON.stringify(valid.errors));
  assertEquals(T.lineup(wet, fx).rows[0].sections, [{ sort: "fx", which: "4" }]);
  const wrong = { ...wet, queue: [{ ...wet.queue[0], sections: [{ sort: "dca", which: "1" }] }] };
  assertEquals(T.lineup(wrong, fx).rows[0].sections, [{ sort: "fx", which: "3" }]);
  // Two things headed for one effect are pointed out like two headed for one input.
  const twin = { ...verb, id: "profile-verb-2", doc: { ...verb.doc, name: "Other reverb", person: sam } };
  const both = T.queued(
    T.queued({ ...wide, queue: [] }, [...fx, twin], "profile-verb", true),
    [...fx, twin],
    "profile-verb-2",
    true,
  );
  assertEquals(T.lineup(both, [...fx, twin]).clashes, { inputs: [], ears: [], sections: ["fx 3"] });
  // A queue written when a profile held one input is read the same way.
  assertEquals(
    T.lineup({ ...team, queue: [{ profile: "profile-vox", input: 3 }] }, profiles).rows[0].inputs,
    [3],
  );

  // Off under one part leaves the other. Off with no part is all of theirs.
  assertEquals(T.personOn(team, profiles, sam, vocals, false).queue, [{
    profile: "profile-black",
    inputs: [9],
    ears: [],
    sections: [],
  }]);
  assertEquals(T.personOn(team, profiles, sam, null, false).queue, []);

  // Nothing is removed from under what depends on it, and a rename changes nothing else.
  assert(T.inUse(team, guitars, profiles).includes("parts inside"));
  assert(T.inUse(team, electric, profiles).includes("tagged"));
  assert(T.inUse(team, sam, profiles).includes("profiles"));
  assertEquals(T.inUse(team, alex, profiles), "");
  const fewer = T.without(team, alex);
  assertEquals(fewer.people.map((p: { name: string }) => p.name), ["Sam"]);
  const renamed = T.renamed(team, electric, "Electric guitar");
  assertEquals([T.partName(renamed, electric), T.usual(renamed, profiles, sam, electric)], [
    "Electric guitar",
    "profile-white",
  ]);
  assertEquals(T.partName(T.renamed(team, electric, "   "), electric), "Electric", "a name is not emptied");
});

Deno.test("a plan says who is down for what, and that becomes a lineup of their usual profiles", () => {
  let team = T.emptyTeam();
  const add = (made: { team: unknown; id: string }) => ((team = made.team), made.id);
  const guitars = add(T.withPart(team, "Guitars"));
  const electric = add(T.withPart(team, "Electric", guitars));
  const vocals = add(T.withPart(team, "Vocals"));
  const keys = add(T.withPart(team, "Keys"));
  const sam = add(T.withPerson(team, "Sam")), alex = add(T.withPerson(team, "Alex"));
  const profile = (id: string, name: string, person: string, part: string, from: number) => ({
    id,
    doc: {
      kind: "profile",
      name,
      person,
      part,
      device: "board",
      versions: [{ at: "x", inputs: [from], ears: [], sections: [], values: {} }],
    },
  });
  const profiles = [
    profile("profile-white", "White Schecter", sam, electric, 7),
    profile("profile-black", "Black G&L", sam, electric, 7),
    profile("profile-vox", "Lead vocal", sam, vocals, 14),
    profile("profile-keys", "Keys", alex, keys, 11),
  ];
  team = T.withUsual(team, sam, electric, "profile-white");

  // The plan's own words for people and for what they do. Its keeper knows each person by a number.
  const plan = [
    { name: "Sam Okafor", team: "Band", position: "Vocals", status: "confirmed", person: "101" },
    { name: "Sam Okafor", team: "Band", position: "Electric guitar", status: "confirmed", person: "101" },
    { name: "alex", team: "Band", position: "Keys", status: "unconfirmed", person: "103" },
    { name: "Ben Ruiz", team: "Band", position: "Drums", status: "confirmed", person: "102" },
    { name: "Alex", team: "Production", position: "Sound", status: "confirmed", person: "103" },
    { name: "Eli Stone", team: "Production", position: "Vocals", status: "declined", person: "105" },
  ];
  type Row = { name: string; position: string; profile?: string; why?: string };
  const found = (t: unknown) =>
    T.fromPlan(t, profiles, plan).rows.map((r: Row) => `${r.name}/${r.position}=${r.profile || r.why}`);

  // With nothing said, the same name is taken to mean the same thing: Alex is alex, and Keys is Keys.
  assertEquals(found(team), [
    "Sam Okafor/Vocals=nobody",
    "Sam Okafor/Electric guitar=nobody",
    "alex/Keys=profile-keys",
    "Ben Ruiz/Drums=nobody",
    "Alex/Sound=no-part",
    "Eli Stone/Vocals=declined",
  ]);
  assertEquals([T.partFor(team, " vocals "), T.partFor(team, "Electric guitar"), T.partFor(team, "")], [
    vocals,
    "",
    "",
  ]);

  // Sam is said to be who the plan knows as 101, and Electric to stand for the plan's "Electric guitar".
  team = T.withPlanPerson(team, sam, "101");
  team = T.withPositions(team, electric, [" Electric guitar ", "Lead guitar", "Electric guitar", ""]);
  assertEquals(T.positionsOf(team, electric), ["Electric guitar", "Lead guitar"]);
  assert(valid(team), JSON.stringify(valid.errors));
  const filled = T.fromPlan(team, profiles, plan);
  // Two positions are two profiles: the usual one for each part.
  assertEquals(found(team).slice(0, 3), [
    "Sam Okafor/Vocals=profile-vox",
    "Sam Okafor/Electric guitar=profile-white",
    "alex/Keys=profile-keys",
  ]);
  assertEquals(filled.rows[0], {
    name: "Sam Okafor",
    position: "Vocals",
    status: "confirmed",
    person: sam,
    part: vocals,
    profile: "profile-vox",
  });
  assertEquals(filled.team.queue.map((q: { profile: string; inputs: number[] }) => [q.profile, q.inputs]), [
    ["profile-vox", [14]],
    ["profile-white", [7]],
    ["profile-keys", [11]],
  ]);
  assertEquals([filled.on, filled.off], [["profile-vox", "profile-white", "profile-keys"], []]);
  assert(valid(filled.team), JSON.stringify(valid.errors));

  // What is already on stays as it was chosen: another guitar of Sam's that was swapped in, and where each
  // is headed. What the plan does not have comes off.
  let chosen = T.queued(team, profiles, "profile-black", true);
  chosen = T.headedFor(chosen, "profile-black", { inputs: [9], ears: [], sections: [] });
  const stray = profile("profile-stray", "Somebody's bass", alex, electric, 20);
  chosen = T.queued(chosen, [...profiles, stray], "profile-stray", true);
  const again = T.fromPlan(chosen, [...profiles, stray], plan);
  assertEquals(again.team.queue.map((q: { profile: string; inputs: number[] }) => [q.profile, q.inputs]), [
    ["profile-black", [9]],
    ["profile-vox", [14]],
    ["profile-keys", [11]],
  ]);
  assertEquals([again.on, again.off], [["profile-vox", "profile-keys"], ["profile-stray"]]);

  // A person linked to somebody else on the plan is not also whoever shares their name.
  const other = T.withPlanPerson(team, alex, "999");
  assertEquals(found(other)[2], "alex/Keys=nobody");
  // Someone with no profile for the part they are down for is said so. A plan with nobody on it empties the lineup.
  assertEquals(found(T.withPositions(team, keys, ["Drums"])).slice(2, 4), [
    "alex/Keys=profile-keys",
    "Ben Ruiz/Drums=nobody",
  ]);
  assertEquals(found(T.withPlanPerson(team, alex, "102"))[3], "Ben Ruiz/Drums=no-part");
  assertEquals(
    found(T.withPositions(T.withPlanPerson(team, alex, "102"), vocals, ["Drums"]))[3],
    "Ben Ruiz/Drums=no-profile",
  );
  assertEquals(T.fromPlan(chosen, profiles, []).team.queue, []);
  // Unsaying both goes back to names.
  assertEquals(T.positionsOf(T.withPositions(team, electric, []), electric), []);
  assert(!("plan" in T.withPlanPerson(team, sam, "").people[0]));
});
