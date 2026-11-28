// What save steps keep: seen on the Automations page, shared by rules and by copies of one rule, still there
// after a restart, and removed only when no approved rule names it.

import { DatabaseSync } from "node:sqlite";
import { assert, assertEquals } from "./assert.ts";
import type { Rule } from "../core/automations/format.ts";
import { Saved } from "../core/automations/saved.ts";
import { startHub } from "../core/hub.ts";
import { Kept } from "../core/kept.ts";
import { FADER, hubWith, ofType, SIM, SWITCH, type TestHub, until } from "./helpers.ts";

const who = { actor: "p_test", via: "test" };
const level = (n: number, bus = 1) => `console/input/${n}/bus/${bus}/level`;
const LEVELS = { key: "console/input/{input}/bus/1/level", range: { input: { from: 1, to: 4 } } };
const PLUGINS = [{ dir: SIM, mode: "act" as const }, { dir: SWITCH, mode: "act" as const }];

async function rule(hub: TestHub, id: string, r: Omit<Rule, "kind" | "name">) {
  const proposed = await hub.rules.propose(id, { kind: "automation", name: id, ...r }, who);
  assert(proposed.ok, JSON.stringify(proposed));
  const approved = await hub.rules.approve(id, proposed.hash, who, hub.automations.check);
  assert(approved.ok, JSON.stringify(approved));
  assert(hub.rules.setState(id, "on", who).ok);
}
const board = (hub: { hosts: TestHub["hosts"] }) => hub.hosts.get("sim-console")!;
const press = (hub: { hubDevice: TestHub["hubDevice"] }, id: string) =>
  hub.hubDevice.set(`automation/run/${id}`, true, who);

Deno.test("a save writes the values it lists and no others, and a value that is not known leaves the set", () => {
  const db = new DatabaseSync(":memory:");
  const kept = new Kept(db);
  const saved = new Saved(kept);
  const at = (key: string) => ({ device: "desk", key });
  const when = new Date("2026-03-01T10:00:00Z");

  assertEquals(saved.put("scene", [{ at: at("a"), value: 1 }, { at: at("b"), value: 2 }], "first", when), 2);
  // Another rule saves a different value under the same name. What the first saved is still there.
  const later = new Date("2026-03-01T11:00:00Z");
  assertEquals(saved.put("scene", [{ at: at("c"), value: true }], "second", later), 1);
  assertEquals(saved.get("scene"), {
    name: "scene",
    at: later.toISOString(),
    by: "second",
    values: [
      { device: "desk", key: "a", value: 1 },
      { device: "desk", key: "b", value: 2 },
      { device: "desk", key: "c", value: true },
    ],
  });
  // Saved again with one of them not known: that one leaves the set, so a restore will not put back a guess.
  assertEquals(
    saved.put("scene", [{ at: at("a"), value: 5 }, { at: at("b"), value: undefined }], "first", later),
    1,
  );
  assertEquals(saved.of("scene", [at("a"), at("b"), at("c"), at("d")]), [
    { at: at("a"), value: 5 },
    { at: at("c"), value: true },
  ]);
  // With nothing known, nothing changes.
  assertEquals(saved.put("scene", [{ at: at("a"), value: undefined }], "first", later), 0);
  assertEquals(saved.of("scene", [at("a")]), [{ at: at("a"), value: 5 }]);

  // A set kept by an earlier hub is a bare list. It is read, with no time and no rule.
  kept.set("automations.saved.old", JSON.stringify([{ device: "desk", key: "a", value: -3 }]));
  assertEquals(saved.get("old"), { name: "old", values: [{ device: "desk", key: "a", value: -3 }] });
  // One that cannot be read is listed, empty, so that it can be removed.
  kept.set("automations.saved.broken", "{not json");
  assertEquals(saved.all().map((s) => [s.name, s.values.length]), [["broken", 0], ["old", 1], ["scene", 2]]);
  assert(saved.has("broken"));
  assert(saved.remove("broken"));
  assert(!saved.remove("broken"));
  // Names that only begin alike are other things the hub keeps, and are left alone.
  kept.set("automations.savedness", "x");
  assertEquals(saved.all().map((s) => s.name), ["old", "scene"]);
  db.close();
});

