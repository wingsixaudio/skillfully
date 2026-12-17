// The log as a superuser reads it on a page: each entry in a few words, narrowed and paged.

import { assert, assertEquals } from "./assert.ts";
import { Log } from "../core/log.ts";
import { lineOf, type LogNames, logPage, titleOf } from "../core/log_view.ts";
import { hubWith, SIM, SWITCH } from "./helpers.ts";

/** A hub's names, made up: one board, one person, one rule, one screen. */
const names: LogNames = {
  device: (id) => ({ desk: "Front desk" } as Record<string, string>)[id],
  value: (at) => `${at.key.split("/").at(-1)} of ${at.key.split("/")[1]} on Front desk`,
  person: (id) => (id === "p_ada00001" ? "Ada" : undefined),
  rule: (id) => (id === "duck" ? "Music under the announcer" : undefined),
  screen: (id) => (id === "mixer" ? "My mix" : undefined),
};
const filled = () => {
  const log = new Log(":memory:");
  const ada = { actor: "p_ada00001", via: "mixer" };
  log.append({ type: "skillfully.hub.started", source: "core", data: {} });
  log.append({
    type: "skillfully.plugin.started",
    source: "core",
    subject: "desk",
    data: { version: "1.2.0", mode: "act", restarts: 0 },
  });
  log.append({
    type: "skillfully.command.sent",
    source: "core",
    subject: "desk:strip/3/fader",
    ...ada,
    traceid: "t1",
    data: { key: "strip/3/fader", requested: -10 },
  });
  log.append({
    type: "skillfully.command.confirmed",
    source: "core",
    subject: "desk:strip/3/fader",
    ...ada,
    traceid: "t1",
    data: { key: "strip/3/fader", requested: -10, before: -90, value: -10, adjusted: false, ms: 4 },
  });
  log.append({
    type: "skillfully.command.blocked",
    source: "core",
    subject: "desk:strip/4/mute",
    ...ada,
    traceid: "t2",
    data: {
      key: "strip/4/mute",
      requested: true,
      code: "listen_mode",
      message: "desk is in Listen mode, so nothing is sent to it",
    },
  });
  const rule = { subject: "hub:automation/enabled/duck", actor: "automation/duck", via: "automation" };
  log.append({
    type: "skillfully.automation.fired",
    source: "core",
    ...rule,
    traceid: "t3",
    data: { name: "Music under the announcer", why: "Condition became true" },
  });
  log.append({
    type: "skillfully.command.moved",
    source: "core",
    subject: "desk:strip/3/fader",
    actor: "automation/duck",
    via: "automation",
    traceid: "t3",
    data: { key: "strip/3/fader", from: -10, value: -40.004, steps: 30, ms: 1000 },
  });
  log.append({
    type: "skillfully.plugin.crashed",
    source: "core",
    subject: "desk",
    data: { error: "exited with code 1" },
  });
  log.append({
    type: "skillfully.session.started",
    source: "core",
    subject: "p_ada00001",
    actor: "p_ada00001",
    via: "accounts",
    data: {},
  });
  log.append({
    type: "skillfully.thing.was_refused",
    source: "core",
    subject: "somewhere",
    data: { reason: "it was not allowed" },
  });
  return log;
};

Deno.test("an entry is said in a few words: what happened, to what, who asked through what, and the heart of it", () => {
  const log = filled();
  const all = logPage(log, names, { trace: "t1" }).lines;
  // Within one request, everything is shown, newest first.
  assertEquals(all.map((l) => l.title), ["Changed", "Requested"]);
  const [changed, asked] = all;
  assertEquals(
    [changed.about, changed.detail, changed.by, changed.through, changed.problem, changed.type],
    ["fader of 3 on Front desk", "-90 → -10", "Ada", "My mix", false, "command.confirmed"],
  );
  assertEquals(asked.detail, "to -10");
  // The entry's own data goes along whole, so the words can be checked against it.
  assertEquals(changed.data.ms, 4);

  const lines = logPage(log, names, {}).lines;
  const by = (title: string) => lines.find((l) => l.title === title)!;
  assertEquals(
    [by("Blocked").problem, by("Blocked").detail],
    [true, "to on: desk is in Listen mode, so nothing is sent to it"],
  );
  // A rule's own entries are about the rule. What it did to a device says the rule did it.
  assertEquals([by("Automation ran").about, by("Automation ran").by, by("Automation ran").detail], [
    "Music under the announcer",
    undefined,
    "Condition became true",
  ]);
  assertEquals([by("Moved").by, by("Moved").detail, by("Moved").through], [
    "Automation: Music under the announcer",
    "-10 → -40 in 30 steps",
    undefined,
  ]);
  assertEquals([by("Device started").about, by("Device started").detail], [
    "Front desk",
    "Version 1.2.0, control enabled",
  ]);
  assertEquals([by("Device crashed").problem, by("Device crashed").detail], [true, "exited with code 1"]);
  // Someone signing in is both who and what it is about, and is said once.
  assertEquals([by("Signed in").about, by("Signed in").by], ["Ada", undefined]);
  assertEquals(by("Hub started").about, undefined);
});

