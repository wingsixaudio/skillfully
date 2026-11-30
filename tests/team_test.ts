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
    ["in", 1, 9, "Mute and fader|Sends|Sends into the ears|Preamp|eq|send|strip"],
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
      ["preamp", "Preamp", 2],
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
      values: { "in/1/mute": true, "in/1/own/eq/2g": "1.0" },
      left_out: ["in/1/mute"],
    },
    { at: "v1", inputs: [4], ears: [], label: "First", values: { "in/1/fader": -5 } },
  ]);
  assert(valid(now), JSON.stringify(valid.errors));
  assertEquals(T.changesFor(now.versions[0], "console", T.places(now.versions[0])).values, {
    "console/input/3/own/eq/2g": "1.0",
  });
  // One already written this way is left as it is, and what is not a profile is not touched.
  assertEquals(T.current(now), now);
  assertEquals(T.current({ kind: "team", parts: [] }), { kind: "team", parts: [] });
});

Deno.test("reading again shows what differs, and a profile keeps five versions that fit in a document", () => {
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
  // A whole channel is a few kilobytes. Ones too big to keep five of are kept as many as fit, newest first.
  const big = Object.fromEntries(
    Array.from({ length: 900 }, (_, i) => [`in/1/own/group/setting-${i}`, "x".repeat(20)]),
  );
  let heavy: { versions: { at: string }[] } = { versions: [] };
  for (let i = 1; i <= 4; i++) {
    heavy = T.withVersion(heavy, { at: `v${i}`, inputs: [1], ears: [], values: big });
  }
  assert(heavy.versions.length < 4 && heavy.versions[0].at === "v4");
  assert(new TextEncoder().encode(JSON.stringify(heavy)).length < 64 * 1024);
  // One version that is too big by itself is not something a profile can keep, and the page is told so.
  assert(T.fits(heavy));
  const huge = Object.fromEntries(
    Array.from({ length: 2500 }, (_, i) => [`in/1/own/group/setting-${i}`, "x".repeat(20)]),
  );
  assert(!T.fits(T.withVersion({ versions: [] }, { at: "v", inputs: [1], ears: [], values: huge })));

  assertEquals(T.slug("Sam's Telecaster!"), "profile-sam-s-telecaster");
  assertEquals(T.slug("Kit", ["profile-kit", "profile-kit-2"]), "profile-kit-3");
  assertEquals(T.slug("???"), "profile-unnamed");
  assert(/^[a-z0-9-]{1,59}$/.test(T.slug("x".repeat(200))), "and there is room for undo- before it");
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
    id: "ear/1/ears",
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
  assertEquals(team.queue, [{ profile: "profile-white", inputs: [7], ears: [] }]);
  // With no part it is the usual for every part they have, and what is already on stays.
  team = T.personOn(team, profiles, sam, null, true);
  assertEquals(team.queue, [{ profile: "profile-white", inputs: [7], ears: [] }, {
    profile: "profile-vox",
    inputs: [14],
    ears: [],
  }]);
  // Another of theirs for the same part takes the place of the first, and keeps where it was headed.
  team = T.headedFor(team, "profile-white", { inputs: [9], ears: [] });
  team = T.queued(team, profiles, "profile-black", true);
  assertEquals(team.queue, [{ profile: "profile-vox", inputs: [14], ears: [] }, {
    profile: "profile-black",
    inputs: [9],
    ears: [],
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
  assertEquals(lineup.clashes, { inputs: [9], ears: [] });
  assertEquals(T.lineup(team, profiles).clashes, { inputs: [], ears: [] });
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
  assertEquals(wide.queue[2], { profile: "profile-keys", inputs: [11, 12], ears: [5] });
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
  assertEquals(T.lineup(wide, more).clashes, { inputs: [14], ears: [] });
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
  const withMix = { ...wide, queue: [...wide.queue, { profile: "profile-mix", inputs: [], ears: [] }] };
  assertEquals(T.lineup(withMix, all).rows.map((r: { name: string }) => r.name).pop(), "Ears");
  assertEquals(T.lineup(withMix, all).clashes, { inputs: [14], ears: [6] });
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
