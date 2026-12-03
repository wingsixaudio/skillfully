// for_each: one rule, one approval, a copy for each number, every copy on its own.

import { assert, assertEquals } from "./assert.ts";
import { checkRule, type Rule } from "../core/automations/format.ts";
import { copiesOf, writeOut } from "../core/automations/ranges.ts";
import { hubWith, ofType, SIM, sleep, SWITCH, type TestHub, until } from "./helpers.ts";

const who = { actor: "p_test", via: "test" };
const pan = (n: number, bus: number) => `console/input/${n}/bus/${bus}/pan`;
const level = (n: number, bus: number) => `console/input/${n}/bus/${bus}/level`;

async function hubWithBoard(): Promise<TestHub> {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: SWITCH, mode: "act" }], ":memory:", {
    automations: { secondMs: 20 },
  });
  assert(hub.hubDevice.define({ name: "count", kind: "number" }, who).ok);
  await hub.hosts.get("sim-switch")!.whenReady();
  return hub;
}
async function rule(hub: TestHub, id: string, r: Omit<Rule, "kind" | "name">, state = "on") {
  const proposed = await hub.rules.propose(id, { kind: "automation", name: id, ...r }, who);
  assert(proposed.ok, JSON.stringify(proposed));
  const approved = await hub.rules.approve(id, proposed.hash, who, hub.automations.check);
  assert(approved.ok, JSON.stringify(approved));
  assert(hub.rules.setState(id, state as "on", who).ok);
}
const board = (hub: TestHub) => hub.hosts.get("sim-console")!;
const view = (hub: TestHub, id: string) => hub.automations.views().find((v) => v.id === id)!;

Deno.test("for_each makes a rule into copies, each with its own numbers in every key", () => {
  const r = (more: Record<string, unknown>) => ({ kind: "automation", name: "x", ...more });
  const bad = (more: Record<string, unknown>, why: string) => {
    const c = checkRule(r(more));
    assert(!c.ok && c.problems.some((p) => p.includes(why)), JSON.stringify(c));
  };
  const linked = checkRule(r({
    for_each: { bus: [2, 5] },
    link: [{ key: "console/input/{input}/bus/{bus}/pan", range: { input: [1, 2] } }],
    if: { key: "console/input/1/bus/{bus}/level", ">": -50 },
  }));
  assert(linked.ok, JSON.stringify(linked));
  assertEquals(copiesOf(linked.rule), [{ label: "bus 2", filling: { bus: 2 } }, {
    label: "bus 5",
    filling: { bus: 5 },
  }]);
  // A copy has its number wherever the part was, in a condition as much as anywhere, and no for_each.
  assertEquals(writeOut(linked.rule, { bus: 5 }).rule, {
    kind: "automation",
    name: "x",
    link: [{ key: pan(1, 5) }, { key: pan(2, 5) }],
    if: { key: level(1, 5), ">": -50 },
  });
  assertEquals(copiesOf(r({ do: [] }) as Rule), [{ label: "", filling: {} }]);

  bad(
    { for_each: { bus: [1, 2] }, do: [{ key: "a/b", value: 1 }] },
    "no key uses {bus}, so every copy would be the same",
  );
  bad(
    { for_each: { bus: { from: 1, to: 65 } }, do: [{ key: "a/{bus}", value: 1 }] },
    "makes 65 copies; the most is 64",
  );
  bad({ for_each: { Bus: [1] }, do: [{ key: "a/{Bus}", value: 1 }] }, "must be a short name in lowercase");
  bad(
    { for_each: { bus: [1, 2] }, link: [{ key: "a/{bus}/{n}", range: { bus: [1], n: [1, 2] } }] },
    "{bus} is already filled in by for_each",
  );
  bad({ for_each: {}, do: [{ key: "a/b", value: 1 }] }, "for_each: must be");
  // A part nothing declares is still refused where a range is not allowed.
  bad(
    { for_each: { bus: [1, 2] }, if: { key: "a/{bus}/{n}", is: 1 }, do: [{ key: "a/{bus}", value: 1 }] },
    "{n} cannot be used",
  );
});

