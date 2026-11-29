// A list is a kind of value: rows a device reports whole, each with the fields its definition names and no
// others. Being a value is what gives it everything a value already has: the same keys, the same say over
// who may read it, the same way to a screen. These tests hold what is new: the definition's rules, the hub
// holding every row to them, and a list staying out of where only plain values belong.

import { assert, assertEquals } from "./assert.ts";
import { checkCapabilityDef, checkMessage } from "../contract/mod.ts";
import { Capabilities, CAPABILITIES_DIR, LIST_MAX_CHARS } from "../core/capabilities.ts";
import { look, type Looking } from "../core/agent_tools.ts";
import type { Rule } from "../core/automations/format.ts";
import { Access } from "../core/access.ts";
import type { Person } from "../core/accounts.ts";
import type { Ability, ScreenManifest } from "../contract/mod.ts";
import { CONTROLS, FIXTURES, hubWith, ofType, Phone, ROOT, until } from "./helpers.ts";

const PLAN = `${ROOT}/plugins/sim-plan`;
const who = { actor: "p_test", via: "test" };

const field = { name: "title", title: "Title", kind: "text", maxLength: 40 };
const definition = (value: Record<string, unknown>) => ({
  capability: "sample",
  version: 1,
  title: "Sample",
  description: "",
  options: { type: "object" },
  values: [{ key: "things", title: "Things", writable: false, ...value }],
});
const ok = (value: Record<string, unknown>) => checkCapabilityDef(definition(value)).ok;

Deno.test("a list says what every row holds and how many rows it may have", () => {
  assert(ok({ kind: "list", rows: 50, fields: [field, { name: "n", title: "N", kind: "number" }] }));
  // Both are needed, so a list always has a size the hub can hold it to.
  assert(!ok({ kind: "list", fields: [field] }), "no most-rows was allowed");
  assert(!ok({ kind: "list", rows: 50 }), "no fields was allowed");
  assert(!ok({ kind: "list", rows: 501, fields: [field] }), "more rows than any list may have");
  assert(!ok({ kind: "list", rows: 50, fields: [] }), "a list of nothing");
  // Text says how long it may be. A number does not.
  assert(!ok({ kind: "list", rows: 50, fields: [{ name: "title", title: "Title", kind: "text" }] }));
  assert(!ok({ kind: "list", rows: 50, fields: [{ name: "n", title: "N", kind: "number", maxLength: 4 }] }));
  // A row holds plain values: no list inside a list, and nothing to press.
  for (const kind of ["list", "trigger", "object"]) {
    assert(!ok({ kind: "list", rows: 50, fields: [{ name: "x", title: "X", kind }] }), kind);
  }
  // A field can hold a time, like any text.
  assert(ok({ kind: "list", rows: 50, fields: [{ ...field, name: "at", format: "date-time" }] }));
  // A list is read. Nothing sets one.
  assert(!ok({ kind: "list", rows: 50, fields: [field], writable: true }));
  // And only a list has rows and fields.
  assert(!ok({ kind: "text", fields: [field], rows: 50 }));
  assert(!ok({ kind: "number", rows: 50 }));
});

Deno.test("a state message can carry a list, and a command and its result cannot", () => {
  const rows = [{ title: "One", n: 1, on: true }];
  assert(checkMessage({ type: "state", full: false, values: { "plan/items": rows } }, ["state"]).ok);
  assert(!checkMessage({ type: "state", full: false, values: { "plan/items": [[1, 2]] } }, ["state"]).ok);
  assert(
    !checkMessage({ type: "state", full: false, values: { "plan/items": [{ deep: { er: 1 } }] } }, ["state"])
      .ok,
    "a row holds plain values",
  );
  assert(!checkMessage({ type: "command", id: "c1", set: { "plan/items": rows } }, ["command"]).ok);
  assert(
    !checkMessage({ type: "result", id: "c1", values: { "plan/items": rows }, errors: {} }, ["result"]).ok,
  );
});

