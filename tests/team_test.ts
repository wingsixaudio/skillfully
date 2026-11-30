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
