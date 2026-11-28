// The `plan` capability: a driver offers the next occasion and the item that is on now as ordinary values,
// so rules and screens follow the order with nothing new in the hub.

import { assert, assertEquals } from "./assert.ts";
import type { Rule } from "../core/automations/format.ts";
import { hubWith, ofType, ROOT, SIM, type TestHub, until } from "./helpers.ts";

const PLAN = `${ROOT}/plugins/sim-plan`;
const who = { actor: "p_test", via: "test" };

async function rule(hub: TestHub, id: string, r: Omit<Rule, "kind" | "name">) {
  const proposed = await hub.rules.propose(id, { kind: "automation", name: id, ...r }, who);
  assert(proposed.ok, JSON.stringify(proposed));
  const approved = await hub.rules.approve(id, proposed.hash, who, hub.automations.check);
  assert(approved.ok, JSON.stringify(approved));
  assert(hub.rules.setState(id, "on", who).ok);
}
const plan = (hub: TestHub) => hub.hosts.get("sim-plan")!;
const now = (hub: TestHub, key: string) => plan(hub).state.get(`plan/now/${key}`);
const press = (hub: TestHub, what: "advance" | "back" | "restart") =>
  plan(hub).set(`plan/now/${what}`, true, who);

Deno.test("a plan has a place in its order, moved with Next, Back and Start over", async () => {
  const hub = await hubWith([{ dir: PLAN, mode: "act" }]);
  await plan(hub).whenReady();
  // Before the first item nothing is on, and what comes next is the first item.
  assertEquals(
    [now(hub, "running"), now(hub, "item/number"), now(hub, "item/title"), now(hub, "next/title")],
    [false, 0, "", "Doors open"],
  );
  assertEquals([now(hub, "by"), now(hub, "items"), now(hub, "item/part")], ["button", 9, ""]);
  const starts = new Date(plan(hub).state.get("plan/next/starts") as string);
  assert(starts.getTime() > Date.now() && starts.getDay() === 0, String(starts));

  // The plan's times are offered as they are: the next one that has not started, and one under way if any.
  const time = (key: string) => plan(hub).state.get(`plan/time/${key}`) as string;
  assert(["rehearsal", "other", "service"].includes(time("next/kind")), time("next/kind"));
  assert(
    Date.parse(time("next/starts")) > Date.now() &&
      Date.parse(time("next/ends")) > Date.parse(time("next/starts")),
  );
  assert(
    Date.parse(time("next/starts")) <= starts.getTime(),
    "the next time is the service or something before it",
  );
  assertEquals(time("now/kind") === "", time("now/ends") === "");

  assert((await press(hub, "advance")).ok);
  await until("the first item is on", () => now(hub, "item/number") === 1);
  // An item the plan puts before the occasion is on like any other, and says which part it is.
  assertEquals(
    [now(hub, "running"), now(hub, "item/title"), now(hub, "item/part"), now(hub, "item/length")],
    [true, "Doors open", "before", 600],
  );
  await press(hub, "advance");
  await until("the second item is on", () => now(hub, "item/number") === 2);
  assertEquals(
    [now(hub, "item/title"), now(hub, "item/kind"), now(hub, "item/part"), now(hub, "item/length")],
    ["Welcome", "item", "during", 120],
  );
  assert(!Number.isNaN(Date.parse(now(hub, "item/started") as string)));
  assertEquals([now(hub, "next/title"), now(hub, "next/kind")], ["Songs", "header"]);

  await press(hub, "advance");
  await press(hub, "advance");
  await until("the first song is on", () => now(hub, "item/number") === 4);
  assertEquals([now(hub, "item/kind"), now(hub, "item/key")], ["song", "G"]);
  assert((await press(hub, "back")).ok);
  await until("back one", () => now(hub, "item/title") === "Songs");

  // Past the last item the plan has ended. Next does nothing more, and Back returns to the last item.
  for (let i = 0; i < 10; i++) await press(hub, "advance");
  await until("it has ended", () => now(hub, "running") === false);
  assertEquals([now(hub, "item/number"), now(hub, "item/title"), now(hub, "next/title")], [0, "", ""]);
  await press(hub, "back");
  await until("the last item is on again", () => now(hub, "item/title") === "Dismissal");
  assertEquals(now(hub, "item/part"), "after");
  await press(hub, "restart");
  await until(
    "nothing is on",
    () => now(hub, "item/number") === 0 && now(hub, "next/title") === "Doors open",
  );

  // What a plan says cannot be set from here, and a move is asked for with true.
  const no = await plan(hub).set("plan/now/item/title", "Mine", who);
  assert(!no.ok, JSON.stringify(no));
  await hub.stop();
});

Deno.test("a rule follows the order: it fires on the kind of item that comes on", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: PLAN, mode: "act" }]);
  await plan(hub).whenReady();
  assert(hub.hubDevice.define({ name: "service-live", kind: "flag", title: "Service live" }, who).ok);
  assert(hub.hubDevice.define({ name: "songs", kind: "number" }, who).ok);
  // One flag kept equal to whether the plan is running, and a count of the songs that have come on.
  await rule(hub, "live", { follow: { key: "plan/now/running" }, set: { key: "tag/flag/service-live" } });
  await rule(hub, "count", {
    when: [{ key: "plan/now/item/kind", becomes: "song" }],
    do: [{ key: "tag/number/songs", add: 1 }],
  });
  const view = hub.automations.views().find((v) => v.id === "count")!;
  assertEquals(view.sentence, 'When Item kind on Simulated plan becomes "song": add 1 to songs.');
  assertEquals(view.problems, []);

  const flag = () => hub.hubDevice.state.get("tag/flag/service-live");
  const songs = () => hub.hubDevice.state.get("tag/number/songs");
  assertEquals([flag(), songs()], [false, 0]);
  await press(hub, "advance");
  await until("the flag follows the plan", () => flag() === true);
  await press(hub, "advance");
  await press(hub, "advance");
  await press(hub, "advance");
  await until("the first song is counted", () => songs() === 1);
  // The second song follows the first: the kind does not change, so nothing becomes "song" again.
  await press(hub, "advance");
  await until("the second song is on", () => now(hub, "item/number") === 5);
  await press(hub, "advance");
  await press(hub, "advance");
  await press(hub, "advance");
  await until("the closing song is counted", () => songs() === 2);
  await press(hub, "restart");
  await until("the flag goes off with the plan", () => flag() === false);
  assertEquals(ofType(hub, "skillfully.automation.failed"), []);
  await hub.stop();
});