Deno.test("the hub holds every row of a list to its definition, and leaves out only what the list does not name", async () => {
  const all = await Capabilities.load(CAPABILITIES_DIR);
  const found = all.resolve({ plan: {} }, "plan/items")!;
  assertEquals(found.def.kind, "list");
  const row = { number: 1, title: "Welcome", kind: "item", length: 120, part: "during", key: "" };

  const taken = all.listOf(found, [row, { ...row, number: 2 }])!;
  assertEquals([taken.rows.length, taken.leftOut], [2, 0]);
  assert(taken.rows[0] === row, "a row that fits is kept as it was sent");
  assertEquals(all.listOf(found, []), { rows: [], leftOut: 0 }, "an empty list is a list");

  // A field the list does not name is left out of its row. The row stays, and nothing else of it is changed.
  const more = all.listOf(found, [{ ...row, email: "a@b.c" }])!;
  assertEquals(more, { rows: [row], leftOut: 0 });
  assert(more.rows[0] !== row && !("email" in more.rows[0]));

  const bad: unknown[] = [
    { number: 1, title: "x" }, // fields missing
    { ...row, length: "long" }, // the wrong kind
    { ...row, length: Infinity },
    { ...row, title: "x".repeat(121) }, // longer than the list allows
    "a row",
    null,
    [row],
  ];
  assertEquals(all.listOf(found, [row, ...bad]), { rows: [row], leftOut: bad.length });

  // Past the most it may hold, the rest are left out.
  const many = Array.from({ length: 205 }, (_, i) => ({ ...row, number: i + 1 }));
  const capped = all.listOf(found, many)!;
  assertEquals([capped.rows.length, capped.leftOut], [200, 5]);

  // What is not a list is not taken as one.
  for (const not of ["rows", 3, true, { rows: [] }, null]) assertEquals(all.listOf(found, not), null);
  assertEquals(
    all.listOf(all.resolve({ plan: {} }, "plan/next/title")!, [row]),
    null,
    "a plain value is no list",
  );
  // Nothing sets a list.
  assertEquals(all.writeProblem({ plan: {} }, "plan/items", "x")?.code, "read_only");
  // The plan's own lists fit inside the size any list may be, with every text field as long as it may be
  // and room for each field's name and its punctuation.
  for (const value of all.get("plan")!.def.values.filter((v) => v.kind === "list")) {
    const row = value.fields!.reduce((sum, f) => sum + f.name.length + 6 + (f.maxLength ?? 12), 2);
    assert(LIST_MAX_CHARS >= value.rows! * row, `${value.key}: ${value.rows! * row}`);
  }
});

Deno.test("a time in a row is held to being a time, like a time anywhere", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      `${dir}/sample.json`,
      JSON.stringify(definition({
        kind: "list",
        rows: 10,
        fields: [{ name: "at", title: "At", kind: "text", maxLength: 40, format: "date-time" }],
      })),
    );
    const all = await Capabilities.load(dir);
    const found = all.resolve({ sample: {} }, "sample/things")!;
    const rows = [{ at: "2026-11-29T15:00:00Z" }, { at: "" }, { at: "Sunday" }];
    assertEquals(all.listOf(found, rows), { rows: rows.slice(0, 2), leftOut: 1 });

    // A field marked optional may be left out of a row, so a list can gain one and older drivers still fit.
    await Deno.writeTextFile(
      `${dir}/sample.json`,
      JSON.stringify(definition({
        kind: "list",
        rows: 10,
        fields: [field, { name: "person", title: "Person", kind: "text", maxLength: 40, optional: true }],
      })),
    );
    const grown = await Capabilities.load(dir);
    const list = grown.resolve({ sample: {} }, "sample/things")!;
    const old = { title: "As before" }, now = { title: "With it", person: "p1" };
    assertEquals(grown.listOf(list, [old, now, { person: "p2" }, { title: "Wrong", person: 7 }]), {
      rows: [old, now],
      leftOut: 2,
    });

    // A definition that names a field twice does not load: a row could not hold both.
    await Deno.writeTextFile(
      `${dir}/sample.json`,
      JSON.stringify(definition({ kind: "list", rows: 10, fields: [field, field] })),
    );
    let refused = "";
    await Capabilities.load(dir).catch((e) => (refused = String(e.message)));
    assert(refused.includes("names a field twice"), refused);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("a driver's lists are taken row by row, said once, and kept out of the log", async () => {
  const hub = await hubWith([{ dir: `${FIXTURES}/lister`, mode: "act" }]);
  try {
    const lister = hub.hosts.get("lister")!;
    await until("the last step", () => lister.state.get("plan/next/title") === "Done");
    const items = lister.state.get("plan/items");
    assert(Array.isArray(items) && items.length === 200, `${Array.isArray(items) ? items.length : items}`);
    assertEquals(items[0], { number: 1, title: "Item 1", kind: "item", length: 60, part: "during", key: "" });
    // "everyone" is not a list, so nothing is held for who is on.
    assertEquals(lister.state.get("plan/people"), undefined);

    const invalid = ofType(hub, "skillfully.plugin.invalid").map((e) =>
      String((e.data as { problem: string }).problem)
    );
    assert(invalid.some((p) => p.includes("4 rows of a list")), invalid.join(" | "));
    // The row that carried an email is kept, without it.
    assertEquals(items[2], { number: 3, title: "Item 3", kind: "item", length: 60, part: "during", key: "" });
    assert(!JSON.stringify(items).includes("example.com"));
    assert(invalid.some((p) => p.includes("1 rows of a list")), invalid.join(" | "));
    assert(
      invalid.some((p) => p.includes("1 values that its manifest does not declare")),
      invalid.join(" | "),
    );

    // Three things were said about the order after the first: the same again, one more row, and too many.
    // The same again is not a change, so the log has two. Each says how long the list is, and no more.
    const changes = ofType(hub, "skillfully.state.changed")
      .map((e) =>
        (e.data as { changes: Record<string, { before: unknown; value: unknown }> }).changes["plan/items"]
      )
      .filter(Boolean);
    assertEquals(changes.map((c) => [c.before, c.value]).sort(), [["3 rows", "4 rows"], [
      "4 rows",
      "200 rows",
    ]]);
    assert(
      !JSON.stringify(ofType(hub, "skillfully.state.changed")).includes("Item 1"),
      "a row reached the log",
    );
  } finally {
    await hub.stop();
  }
});

