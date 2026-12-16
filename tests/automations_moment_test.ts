// A trigger on a moment before or after a date and time that a value holds: "6 minutes before the next
// time on the plan". It follows the value, fires once for each time, runs late only while the time itself
// is still ahead and only after a wait in which it can be called off, and remembers across a restart.

import { assert, assertEquals } from "./assert.ts";
import { checkRule, type Rule } from "../core/automations/format.ts";
import { startHub } from "../core/hub.ts";
import { FADER, hubWith, ofType, SIM, sleep, type TestHub, until } from "./helpers.ts";

const who = { actor: "p_test", via: "test" };
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();

async function hubWithTags(db = ":memory:"): Promise<TestHub> {
  const hub = await hubWith([{ dir: SIM, mode: "act" }], db, { automations: { secondMs: 20 } });
  assert(hub.hubDevice.define({ name: "starts", kind: "text", title: "Next start" }, who).ok);
  assert(hub.hubDevice.define({ name: "count", kind: "number" }, who).ok);
  return hub;
}
async function rule(hub: TestHub, id: string, r: Omit<Rule, "kind" | "name">) {
  const proposed = await hub.rules.propose(id, { kind: "automation", name: id, ...r }, who);
  assert(proposed.ok, JSON.stringify(proposed));
  const approved = await hub.rules.approve(id, proposed.hash, who, hub.automations.check);
  assert(approved.ok, JSON.stringify(approved));
  assert(hub.rules.setState(id, "on", who).ok);
}
const starts = (hub: { hubDevice: TestHub["hubDevice"] }, at: string) =>
  hub.hubDevice.set("tag/text/starts", at, who);
const count = (hub: { hubDevice: TestHub["hubDevice"] }) => hub.hubDevice.state.get("tag/number/count");
const view = (hub: TestHub, id: string) => hub.automations.views().find((v) => v.id === id)!;
const COUNT = [{ key: "tag/number/count", add: 1 }];

Deno.test("a trigger before or after a time is written with one of the two, in seconds, on a text value", async () => {
  const check = (t: unknown) => checkRule({ kind: "automation", name: "x", when: [t], do: COUNT });
  const bad = (t: unknown, why: string) => {
    const c = check(t);
    assert(!c.ok && c.problems.some((p) => p.includes(why)), JSON.stringify(c));
  };
  assert(check({ key: "tag/text/starts", before: 360 }).ok);
  assert(check({ key: "tag/text/starts", after: 0 }).ok);
  // Days ahead is allowed. A number nobody means is not.
  assert(check({ key: "tag/text/starts", before: 3 * 24 * 3600 }).ok);
  bad({ key: "tag/text/starts", before: 31 * 24 * 3600 }, "must be a number of seconds from 0 to 2592000");
  bad({ key: "tag/text/starts", before: -1 }, "must be a number of seconds");
  bad({ key: "tag/text/starts", before: 5, after: 5 }, "use exactly one of");
  bad({ key: "tag/text/starts", before: 5, within: 1 }, "goes with rises_past or falls_past");

  const hub = await hubWithTags();
  // Only the value itself shows whether it is a time. What is known at approval is whether it is text.
  const problems = hub.automations.check("x", {
    kind: "automation",
    name: "x",
    when: [{ key: "tag/number/count", before: 5 }],
    do: COUNT,
  });
  assert(
    problems.some((p) => p.includes("is not text, so it cannot hold a date and time")),
    String(problems),
  );
  await rule(hub, "soon", { when: [{ key: "tag/text/starts", before: 360 }], do: COUNT });
  assertEquals(view(hub, "soon").sentence, "When it is 6 minutes before Next start: add 1 to count.");
  await rule(hub, "then", { when: [{ key: "tag/text/starts", after: 0 }], do: COUNT });
  assertEquals(view(hub, "then").sentence, "When it is the time of Next start: add 1 to count.");
  await hub.stop();
});

Deno.test("it fires at its moment, once for each time, and follows the time when it moves", async () => {
  const hub = await hubWithTags();
  await rule(hub, "before", { when: [{ key: "tag/text/starts", before: 2 }], do: COUNT });
  // Text that is not a time is nothing to wait for.
  await starts(hub, "soon");
  await sleep(100);
  assertEquals([count(hub), ofType(hub, "skillfully.automation.missed").length], [0, 0]);

  // Two seconds before a time 2.4 seconds away is 0.4 seconds from now.
  const first = inMs(2400);
  await starts(hub, first);
  assertEquals(count(hub), 0);
  await until("it fires at its moment", () => count(hub) === 1);
  const fired = ofType(hub, "skillfully.automation.fired");
  assertEquals(fired.map((e) => e.data.why), ["it is 2 seconds before Next start"]);
  // Nothing more happens for that time, however long it is looked at.
  hub.automations.tick();
  await sleep(150);
  assertEquals(count(hub), 1);

  // The time moves on to another: it waits for that one.
  await starts(hub, inMs(2300));
  await until("it fires for the next time", () => count(hub) === 2);
  // A time moved further off before its moment is waited for afresh, and the old moment is dropped.
  await starts(hub, inMs(2200));
  await starts(hub, inMs(60_000));
  await sleep(400);
  assertEquals(count(hub), 2);
  assertEquals(ofType(hub, "skillfully.automation.failed"), []);
  await hub.stop();
});

