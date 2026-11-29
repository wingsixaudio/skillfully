// A text value can say that it holds a time. The definition says only what the value is; what to do with a
// time is up to whatever reads it. These tests hold the three parts of that: the definition, the hub taking
// nothing else for such a value, and a screen saying it in the words of whoever is looking.

import { assert, assertEquals } from "./assert.ts";
import { checkCapabilityDef } from "../contract/mod.ts";
import { Capabilities, CAPABILITIES_DIR, isInstant } from "../core/capabilities.ts";
import "../plugins/canvas/canvas.js";
import { hubWith, ROOT } from "./helpers.ts";

// deno-lint-ignore no-explicit-any
const C = (globalThis as any).SkillfullyCanvas;
const PLAN = `${ROOT}/plugins/sim-plan`;
const TIMES = [
  "next/starts",
  "updated",
  "time/next/starts",
  "time/next/ends",
  "time/now/ends",
  "now/item/started",
];

const definition = (value: Record<string, unknown>) => ({
  capability: "sample",
  version: 1,
  title: "Sample",
  description: "",
  options: { type: "object" },
  values: [{ key: "at", title: "At", writable: false, ...value }],
});

Deno.test("only text can be said to hold a time", () => {
  assert(checkCapabilityDef(definition({ kind: "text", format: "date-time" })).ok);
  assert(checkCapabilityDef(definition({ kind: "text" })).ok, "saying nothing is still fine");
  for (const kind of ["number", "boolean", "trigger"]) {
    assert(
      !checkCapabilityDef(definition({ kind, format: "date-time" })).ok,
      `${kind} was allowed to hold a time`,
    );
  }
  assert(
    !checkCapabilityDef(definition({ kind: "text", format: "duration" })).ok,
    "an unknown format was allowed",
  );
});

Deno.test("a time is one moment: a date and a time with the offset they are in", () => {
  for (
    const yes of [
      "2026-03-01T10:00:00-06:00",
      "2026-11-29T15:00:00Z",
      "2026-11-29T15:00Z",
      "2026-11-29T15:00:00.250+05:30",
    ]
  ) assert(isInstant(yes), yes);
  for (
    const no of [
      "",
      "2026-11-29",
      "2026-11-29T15:00:00", // which nine o'clock? It does not say
      "Nov 29 2026 9:00 AM",
      "9:00",
      "2026-13-45T99:00:00Z",
      "soon",
    ]
  ) assert(!isInstant(no), no);
});

Deno.test("the hub takes a time or nothing for a value said to hold one", async () => {
  const all = await Capabilities.load(CAPABILITIES_DIR);
  const declared = { plan: { advances: true } };
  const found = all.resolve(declared, "plan/next/starts")!;
  assertEquals(found.def.format, "date-time");
  assertEquals(all.kindProblem(found, "2026-11-29T15:00:00Z"), null);
  assertEquals(all.kindProblem(found, ""), null, "empty means there is none");
  const refused = all.kindProblem(found, "Sunday at nine");
  assert(
    refused?.code === "invalid" && refused.message.includes("date and time with its offset"),
    refused?.message,
  );
  assertEquals(all.kindProblem(found, 1764428400)?.code, "invalid", "a number of seconds is not a time here");
  // Text that says nothing about what it holds is taken as it always was.
  assertEquals(all.kindProblem(all.resolve(declared, "plan/next/title")!, "Sunday at nine"), null);
});

Deno.test("the plan says which of its values are times, and a driver for one keeps to it", async () => {
  const all = await Capabilities.load(CAPABILITIES_DIR);
  const marked = all.get("plan")!.def.values.filter((v) => v.format === "date-time").map((v) => v.key);
  assertEquals(marked.sort(), [...TIMES].sort());

  const hub = await hubWith([{ dir: PLAN, mode: "act" }]);
  try {
    const plan = hub.hosts.get("sim-plan")!;
    await plan.whenReady();
    for (const key of TIMES) {
      // Present, so the hub took it: either a moment or nothing.
      const held = plan.state.get(`plan/${key}`);
      assert(held === "" || (typeof held === "string" && isInstant(held)), `${key}: ${JSON.stringify(held)}`);
    }
    assert(
      isInstant(plan.state.get("plan/next/starts") as string),
      "the pretend plan always has a next occasion",
    );
  } finally {
    await hub.stop();
  }
});

Deno.test("a screen says a time in the words and the time zone of whoever is looking", () => {
  const now = Date.parse("2026-11-28T20:36:00-06:00");
  const chicago = { locale: "en-US", timeZone: "America/Chicago" };
  // Within six days either way the day of the week is enough.
  assertEquals(C.timeWords("2026-11-29T15:00:00Z", now, chicago), "Sun 9:00 AM");
  assertEquals(C.timeWords("2026-11-28T02:36:10Z", now, chicago), "Fri 8:36 PM");
  // Further off it is the date, and the year when that differs.
  assertEquals(C.timeWords("2026-12-06T15:00:00Z", now, chicago), "Dec 6, 9:00 AM");
  assertEquals(C.timeWords("2027-01-03T15:00:00Z", now, chicago), "Jan 3, 2027, 9:00 AM");
  // The same moment, read somewhere else.
  assertEquals(
    C.timeWords("2026-11-29T15:00:00Z", now, { locale: "en-GB", timeZone: "Europe/London" }),
    "Sun 15:00",
  );
  // The year is the one where the person is: late on New Year's Eve in Chicago is still this year there.
  const eve = Date.parse("2026-12-20T12:00:00-06:00");
  assertEquals(C.timeWords("2027-01-01T03:00:00Z", eve, chicago), "Dec 31, 9:00 PM");
  // In full, for when someone asks.
  assertEquals(C.timeInFull("2026-11-29T15:00:00Z", chicago), "Sunday, November 29, 2026 at 9:00:00 AM CST");
  // What is not a time is given back as it came, and never guessed at.
  assertEquals([C.timeWords("soon", now, chicago), C.timeInFull("soon", chicago)], ["soon", ""]);
});

Deno.test("a canvas knows which values hold a time from their definition alone", async () => {
  const all = await Capabilities.load(CAPABILITIES_DIR);
  const defs = { plan: all.get("plan")!.def };
  assertEquals(C.describe("plan/next/starts", defs, null).format, "date-time");
  assertEquals(C.describe("plan/next/title", defs, null).format, undefined);
});