Deno.test("the pretend plan offers its order and who is on, and a rule cannot read either", async () => {
  const hub = await hubWith([{ dir: PLAN, mode: "act" }]);
  try {
    const plan = hub.hosts.get("sim-plan")!;
    await plan.whenReady();
    const items = plan.state.get("plan/items"), people = plan.state.get("plan/people");
    assert(Array.isArray(items) && Array.isArray(people));
    assertEquals(
      items.length,
      plan.state.get("plan/now/items"),
      "as many rows as the plan says it has items",
    );
    assertEquals(items.map((r) => r.number), items.map((_, i) => i + 1), "numbered by place, from 1");
    assertEquals([items[0].title, items[0].part, items[3].key], ["Doors open", "before", "G"]);
    assert(
      people.length > 0 &&
        people.every((r) => ["confirmed", "unconfirmed", "declined"].includes(String(r.status))),
    );
    // The row for the item that is on is found by its number, which is a plain value beside the list.
    await plan.set("plan/now/advance", true, who);
    await until("the first item", () => plan.state.get("plan/now/item/number") === 1);
    assertEquals(items.find((r) => r.number === plan.state.get("plan/now/item/number"))?.title, "Doors open");

    // A rule reads plain values. It is told so plainly when it names a list.
    const rule: Rule = {
      kind: "automation",
      name: "reads a list",
      when: [{ key: "plan/items", device: "sim-plan", changes: true }],
      do: [{ wait: 1 }],
    };
    const proposed = await hub.rules.propose("reads-a-list", rule, who);
    assert(proposed.ok, JSON.stringify(proposed));
    const approved = await hub.rules.approve("reads-a-list", proposed.hash, who, hub.automations.check);
    assert(
      !approved.ok && JSON.stringify(approved).includes("is a list, which a rule cannot read"),
      JSON.stringify(approved),
    );
  } finally {
    await hub.stop();
  }
});

