// What each meter read, kept as short summaries: the most, the mean while playing, and for how long.

import { DatabaseSync } from "node:sqlite";
import { assert, assertEquals } from "./assert.ts";
import { MeterHistory } from "../core/meter_history.ts";
import { board, CONTROLS, hubWith, Phone, SIM, sleep, until } from "./helpers.ts";

const IN1 = "console/input/1/meter", IN2 = "console/input/2/meter", BUS1 = "console/bus/1/meter";
/** The start of a half minute, a while ago. */
const T = 57_000_000 * 30_000;
const near = (a: number, b: number, by = 0.01) => assert(Math.abs(a - b) <= by, `${a} is not ${b}`);

Deno.test("a meter is summed up for each half minute it was playing, and nothing is kept of the rest", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    const desk = board(hub);
    // A store of its own, fed by hand, so every number here is known. The hub's own is fed by the board.
    const kept = new MeterHistory(new DatabaseSync(":memory:"), hub.capabilities);
    const at = (seconds: number, values: Record<string, number>) =>
      kept.hear(desk, values, T + seconds * 1000);
    // Input 1: ten seconds at -20, ten seconds too quiet to count, five seconds at -10. Input 2 is silent.
    // The bus is exactly at the level where playing starts, which is not above it.
    for (let s = 0; s < 10; s++) at(s, { [IN1]: -20, [IN2]: -90, [BUS1]: -60 });
    for (let s = 10; s < 20; s++) at(s, { [IN1]: -70, [IN2]: -90, [BUS1]: -60 });
    for (let s = 20; s < 25; s++) {
      at(s, { [IN1]: -10, [IN2]: -90, "console/input/1/fader": 0, "no/such/meter": 5 });
    }
    // Nothing is written while the half minute is open.
    assertEquals(kept.count(), 0);
    // The next half minute begins, and the one before it is written: one row, for the one meter that played.
    at(30, { [IN1]: -30, [IN2]: -40 });
    assertEquals(kept.count(), 1);
    const [first] = kept.totals(desk.id, T, T + 30_000);
    assertEquals([first.meter, first.at, first.last, first.peak], [IN1, T, T + 30_000, -10]);
    // A reading stands for the time since the one before it: nine seconds at -20 and five at -10.
    near(first.playing, 14, 0.01);
    near(first.average, (-20 * 9 - 10 * 5) / 14, 0.01);
    // After a gap, a reading stands for one second and no more: nobody knows what was read in between. So
    // do the one that opened this half minute, six seconds after the last, and this one, twenty after that.
    at(50, { [IN1]: -30, [IN2]: -40 });
    kept.flush();
    const second = kept.totals(desk.id, T + 30_000, T + 60_000);
    assertEquals(second.map((r) => [r.meter, r.peak, r.average]), [[IN1, -30, -30], [IN2, -40, -40]]);
    near(second[0].playing, 2, 0.01);

    // Put together over a longer stretch: the most of the peaks, and the mean weighted by how long each played.
    const [both] = kept.totals(desk.id, T, T + 60_000).filter((r) => r.meter === IN1);
    assertEquals([both.peak, both.at, both.last], [-10, T, T + 60_000]);
    near(both.playing, 16, 0.02);
    near(both.average, (-20 * 9 - 10 * 5 - 30 * 2) / 16, 0.02);
    // The same meter in steps: half minutes, or a whole minute as one.
    assertEquals(kept.series(desk.id, IN1, T, T + 60_000, 30_000).map((p) => [p.at, p.peak]), [[T, -10], [
      T + 30_000,
      -30,
    ]]);
    assertEquals(kept.series(desk.id, IN1, T, T + 60_000, 60_000).map((p) => [p.at, p.peak]), [[T, -10]]);
    assertEquals(kept.series(desk.id, BUS1, T, T + 60_000, 30_000), []);

    // What is older than is kept goes, and the newest stays.
    kept.prune(T + 1000 + kept.keepDays * 86_400_000);
    assertEquals(kept.totals(desk.id, 0, T + 600_000).map((r) => r.at), [T + 30_000, T + 30_000]);
    kept.stop();
    // However new they are, there are never more than are ever kept: the oldest go first.
    const small = new MeterHistory(new DatabaseSync(":memory:"), hub.capabilities, { mostRows: 3 });
    for (let w = 0; w < 6; w++) small.hear(desk, { [IN1]: -20 }, Date.now() - (6 - w) * 30_000);
    small.flush();
    assertEquals(small.count(), 6);
    small.prune();
    assertEquals(small.count(), 3);
    small.stop();
  } finally {
    await hub.stop();
  }
});