Deno.test("a kind of entry nobody named is still shown, said from its own type, and marked when it is plainly trouble", () => {
  assertEquals(titleOf("theme.added"), { title: "Theme added", problem: false });
  assertEquals(titleOf("plugin.limits.unreadable"), { title: "Device limits unreadable", problem: true });
  assertEquals(titleOf("command.failed"), { title: "Failed", problem: true });
  const line = logPage(filled(), names, {}).lines.find((l) => l.type === "thing.was_refused")!;
  assertEquals([line.title, line.problem, line.about, line.detail], [
    "Thing was refused",
    true,
    "somewhere",
    "it was not allowed",
  ]);
  // An ID nothing knows is shown as it is, never left out.
  const stray = lineOf(
    {
      ...log1(),
      type: "skillfully.command.confirmed",
      subject: "gone:strip/1/mute",
      actor: "p_nobody01",
      via: "old-screen",
      data: { before: false, value: true },
    },
    names,
  );
  assertEquals([stray.about, stray.by, stray.through, stray.detail], [
    "gone:strip/1/mute",
    "p_nobody01",
    "old-screen",
    "off → on",
  ]);
});
function log1() {
  return {
    specversion: "1.0" as const,
    id: "x",
    seq: 1,
    time: "2026-12-12T20:00:00.000Z",
    source: "core",
    traceid: "t",
    datacontenttype: "application/json" as const,
  };
}

Deno.test("the log is narrowed to a kind, a device, a rule or one request, and read a page at a time", () => {
  const log = filled();
  const titles = (q: Parameters<typeof logPage>[2]) => logPage(log, names, q).lines.map((l) => l.title);
  // A request is one line, what became of it. The asking is shown only with the rest of its request.
  assertEquals(titles({}), [
    "Thing was refused",
    "Signed in",
    "Device crashed",
    "Moved",
    "Automation ran",
    "Blocked",
    "Changed",
    "Device started",
    "Hub started",
  ]);
  assertEquals(titles({ kind: "changes" }), ["Moved", "Blocked", "Changed"]);
  assertEquals(titles({ kind: "problems" }), ["Thing was refused", "Device crashed", "Blocked"]);
  assertEquals(titles({ kind: "automations" }), ["Automation ran"]);
  assertEquals(titles({ kind: "devices" }), ["Device crashed", "Device started"]);
  assertEquals(titles({ kind: "people" }), ["Signed in"]);
  assertEquals(titles({ kind: "agent" }), []);
  assertEquals(titles({ device: "desk" }), [
    "Device crashed",
    "Moved",
    "Blocked",
    "Changed",
    "Device started",
  ]);
  assertEquals(titles({ device: "desk", kind: "problems" }), ["Device crashed", "Blocked"]);
  // A rule is found with what it did to a device.
  assertEquals(titles({ rule: "duck" }), ["Moved", "Automation ran"]);
  assertEquals(titles({ trace: "t3" }), ["Moved", "Automation ran"]);

  // A page at a time: `before` says where the next one starts, and is left out at the beginning of the log.
  const first = logPage(log, names, { limit: 4 });
  assertEquals(first.lines.map((l) => l.title), [
    "Thing was refused",
    "Signed in",
    "Device crashed",
    "Moved",
  ]);
  assert(first.before !== undefined);
  const second = logPage(log, names, { limit: 4, before: first.before });
  assertEquals(second.lines.map((l) => l.title), ["Automation ran", "Blocked", "Changed", "Device started"]);
  const last = logPage(log, names, { limit: 4, before: second.before });
  assertEquals([last.lines.map((l) => l.title), last.before], [["Hub started"], undefined]);
  // Further back than the newest thousand, the entries are read from the disk, and none is missed or twice.
  const long = new Log(":memory:");
  for (let i = 0; i < 2600; i++) {
    long.append({
      type: i % 100 === 0 ? "skillfully.plugin.crashed" : "skillfully.hub.data",
      source: "core",
      data: { i },
    });
  }
  const seen: number[] = [];
  let before: number | undefined;
  for (let page = 0; page < 10; page++) {
    const got = logPage(long, names, { kind: "problems", limit: 7, before });
    seen.push(...got.lines.map((l) => l.data.i as number));
    before = got.before;
    if (before === undefined) break;
  }
  assertEquals(seen, Array.from({ length: 26 }, (_, n) => (25 - n) * 100));
});