Deno.test("the agent is told a device has a list, finds it by name and reads its rows, as far as it may see", async () => {
  const hub = await hubWith([{ dir: PLAN, mode: "act" }]);
  try {
    const plan = hub.hosts.get("sim-plan")!;
    await plan.whenReady();
    const looking = (see: (key: string) => boolean) =>
      ({
        hosts: () => [plan],
        sees: () => true,
        seer: () => see,
        writesThrough: () => "controls",
        readsLog: false,
        entry: () => false,
        capabilities: hub.capabilities,
        log: hub.log,
        kept: { screens: () => [] },
      }) as unknown as Looking;
    const l = looking(() => true);

    // What kind of thing it is, and what each row has, comes from the definition.
    const device = JSON.parse((await look(l, "devices", {})).content).devices[0];
    // deno-lint-ignore no-explicit-any
    const order = device.holds.find((k: any) => k.values === "plan/items");
    assertEquals([order.kind, order.each_row_has], ["list", [
      "number",
      "title",
      "kind",
      "length",
      "part",
      "key",
      "description",
      "tempo",
      "meter",
    ]]);

    // Searching finds it by what it is called and says how long it is, not what is in it.
    const found =
      JSON.parse((await look(l, "find_values", { device: "sim-plan", words: "order" })).content).values;
    assertEquals(found.map((v: Record<string, unknown>) => [v.name, v.holds]), [[
      "plan/items",
      "a list of 9 rows",
    ]]);

    // Read by name, it comes as rows.
    const read = JSON.parse(
      (await look(l, "read_values", { device: "sim-plan", values: ["plan/items"] })).content,
    );
    assertEquals([read.values["plan/items"].of, read.values["plan/items"].rows.length], [9, 9]);
    assertEquals(read.values["plan/items"].rows[3], {
      number: 4,
      title: "First song",
      kind: "song",
      length: 270,
      part: "during",
      key: "G",
      description: "Starts as the welcome ends, with no gap.",
      tempo: 118,
      meter: "4/4",
    });

    // Someone who may see the order and not who is on is given the one and not the other.
    const some = looking((key) => key !== "plan/people");
    const both = JSON.parse(
      (await look(some, "read_values", { device: "sim-plan", values: ["plan/items", "plan/people"] }))
        .content,
    );
    assertEquals(Object.keys(both.values), ["plan/items"]);
  } finally {
    await hub.stop();
  }
});

Deno.test("a list reaches a screen the way a value does, and only a person who may read its key", async () => {
  const hub = await hubWith([{ dir: PLAN, mode: "act" }, { dir: CONTROLS }]);
  try {
    const role = hub.accounts.saveRole(
      hub.owner.id,
      { name: "Looks", grants: { controls: ["watch"] } },
      () => true,
    );
    assert(role.ok);
    const phone = await Phone.connect(
      hub,
      await hub.member("Lee", { roles: [role.role.id], slots: {} }),
      "controls",
    );
    await until("the plan's values", () => Array.isArray(phone.values["sim-plan"]?.["plan/items"]));
    const items = phone.values["sim-plan"]["plan/items"] as Record<string, unknown>[];
    assertEquals([items.length, items[0].title], [9, "Doors open"]);
    assertEquals((phone.values["sim-plan"]["plan/people"] as unknown[]).length, 6);
    // The screen is handed the definition, fields and all, so it can show a list it has never heard of.
    const def = phone.hello.capabilities.plan.values.find((v: { key: string }) => v.key === "items");
    assertEquals(def.fields.map((f: { name: string }) => f.name), [
      "number",
      "title",
      "kind",
      "length",
      "part",
      "key",
      "description",
      "tempo",
      "meter",
    ]);

    // A place moving does not send the order again: only what changed is told.
    const before = phone.messages.length;
    await hub.hosts.get("sim-plan")!.set("plan/now/advance", true, who);
    await until("the place", () => phone.values["sim-plan"]["plan/now/item/number"] === 1);
    const since = phone.messages.slice(before).filter((m) => m.type === "state");
    assert(since.length > 0 && since.every((m) => !("plan/items" in m.values)), "the order was sent again");
  } finally {
    await hub.stop();
  }

  // Who may read which key is decided as it is for every value. A role for the order alone is not given who is on.
  const screen = { uses: { plan: "read" } } as unknown as ScreenManifest;
  const order: Ability = {
    id: "order",
    title: "The order",
    allows: { plan: { access: "read", keys: ["items", "now/**"] } },
  };
  const access = new Access(
    screen,
    [order],
    { id: "p", name: "P", roles: [], slots: {} } as unknown as Person,
  );
  assertEquals([access.canRead("plan/items"), access.canRead("plan/people")], [true, false]);
});