Deno.test("the hub sums up what a board's meters read as it arrives, and a board that stops is closed off", async () => {
  // A summary every 400 ms here, so the test need not wait half a minute.
  const hub = await hubWith([{ dir: SIM, mode: "act" }], ":memory:", { meters: { windowMs: 400 } });
  try {
    const desk = board(hub), who = { actor: "p_test", via: "test" };
    const began = Date.now();
    assert((await desk.set("console/input/1/fader", 0, who)).ok);
    assert((await desk.set("console/input/1/mute", false, who)).ok);
    // The pretend board reads 18 under an open fader, give or take 4, and nothing for the inputs left shut.
    await until(
      "it is summed up",
      () => hub.meterHistory.totals(desk.id, began - 1000, Date.now() + 1000).some((r) => r.meter === IN1),
      8000,
    );
    await sleep(1300);
    // Of the inputs, only the open one was playing.
    const rows = hub.meterHistory.totals(desk.id, began - 1000, Date.now() + 1000).filter((r) =>
      r.meter.includes("/input/")
    );
    assertEquals(rows.map((r) => r.meter), [IN1]);
    const [one] = rows;
    assert(
      one.peak <= -14 && one.peak >= -22 && one.average <= one.peak && one.average >= -22,
      JSON.stringify(one),
    );
    assert(one.playing > 0.3, JSON.stringify(one));
    // A reading is never a value, and never in the log. Only the summaries are kept.
    assert(!desk.state.has(IN1));
    assert(!hub.log.read({ limit: 5000 }).some((e) => JSON.stringify(e.data).includes(IN1)));
    // Shut again: what was open is written, and no more is added for it while it is quiet.
    assert((await desk.set("console/input/1/mute", true, who)).ok);
    await sleep(1500);
    const ofIt = () =>
      hub.meterHistory.totals(desk.id, began - 1000, Date.now() + 1000).find((r) => r.meter === IN1)!;
    const before = ofIt();
    await sleep(1000);
    assertEquals(ofIt(), before);
  } finally {
    await hub.stop();
  }
});

Deno.test("a screen is told how loud things were, of the meters its person may watch and no others", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: CONTROLS }], ":memory:", {
    meters: { windowMs: 400 },
  });
  try {
    const desk = board(hub), who = { actor: "p_test", via: "test" };
    const began = Date.now();
    assert((await desk.set("console/input/1/fader", 0, who)).ok);
    assert((await desk.set("console/input/1/mute", false, who)).ok);
    await until(
      "it is summed up",
      () => hub.meterHistory.totals(desk.id, began - 1000, Date.now() + 1000).some((r) => r.meter === IN1),
      8000,
    );
    await sleep(900);
    // Someone who may see everything on the board, through a screen that was given it.
    const owner = await Phone.connect(hub, hub.owner, "controls");
    const all = await owner.history({ since: began - 1000 });
    assertEquals([all.type, all.plugin, all.more], ["meter-history", "sim-console", false]);
    const mine = all.totals.find((r: { meter: string }) => r.meter === IN1);
    assert(mine && mine.peak <= -14 && mine.peak >= -22 && mine.playing > 0.3, JSON.stringify(all.totals));
    assert(mine.at >= began - 1000 && mine.last > mine.at);
    // The same summaries the hub keeps, to one decimal. A reading is never among them.
    const kept = hub.meterHistory.totals(desk.id, began - 1000, Date.now() + 1000).find((r) =>
      r.meter === IN1
    )!;
    assertEquals(mine.peak, Math.round(kept.peak * 10) / 10);
    // One meter in steps: a summary for each step in which it played.
    const steps = await owner.history({ since: began - 1000, meter: IN1, every: "30s" });
    assertEquals([steps.meter, steps.every, steps.more, steps.totals], [IN1, "30s", false, undefined]);
    assert(steps.points.length >= 1 && steps.points.every((p: { peak: number }) => p.peak <= -14));
    // A step that is not one, a stretch of time that is not one, and a device that is not there: nothing.
    assertEquals((await owner.history({ meter: IN1, every: "7s" })).points, []);
    assertEquals((await owner.history({ since: Date.now(), until: began })).totals, []);
    assertEquals((await owner.history({}, "no-such-device")).totals, []);
    // Nothing before the hub began.
    assertEquals((await owner.history({ since: began - 9_000_000, until: began - 8_000_000 })).totals, []);

    // A musician may move their own ear mix and may not watch the board's meters, now or after the fact.
    const sam = await Phone.connect(hub, "Sam", "one-fader");
    assertEquals((await sam.history({ since: began - 1000 })).totals, []);
    assertEquals((await sam.history({ since: began - 1000, meter: IN1, every: "30s" })).points, []);
    // A screen that was not given the board is told nothing of it, whoever is at it.
    hub.approvals.set(hub.owner.id, "controls", []);
    const again = await Phone.connect(hub, hub.owner, "controls");
    assertEquals((await again.history({ since: began - 1000 })).totals, []);
    for (const p of [owner, sam, again]) await p.close();
  } finally {
    await hub.stop();
  }
});
