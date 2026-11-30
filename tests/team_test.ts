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

Deno.test("an input's settings are grouped by their names alone, the shared ones first", () => {
  const groups = T.settingsOf(board, "console", 9);
  assertEquals(groups.map((g: { id: string; title: string; own: boolean }) => [g.id, g.title, g.own]), [
    ["strip", "Mute and fader", false],
    ["bus", "Sends", false],
    ["preamp", "Preamp", false],
    ["own/eq", "eq", true],
    ["own/send", "send", true],
    ["own/strip", "strip", true],
  ]);
  // The name is not a setting: a board does not let it be set. Numbers sort as numbers.
  const names = (id: string) =>
    groups.find((g: { id: string }) => g.id === id).settings.map((
      s: { name: string; label: string },
    ) => [s.name, s.label]);
  assertEquals(names("strip"), [["fader", "fader"], ["mute", "mute"]]);
  assertEquals(names("bus"), [["bus/2/level", "2 level"], ["bus/2/on", "2 on"], [
    "bus/10/level",
    "10 level",
  ]]);
  assertEquals(names("own/eq"), [["own/eq/2g", "2g"], ["own/eq/10g", "10g"], ["own/eq/mdl", "mdl"]]);
  assertEquals(names("own/send"), [["own/send/3.mode", "3.mode"]]);
  // Input 90 is not input 9, and an object holding the same values is read the same way.
  assertEquals(T.settingsOf(Object.fromEntries(board), "console", 9).length, 6);
  assertEquals(T.settingsOf(board, "console", 2), []);
});

Deno.test("a profile keeps the checked groups without the input in their names, and goes back on any input", () => {
  const kept = T.capture(board, "console", 9, ["own/eq", "strip", "preamp"]);
  assertEquals(kept, {
    fader: -5,
    mute: false,
    "preamp/gain": 30,
    "preamp/phantom": true,
    "own/eq/2g": "-3.5",
    "own/eq/10g": "1.0",
    "own/eq/mdl": "STD",
  });
  assertEquals(T.capture(board, "console", 9, []), {});

  const version = {
    at: "2026-11-29T18:00:00Z",
    from: 9,
    values: kept,
    left_out: ["preamp/gain", "own/eq/mdl"],
  };
  assertEquals(T.changesFor(version, "console", 12), {
    "console/input/12/fader": -5,
    "console/input/12/mute": false,
    "console/input/12/preamp/phantom": true,
    "console/input/12/own/eq/2g": "-3.5",
    "console/input/12/own/eq/10g": "1.0",
  });
  assertEquals(Object.keys(T.changesFor({ ...version, left_out: Object.keys(kept) }, "console", 12)), []);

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
      undo: { input: 12, at: "2026-11-29T18:05:00Z", before: { mute: true, "own/eq/2g": "0.0" } },
    }),
  );
  assert(
    !valid({ ...doc, versions: [] }) && !valid({ ...doc, kind: "canvas" }) && !valid({ ...doc, extra: 1 }),
  );
  assert(!valid({ ...doc, versions: [{ ...version, values: { "own/eq/2g": { nested: true } } }] }));
  assert(!valid({ ...doc, versions: [{ ...version, values: { "has space": 1 } }] }));
});

Deno.test("reading again shows what differs, and a profile keeps five versions that fit in a document", () => {
  const was = { mute: false, fader: -5, "own/eq/2g": "-3.5", "own/dynxo/depth": "10.0" };
  const now = { mute: false, fader: -3, "own/eq/2g": "-3.5", "own/eq/3g": "2.0" };
  assertEquals(
    T.differences(was, now).map((d: { name: string; was: unknown; now: unknown }) => [d.name, d.was, d.now]),
    [["fader", -5, -3], ["own/dynxo/depth", "10.0", undefined], ["own/eq/3g", undefined, "2.0"]],
  );
  assertEquals(T.differences(was, { ...was }), []);

  let profile: { versions: { at: string }[] } = { versions: [] };
  for (let i = 1; i <= 7; i++) profile = T.withVersion(profile, { at: `v${i}`, from: 1, values: {} });
  assertEquals(profile.versions.map((v) => v.at), ["v7", "v6", "v5", "v4", "v3"]);
  // A whole channel is a few kilobytes. Ones too big to keep five of are kept as many as fit, newest first.
  const big = Object.fromEntries(
    Array.from({ length: 900 }, (_, i) => [`own/group/setting-${i}`, "x".repeat(20)]),
  );
  let heavy: { versions: { at: string }[] } = { versions: [] };
  for (let i = 1; i <= 4; i++) heavy = T.withVersion(heavy, { at: `v${i}`, from: 1, values: big });
  assert(heavy.versions.length < 4 && heavy.versions[0].at === "v4");
  assert(new TextEncoder().encode(JSON.stringify(heavy)).length < 64 * 1024);

  assertEquals(T.slug("Sam's Telecaster!"), "profile-sam-s-telecaster");
  assertEquals(T.slug("Kit", ["profile-kit", "profile-kit-2"]), "profile-kit-3");
  assertEquals(T.slug("???"), "profile-unnamed");
  assert(/^[a-z0-9-]{1,64}$/.test(T.slug("x".repeat(200))));
});