Deno.test("the log page's lines are a superuser's to read, with the hub's own names in them", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: SWITCH, mode: "listen" }]);
  try {
    const who = { actor: hub.owner.id, via: "admin" };
    assert((await hub.hosts.get("sim-console")!.set("console/input/3/fader", -12, who)).ok);
    assert(!(await hub.hosts.get("sim-switch")!.set("switch/outlet/1/on", true, who)).ok);
    // deno-lint-ignore no-explicit-any
    const page: any = await (await hub.get("/admin/api/log?limit=20")).json();
    assert(page.ok && page.lines.length >= 4, JSON.stringify(page).slice(0, 300));
    // deno-lint-ignore no-explicit-any
    const changed = page.lines.find((l: any) => l.title === "Changed");
    assertEquals(
      [changed.about, changed.detail, changed.by, changed.through],
      ["Fader (input 3) on Simulated board", "-90 → -12", hub.accounts.person(hub.owner.id)!.name, "Admin"],
    );
    // deno-lint-ignore no-explicit-any
    const trouble: any = await (await hub.get("/admin/api/log?kind=problems&device=sim-switch")).json();
    // On Windows the hub cannot read a plugin's memory and processor use yet, and says so once for each
    // device, as a problem, whenever its watch first gets that far. On a busy machine that is before this
    // page is asked for. It is true and it is not what this test is about, so it is left out here.
    // deno-lint-ignore no-explicit-any
    const lines = trouble.lines.filter((l: any) => l.title !== "Device limits unreadable");
    // deno-lint-ignore no-explicit-any
    assertEquals(lines.map((l: any) => [l.title, l.about]), [[
      "Blocked",
      "On (outlet 1) on Simulated switch",
    ]]);
    const sam = await hub.member("Sam");
    assertEquals((await hub.get("/admin/api/log", sam)).status, 403);
  } finally {
    await hub.stop();
  }
});

Deno.test("a change at the device reads like any other change, and a level is said as a fader reads", () => {
  const log = new Log(":memory:");
  const atDesk = { source: "core", subject: "desk", actor: "desk", via: "board" };
  log.append({
    type: "skillfully.state.changed",
    ...atDesk,
    data: { count: 1, changes: { "strip/4/fader": { before: -11.5, value: -12.46 } } },
  });
  log.append({
    type: "skillfully.state.changed",
    ...atDesk,
    data: {
      count: 2,
      changes: { "strip/4/fader": { before: -12.5, value: -13 }, "strip/5/fader": { before: 0, value: -1 } },
    },
  });
  const ada = { source: "core", subject: "desk:strip/3/fader", actor: "p_ada00001", via: "mixer" };
  log.append({
    type: "skillfully.command.confirmed",
    ...ada,
    data: { key: "strip/3/fader", requested: -37.26, before: -37.2, value: -37.3, adjusted: true },
  });
  log.append({
    type: "skillfully.command.confirmed",
    ...ada,
    data: { key: "strip/3/fader", requested: -20, before: -37.3, value: -24, adjusted: true },
  });
  log.append({
    type: "skillfully.command.confirmed",
    ...ada,
    data: { key: "strip/3/pan", requested: 0.25, before: 0, value: 0.25, adjusted: false },
  });
  const lines = logPage(log, names, {}).lines.reverse();
  // One value changed at the device: what it is, and before and after. Several: how many.
  assertEquals(lines.slice(0, 2).map((l) => [l.title, l.about, l.detail, l.by, l.through]), [
    ["Changed at the device", "fader of 4 on Front desk", "-11.5 → -12.5", undefined, "At the device"],
    ["Changed at the device", "Front desk", "2 values", undefined, "At the device"],
  ]);
  // A device settles on the nearest step it has. That is worth saying only when it shows.
  assertEquals(lines.slice(2).map((l) => l.detail), [
    "-37.2 → -37.3",
    "-37.3 → -24 (asked for -20)",
    "0 → 0.25",
  ]);
});