Deno.test("late but before the time itself, it runs after a wait in which it can be called off; from the time on, it is missed", async () => {
  const hub = await hubWithTags();
  await rule(hub, "ready", { when: [{ key: "tag/text/starts", before: 60 }], do: COUNT });
  // The time is 30 seconds off, so a minute before it has gone by. It is announced, waits, then runs.
  await starts(hub, inMs(30_000));
  await until("it says it is running late", () => !!view(hub, "ready").late);
  assertEquals(count(hub), 0);
  const [late] = ofType(hub, "skillfully.automation.late");
  assertEquals(late.data.why, "it is 1 minute before Next start");
  assert(Date.parse(late.data.runs as string) > Date.parse(late.data.at as string));
  await until("it runs", () => count(hub) === 1);
  assertEquals(view(hub, "ready").late, undefined);

  // Called off in the wait, it does not run, and does not come back for that time.
  await starts(hub, inMs(31_000));
  await until("it is waiting again", () => !!view(hub, "ready").late);
  // deno-lint-ignore no-explicit-any
  const stopped: any = await hub.post("/admin/api/automation/late/cancel", { id: "ready" });
  assertEquals(stopped.status, 200);
  hub.automations.tick();
  await sleep(500);
  assertEquals([count(hub), view(hub, "ready").late], [1, undefined]);
  assertEquals(ofType(hub, "skillfully.automation.late_cancelled").length, 1);
  // deno-lint-ignore no-explicit-any
  const nothing: any = await hub.post("/admin/api/automation/late/cancel", { id: "ready" });
  assertEquals([nothing.status, nothing.body.message], [400, "This automation is not waiting to run late."]);
  const sam = await hub.member("Sam");
  assertEquals((await hub.post("/admin/api/automation/late/cancel", { id: "ready" }, sam)).status, 403);

  // A second past the time itself is too late: it is logged as missed and does not run.
  await starts(hub, inMs(-1000));
  await until("it is logged as missed", () => ofType(hub, "skillfully.automation.missed").length === 1);
  await sleep(450);
  assertEquals(count(hub), 1);
  assertEquals(ofType(hub, "skillfully.automation.late").length, 2);

  // A moment after a time that has gone by is not run late either: there is nothing to bound "late".
  await rule(hub, "after", { when: [{ key: "tag/text/starts", after: 1 }], do: COUNT });
  await starts(hub, inMs(-5000));
  await until("both say they missed it", () => ofType(hub, "skillfully.automation.missed").length === 3);
  await sleep(200);
  assertEquals(count(hub), 1);
  await hub.stop();
});

Deno.test("a restart does not make it fire again for a time it already fired for", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-moment-" });
  const first = await hubWithTags(`${dir}/hub.db`);
  await rule(first, "before", { when: [{ key: "tag/text/starts", before: 60 }], do: COUNT });
  // A minute before a time 60.3 seconds away. It fires, and the time itself is still most of a minute off.
  await starts(first, inMs(60_300));
  await until("it fires", () => count(first) === 1);
  // On a busy machine the first hub may itself reach the moment a little after it, and run it late. That is
  // in the log the second hub reads too. What matters is that the second hub adds nothing.
  const lateBefore = first.log.read({ type: "skillfully.automation.late", limit: 10 }).length;
  await first.stop();

  const hub = await startHub({
    dbPath: `${dir}/hub.db`,
    plugins: [{ dir: SIM, mode: "act" }, { dir: FADER }],
    automations: { secondMs: 20 },
  });
  // The tag still holds the time, and the moment has gone by. Without its memory this would run late.
  await until("the rule is live again", () => hub.automations.views().some((v) => v.id === "before"));
  hub.automations.tick();
  await sleep(600);
  assertEquals(count(hub), 1);
  assertEquals(hub.automations.views()[0].late, undefined);
  assertEquals(hub.log.read({ type: "skillfully.automation.late", limit: 10 }).length, lateBefore);
  await hub.stop();
  await Deno.remove(dir, { recursive: true });
});