Deno.test("saved values are listed with when and by which rule, and are removed only when no approved rule names them", async () => {
  const hub = await hubWith(PLUGINS, ":memory:", { automations: { secondMs: 20 } });
  await rule(hub, "duck", { do: [{ save: [LEVELS], as: "before-talk" }, { ...LEVELS, value: -40 }] });
  await rule(hub, "unduck", { do: [{ restore: [LEVELS], saved_as: "before-talk" }] });
  // Nothing is saved until a rule saves.
  assertEquals(hub.automations.savedSets(), []);

  for (const [n, v] of [[1, -3], [2, -6], [3, -9], [4, -12]]) {
    assert((await board(hub).set(level(n), v, who)).ok);
  }
  const before = Date.now();
  assert((await press(hub, "duck")).ok);
  await until("they are pulled down", () => board(hub).state.get(level(4)) === -40);

  // The page is told what the hub is told.
  // deno-lint-ignore no-explicit-any
  const page: any = await (await hub.get("/admin/api/all")).json();
  const [set] = page.automations.saved;
  assertEquals(set.name, "before-talk");
  assertEquals(set.by, "duck");
  assertEquals(set.count, 4);
  assertEquals(set.usedBy, ["duck", "unduck"]);
  assert(Date.parse(set.at) >= before - 1000 && Date.parse(set.at) <= Date.now() + 1000, set.at);
  assertEquals(set.values.length, 4);
  assert(set.values[0].endsWith(": -3"), set.values[0]);

  // A set a rule still names stays, whoever asks.
  // deno-lint-ignore no-explicit-any
  const kept: any = await hub.post("/admin/api/automation/forget", { name: "before-talk" });
  assertEquals([kept.status, kept.body.message], [400, "Used by duck, unduck."]);
  const sam = await hub.member("Sam");
  assertEquals((await hub.post("/admin/api/automation/forget", { name: "before-talk" }, sam)).status, 403);

  // With one rule gone it is still named by the other. With both gone it can be removed, and that is logged.
  assert((await hub.rules.remove("duck", who)).ok);
  await until("the hub knows the rule is gone", () => hub.automations.views().length === 1);
  // The rule that saved it is gone, so it is named by its id.
  assertEquals(hub.automations.savedSets()[0].by, "duck");
  assertEquals(hub.automations.forget("before-talk", who), "Used by unduck.");
  assert((await hub.rules.remove("unduck", who)).ok);
  await until("the hub knows both are gone", () => hub.automations.views().length === 0);
  assertEquals(hub.automations.savedSets()[0].usedBy, []);
  // deno-lint-ignore no-explicit-any
  const gone: any = await hub.post("/admin/api/automation/forget", { name: "before-talk" });
  assertEquals(gone.status, 200);
  assertEquals(hub.automations.savedSets(), []);
  assertEquals(ofType(hub, "skillfully.automation.saved_removed").map((e) => e.data), [{
    name: "before-talk",
    values: 4,
  }]);
  assertEquals(hub.automations.forget("before-talk", who), "Saved values not found.");
  await hub.stop();
});

Deno.test("copies of one rule save under one name without undoing each other", async () => {
  const hub = await hubWith(PLUGINS, ":memory:", { automations: { secondMs: 20 } });
  const SENDS = { key: "console/input/{input}/bus/{bus}/level", range: { input: [1, 2] } };
  assert(hub.hubDevice.define({ name: "count", kind: "number" }, who).ok);
  // Each bus has a copy. Every copy saves its own two levels as "sends", and puts its own two back.
  await rule(hub, "keep", {
    for_each: { bus: [1, 2, 3] },
    when: [{ key: "tag/number/count", becomes: 1 }],
    do: [{ save: [SENDS], as: "sends" }],
  });
  await rule(hub, "back", {
    for_each: { bus: [1, 2, 3] },
    when: [{ key: "tag/number/count", becomes: 2 }],
    do: [{ restore: [SENDS], saved_as: "sends" }],
  });
  const all = [1, 2, 3].flatMap((bus) => [1, 2].map((n) => level(n, bus)));
  const levels = () => all.map((key) => board(hub).state.get(key));
  for (const [i, key] of all.entries()) assert((await board(hub).set(key, -10 - i, who)).ok);

  assert((await hub.hubDevice.set("tag/number/count", 1, who)).ok);
  // Six values under one name: no copy's save took another's away.
  await until("all three copies have saved", () => hub.automations.savedSets()[0]?.count === 6);
  assertEquals(hub.automations.savedSets()[0].usedBy, ["back", "keep"]);
  for (const key of all) assert((await board(hub).set(key, 0, who)).ok);
  assert((await hub.hubDevice.set("tag/number/count", 2, who)).ok);
  await until("every bus has its own back", () => JSON.stringify(levels()) === "[-10,-11,-12,-13,-14,-15]");
  assertEquals(ofType(hub, "skillfully.automation.failed"), []);
  await hub.stop();
});

Deno.test("what was saved is still there after the hub restarts", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-saved-" });
  const first = await hubWith(PLUGINS, `${dir}/hub.db`, { automations: { secondMs: 20 } });
  await rule(first, "duck", { do: [{ save: [LEVELS], as: "before-talk" }] });
  await rule(first, "unduck", { do: [{ restore: [LEVELS], saved_as: "before-talk" }] });
  for (const [n, v] of [[1, -3], [2, -6], [3, -9], [4, -12]]) {
    assert((await board(first).set(level(n), v, who)).ok);
  }
  assert((await press(first, "duck")).ok);
  await until("it is saved", () => first.automations.savedSets().length === 1);
  await first.stop();

  // The board starts again where a board starts. The hub still holds what was saved.
  const hub = await startHub({
    dbPath: `${dir}/hub.db`,
    plugins: [...PLUGINS, { dir: FADER }],
    automations: { secondMs: 20 },
  });
  await board(hub).whenReady();
  const levels = () => [1, 2, 3, 4].map((n) => board(hub).state.get(level(n)));
  assert(JSON.stringify(levels()) !== "[-3,-6,-9,-12]", JSON.stringify(levels()));
  assertEquals(hub.automations.savedSets().map((s) => [s.name, s.by, s.count]), [["before-talk", "duck", 4]]);
  await until("the rule is running again", () => hub.automations.views().some((v) => v.id === "unduck"));
  assert((await press(hub, "unduck")).ok);
  await until("each is back where it was", () => JSON.stringify(levels()) === "[-3,-6,-9,-12]");
  await hub.stop();
  await Deno.remove(dir, { recursive: true });
});
