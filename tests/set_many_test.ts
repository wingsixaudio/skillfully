// Many values set as one act, and asked about first.

import { assert, assertEquals } from "./assert.ts";
import { board, CONTROLS, hubWith, ofType, Phone, SIM } from "./helpers.ts";

const IN3 = "console/input/3";
const wanted = {
  [`${IN3}/mute`]: true,
  [`${IN3}/fader`]: -6,
  [`${IN3}/bus/1/level`]: -12.34,
  [`${IN3}/own/eq/low-gain`]: "2.54",
  [`${IN3}/preamp/phantom`]: true,
};

Deno.test("asked about first, nothing is sent, and the answer says what each value would become", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: CONTROLS }]);
  const desk = board(hub);
  const phone = await Phone.connect(hub, hub.owner, "controls");
  const before = desk.rev;

  const r = await phone.setMany({
    ...wanted,
    [`${IN3}/bus/2/level`]: -90, // what it already holds
    [`${IN3}/source`]: "Mine",
    [`${IN3}/fader2`]: 1,
    [`${IN3}/bus/3/level`]: "loud",
    "console/input/40/preamp/gain": 10,
  }, true);
  assertEquals([r.type, r.ok, r.tried, r.held, r.traceid], ["ack-many", true, true, undefined, undefined]);
  assertEquals(r.values[`${IN3}/mute`], { ok: true, would: true, now: false, changes: true });
  assertEquals(r.values[`${IN3}/bus/1/level`], { ok: true, would: -12.34, now: -90, changes: true });
  assertEquals(r.values[`${IN3}/bus/2/level`], { ok: true, would: -90, now: -90, changes: false });
  assertEquals(r.values[`${IN3}/own/eq/low-gain`], { ok: true, would: "2.54", now: "0", changes: true });
  // What needs care says so, in the words of the kind of device.
  const phantom = r.values[`${IN3}/preamp/phantom`];
  assertEquals([phantom.ok, phantom.now, phantom.would], [true, false, true]);
  assert(phantom.caution.startsWith("48 volts can damage some microphones"));
  assertEquals(r.values[`${IN3}/mute`].caution, undefined);
  // What could not be set, and why.
  assertEquals(
    [`${IN3}/source`, `${IN3}/fader2`, `${IN3}/bus/3/level`].map((k) => r.values[k].error.code),
    ["read_only", "unknown_key", "invalid"],
  );
  // The simulated board has no preamp on input 40. Whether a device will take a value is for it to say
  // when it is asked: asking first only says what the kind of device allows.
  assertEquals(r.values["console/input/40/preamp/gain"].ok, true);
  assertEquals(r.values["console/input/40/preamp/gain"].now, null);

  // Nothing happened.
  assertEquals(desk.rev, before);
  assertEquals(desk.state.get(`${IN3}/mute`), false);
  assertEquals(ofType(hub, "skillfully.command.sent"), []);
  assertEquals(ofType(hub, "skillfully.command.rejected"), []);

  // In Listen the same question is answered, and says once that nothing would be sent.
  hub.devices.setMode("sim-console", "listen", { actor: hub.owner.id, via: "test" });
  const listening = await phone.setMany(wanted, true);
  assertEquals(listening.held.code, "listen_mode");
  assertEquals(listening.values[`${IN3}/fader`], { ok: true, would: -6, now: -90, changes: true });
  await phone.close();
  await hub.stop();
});