Deno.test("one rule links eight pans on each of three buses: each bus on its own, under one approval", async () => {
  const hub = await hubWithBoard();
  // A copy that names something the board does not have is what is wrong with the rule.
  const far = {
    kind: "automation" as const,
    name: "far",
    for_each: { bus: { from: 15, to: 18 } },
    link: [{ key: "console/input/{input}/bus/{bus}/pan", range: { input: [1, 2] } }],
  };
  const wrong = hub.automations.check("far", far);
  assert(
    wrong.some((p) => p.includes("console/input/1/bus/17/pan")) && !wrong.some((p) => p.includes("bus/16/")),
    JSON.stringify(wrong),
  );

  await rule(hub, "bus-pans", {
    for_each: { bus: { from: 1, to: 3 } },
    link: [{ key: "console/input/{input}/bus/{bus}/pan", range: { input: { from: 1, to: 8 } } }],
  });
  const v = view(hub, "bus-pans");
  assertEquals(
    v.sentence,
    "For each bus 1 to 3: Send pan (input 1 to 8, each bus) on Simulated board are linked (8 values): changing any one sets the others to match.",
  );
  // In parts, what it is copied for is a line of its own, and the rest is said once, as the sentence does.
  assertEquals(v.parts.each, "For each bus 1 to 3");
  assertEquals(v.sentence, `${v.parts.each}: ${v.parts.whole}`);
  // One rule on the page, with everything every copy can set in its reach.
  assertEquals(hub.automations.views().length, 1);
  assertEquals(v.touches.writes.length, 24);
  assertEquals(v.writes, ["Send pan (input 1 to 8, each bus) on Simulated board"]);

  const bus = (b: number) => Array.from({ length: 8 }, (_, i) => board(hub).state.get(pan(i + 1, b)));
  assert((await board(hub).set(pan(3, 2), -35, who)).ok);
  await until("bus 2 follows", () => bus(2).every((x) => x === -35));
  await sleep(150);
  assertEquals(
    [bus(1).every((x) => x === 0), bus(3).every((x) => x === 0)],
    [true, true],
    "the other buses do not move",
  );
  assert((await board(hub).set(pan(8, 3), 20, who)).ok);
  await until("bus 3 follows", () => bus(3).every((x) => x === 20));
  assertEquals(bus(2).every((x) => x === -35), true);

  // Changed to cover fewer, the copy that is no longer there stops, and the rest carry on.
  const fewer = {
    kind: "automation" as const,
    name: "bus-pans",
    for_each: { bus: [1, 2] },
    link: [{ key: "console/input/{input}/bus/{bus}/pan", range: { input: { from: 1, to: 8 } } }],
  };
  const p = await hub.rules.propose("bus-pans", fewer, who);
  assert(p.ok && (await hub.rules.approve("bus-pans", p.hash, who, hub.automations.check)).ok);
  assert(hub.rules.setState("bus-pans", "on", who).ok);
  assert((await board(hub).set(pan(1, 3), 5, who)).ok);
  await sleep(150);
  assertEquals(board(hub).state.get(pan(2, 3)), 20, "bus 3 is no longer linked");
  assert((await board(hub).set(pan(1, 1), 9, who)).ok);
  await until("bus 1 is", () => bus(1).every((x) => x === 9));
  await hub.stop();
});

Deno.test("each copy fires, runs, waits and is counted on its own, and the log says which", async () => {
  const hub = await hubWithBoard();
  await rule(hub, "hot", {
    for_each: { input: [1, 2, 3] },
    when: [{ key: "console/input/{input}/bus/1/level", rises_past: 0 }],
    do: [{ wait: 5 }, { key: "console/input/{input}/bus/1/pan", value: 50 }, {
      key: "tag/number/count",
      add: 1,
    }],
  });
  assertEquals(
    view(hub, "hot").sentence,
    "For each input 1, 2, 3: When Send level (each input, bus 1) on Simulated board rises past 0: wait 5 seconds, then set Send pan (each input, bus 1) on Simulated board to 50, then add 1 to count.",
  );
  // Two of them set off a moment apart: both run, at the same time, and the third does nothing.
  assert((await board(hub).set(level(1, 1), 5, who)).ok);
  assert((await board(hub).set(level(3, 1), 5, who)).ok);
  await until("both are running", () => ofType(hub, "skillfully.automation.fired").length === 2);
  assertEquals(view(hub, "hot").active, true);
  await until("both finish", () => hub.hubDevice.state.get("tag/number/count") === 2);
  assertEquals([1, 2, 3].map((n) => board(hub).state.get(pan(n, 1))), [50, 0, 50]);
  const fired = ofType(hub, "skillfully.automation.fired");
  assertEquals(fired.map((e) => e.data.copy).sort(), ["input 1", "input 3"]);
  assert(String(fired[0].data.why).includes("Send level (input 1, bus 1)"), String(fired[0].data.why));

  // Run by hand, every copy runs.
  assert((await hub.hubDevice.set("automation/run/hot", true, who)).ok);
  await until("all three ran", () => hub.hubDevice.state.get("tag/number/count") === 5, 8000);
  // Switched off, every copy stops where it is.
  assert((await hub.hubDevice.set("automation/run/hot", true, who)).ok);
  await sleep(30);
  assert(hub.rules.setState("hot", "off", who).ok);
  await sleep(300);
  assertEquals(hub.hubDevice.state.get("tag/number/count"), 5);
  assertEquals(ofType(hub, "skillfully.automation.cancelled").length, 3);
  await hub.stop();
});