Deno.test("what the hub answers is sorted for a person: before anything is sent, and after", () => {
  const first = T.preview(
    {
      held: { code: "listen_mode", message: "in Listen" },
      values: {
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
    "console",
    12,
  );
  assertEquals(first.changes.map((c: { name: string }) => c.name), ["mute", "preamp/phantom", "own/eq/2g"]);
  assertEquals(first.same, 2);
  // Care is called out for what would change. A value that already matches is not being set.
  assertEquals(first.careful.map((c: { name: string; why: string }) => [c.name, c.why]), [[
    "preamp/phantom",
    "48 volts.",
  ]]);
  assertEquals(first.refused.map((r: { name: string; why: string }) => [r.name, r.why]), [[
    "own/gate/on",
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
    "console",
    12,
  );
  assertEquals([done.set, done.adjusted.length, done.refused.length], [3, 1, 1]);
  assertEquals(done.adjusted[0], {
    name: "own/eq/2g",
    label: "2g",
    group: T.groupOf("own/eq/2g"),
    asked: "2.54",
    holds: "2.5",
  });
  // The way back is what each value was, for the ones that changed.
  assertEquals(done.before, { "console/input/12/mute": false, "console/input/12/own/eq/2g": "0.0" });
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
      versions: [{ at: "2026-11-29T18:00:00Z", from, values: { mute: true } }],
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
        versions: [{ at: "x", from: 2, values: {} }],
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
  assertEquals(team.queue, [{ profile: "profile-white", input: 7 }]);
  // With no part it is the usual for every part they have, and what is already on stays.
  team = T.personOn(team, profiles, sam, null, true);
  assertEquals(team.queue, [{ profile: "profile-white", input: 7 }, { profile: "profile-vox", input: 14 }]);
  // Another of theirs for the same part takes the place of the first, and keeps where it was headed.
  team = T.headedFor(team, "profile-white", 9);
  team = T.queued(team, profiles, "profile-black", true);
  assertEquals(team.queue, [{ profile: "profile-vox", input: 14 }, { profile: "profile-black", input: 9 }]);
  assertEquals(T.queued(team, profiles, "profile-black", true).queue.length, 2, "queuing twice is once");
  assertEquals(T.queued(team, profiles, "no-such", true).queue.length, 2);
  assert(valid(team), JSON.stringify(valid.errors));

  // The lineup, in the order of the board, with two headed for one input pointed out.
  const lineup = T.lineup(T.headedFor(team, "profile-vox", 9), profiles);
  assertEquals(
    lineup.rows.map((
      r: { name: string; person: string; part: string; input: number },
    ) => [r.name, r.person, r.part, r.input]),
    [
      ["Black G&L", "Sam", "Electric", 9],
      ["Lead vocal", "Sam", "Vocals", 9],
    ],
  );
  assertEquals(lineup.clashes, [9]);
  assertEquals(T.lineup(team, profiles).clashes, []);
  // A profile that has been removed is not in the lineup, whatever the queue still says.
  assertEquals(T.lineup(team, profiles.filter((p: { id: string }) => p.id !== "profile-vox")).rows.length, 1);

  // Off under one part leaves the other. Off with no part is all of theirs.
  assertEquals(T.personOn(team, profiles, sam, vocals, false).queue, [{
    profile: "profile-black",
    input: 9,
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