Deno.test("set as one act, they go to the device together, and what each was before comes back", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: CONTROLS }]);
  const desk = board(hub);
  const phone = await Phone.connect(hub, hub.owner, "controls");

  const r = await phone.setMany({ ...wanted, [`${IN3}/source`]: "Mine", "console/input/40/preamp/gain": 10 });
  assertEquals([r.type, r.ok, r.tried], ["ack-many", true, undefined]);
  // Each value is answered as it would be alone, with what it held before.
  assertEquals(r.values[`${IN3}/mute`], {
    ok: true,
    superseded: false,
    value: true,
    requested: true,
    adjusted: false,
    before: false,
  });
  assertEquals(r.values[`${IN3}/fader`].before, -90);
  // The board writes a value its own way, and that is what is reported.
  const level = r.values[`${IN3}/bus/1/level`], own = r.values[`${IN3}/own/eq/low-gain`];
  assertEquals([level.value, level.requested, level.adjusted, level.before], [-12.3, -12.34, true, -90]);
  assertEquals([own.value, own.requested, own.before], ["2.5", "2.54", "0"]);
  // One that cannot be set does not stop the rest.
  assertEquals(r.values[`${IN3}/source`].error.code, "read_only");
  assertEquals(r.values["console/input/40/preamp/gain"].error.code, "unknown_key");
  assertEquals(Object.keys(r.values), [
    ...Object.keys(wanted),
    `${IN3}/source`,
    "console/input/40/preamp/gain",
  ]);
  assertEquals(desk.state.get(`${IN3}/own/eq/low-gain`), "2.5");

  // One act: one trace in the log, and one message to the device for everything that could be sent.
  const sent = ofType(hub, "skillfully.command.sent");
  assertEquals(sent.length, 6);
  assertEquals(new Set(sent.map((e) => e.traceid)), new Set([r.traceid]));
  assertEquals(new Set(sent.map((e) => e.data.command)).size, 1);
  assertEquals(sent.every((e) => e.actor === hub.owner.id && e.via === "screen/controls"), true);

  // Putting everything back is the same act the other way, with what each value was before.
  const back = Object.fromEntries(
    Object.entries(r.values as Record<string, { ok: boolean; before?: unknown }>)
      .filter(([, v]) => v.ok && v.before !== undefined).map(([k, v]) => [k, v.before]),
  );
  assertEquals(Object.keys(back).length, 5);
  const undone = await phone.setMany(back);
  assertEquals(Object.values(undone.values as Record<string, { ok: boolean }>).every((v) => v.ok), true);
  assertEquals(
    Object.keys(wanted).map((k) => desk.state.get(k)),
    [false, -90, -90, "0", false],
  );
  await phone.close();
  await hub.stop();
});

Deno.test("each value is held to what the person may set, and the attempt is on the record", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  const desk = board(hub);
  // Sam is a musician whose ears are bus 2: Sam may set sends into bus 2 and nothing else.
  const sam = await hub.member("Sam", { slots: { ears: 2 } });
  const phone = await Phone.connect(hub, sam, "one-fader");
  const mine = `${IN3}/bus/2/level`, theirs = `${IN3}/bus/1/level`;

  const first = await phone.setMany({ [mine]: -5, [theirs]: -5, [`${IN3}/mute`]: true }, true);
  assertEquals(first.values[mine], { ok: true, would: -5, now: -90, changes: true });
  assertEquals([first.values[theirs].error.code, first.values[`${IN3}/mute`].error.code], [
    "not_allowed",
    "not_allowed",
  ]);
  assertEquals(first.values[theirs].now, undefined, "what Sam may not set is not described either");

  const r = await phone.setMany({ [mine]: -5, [theirs]: -5, [`${IN3}/mute`]: true });
  assertEquals(r.values[mine].value, -5);
  assertEquals([r.values[theirs].error.code, r.values[`${IN3}/mute`].error.code], [
    "not_allowed",
    "not_allowed",
  ]);
  assertEquals([desk.state.get(mine), desk.state.get(theirs), desk.state.get(`${IN3}/mute`)], [
    -5,
    -90,
    false,
  ]);
  const refused = ofType(hub, "skillfully.command.rejected");
  assertEquals(refused.map((e) => [e.subject, e.actor, e.traceid === r.traceid]), [
    [`sim-console:${theirs}`, sam.id, true],
    [`sim-console:${IN3}/mute`, sam.id, true],
  ]);

  // Nothing, too many, or something that is not a set of values is refused whole.
  for (
    const values of [
      {},
      [1, 2],
      "all",
      Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`k${i}`, 0])),
    ]
  ) {
    const no = await phone.setMany(values as Record<string, unknown>);
    assertEquals([no.ok, no.error.code], [false, "invalid"]);
  }
  // A device the screen was not given is not one it can ask about.
  const other = await phone.setMany({ "switch/outlet/1/on": true }, true, "sim-switch");
  assertEquals(other.values["switch/outlet/1/on"].error.code, "not_allowed");
  await phone.close();
  await hub.stop();
});
