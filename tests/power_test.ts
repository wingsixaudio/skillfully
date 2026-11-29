// A device can be turned off: its program is stopped and stays stopped, and everything decided for it is
// kept. This is for a device that is not wanted now, such as the simulated ones on a hub that has real ones.
// What these tests hold: off is off whatever else happens (the hub restarting, a setting changing), it is
// not mistaken for a device that stopped by itself, and what it offered (its values, the people it knows)
// goes with it and comes back with it.

import { assert, assertEquals } from "./assert.ts";
import { type Hub, startHub } from "../core/hub.ts";
import { hubWith, ofType, OWNER_PIN, ROOT, SIM, until } from "./helpers.ts";

const PLAN = `${ROOT}/plugins/sim-plan`;
type Told = {
  drivers: { id: string; off: boolean; status: string; mode: string }[];
  found: { name: string }[];
};

Deno.test("a device that is turned off stays off, keeps what was decided for it, and comes back the same", async () => {
  const dbPath = await Deno.makeTempFile({ suffix: ".db" });
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: PLAN, mode: "act" }], dbPath);
  let again: Hub | undefined;
  const power = (id: unknown, on: unknown, more: Record<string, unknown> = { confirm: OWNER_PIN }) =>
    hub.post("/admin/api/driver/power", { id, on, ...more });
  const told = async () => (await (await hub.get("/admin/api/all")).json()) as Told;
  const plan = async (from: { hosts: Hub["hosts"] } = hub) => {
    await until("the plan is running", () => from.hosts.get("sim-plan")!.status === "running");
    return from.hosts.get("sim-plan")!;
  };
  try {
    await plan();
    await until("its people are known", () => hub.links.offered().length > 0);
    assertEquals((await told()).drivers.map((d) => d.off), [false, false]);

    // It is confirmed like enabling control: it changes what screens and rules can reach.
    const unsure = await power("sim-plan", false, {});
    assertEquals([unsure.body.ok, unsure.body.locked], [false, true], JSON.stringify(unsure.body));
    for (const [id, on] of [["no-such-device", false], ["sim-plan", "off"], ["sim-plan", undefined]]) {
      assertEquals((await power(id, on)).status, 400, JSON.stringify([id, on]));
    }
    const sam = await hub.member("Sam");
    assert((await hub.post("/admin/api/driver/power", { id: "sim-plan", on: false }, sam)).status >= 400);
    assertEquals(hub.hosts.get("sim-plan")!.status, "running");

    assertEquals((await power("sim-plan", false)).body, { ok: true, on: false });
    const off = (await told()).drivers.find((d) => d.id === "sim-plan")!;
    assertEquals([off.off, off.status, off.mode], [true, "stopped", "act"]);
    // What it offered goes with it: its values, and the people it knew.
    assertEquals(hub.hosts.get("sim-plan")!.state.size, 0);
    assertEquals((await told()).found, []);
    // The other device is untouched.
    assertEquals(hub.hosts.get("sim-console")!.status, "running");
    assertEquals(ofType(hub, "skillfully.plugin.off").map((e) => [e.subject, e.actor]), [[
      "sim-plan",
      hub.owner.id,
    ]]);
    // Turning off what is off changes nothing and is not written down again.
    assert((await power("sim-plan", false)).body.ok);
    assertEquals(ofType(hub, "skillfully.plugin.off").length, 1);

    // Nothing that would start it does: not its settings being saved, and not the hub starting again.
    await hub.devices.setSettings("sim-plan", {}, [], { actor: hub.owner.id, via: "admin" });
    assertEquals(hub.hosts.get("sim-plan")!.status, "stopped");
    await hub.stop();
    again = await startHub({ dbPath, plugins: [{ dir: SIM }, { dir: PLAN }] });
    assertEquals(again.hosts.get("sim-plan")!.status, "stopped");
    assertEquals(again.devices.off("sim-plan"), true);
    assertEquals(again.devices.off("sim-console"), false);

    // On again, it is as it was: the same mode, and its values and people are back.
    await again.devices.setPower("sim-plan", true, { actor: hub.owner.id, via: "admin" });
    const back = await plan(again);
    assertEquals(back.mode, "act");
    await until("it has said what it holds", () => back.state.size > 0);
    assertEquals(again.devices.record("sim-plan").off, undefined);
    assertEquals(ofType(again, "skillfully.plugin.on").length, 1);
    await until("its people are known again", () => again!.links.offered().length > 0);
  } finally {
    await (again ?? hub).stop();
    await Deno.remove(dbPath).catch(() => {});
  }
});
