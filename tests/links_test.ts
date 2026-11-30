// A device can say that the rows of a list are about people. What that means is the hub's: each person a
// device knows can be added as an account, or linked to one the hub has. The account stays the hub's own,
// and nothing here is about any one kind of device.

import { assert, assertEquals } from "./assert.ts";
import { checkCapabilityDef } from "../contract/mod.ts";
import { Capabilities } from "../core/capabilities.ts";
import { FIXTURES, hubWith, ofType, ROOT, SIM, until } from "./helpers.ts";

const PLAN = `${ROOT}/plugins/sim-plan`;
const DIRECTORY = `${FIXTURES}/directory`;

const definition = (value: Record<string, unknown>) => ({
  capability: "sample",
  version: 1,
  title: "Sample",
  description: "",
  options: { type: "object" },
  values: [{ key: "things", title: "Things", writable: false, ...value }],
});
const text = (name: string) => ({ name, title: name, kind: "text", maxLength: 40 });

Deno.test("a list says which of its fields is the person and which their name", async () => {
  const list = {
    kind: "list",
    rows: 10,
    fields: [text("who"), text("called"), { name: "n", title: "N", kind: "number" }],
  };
  assert(checkCapabilityDef(definition({ ...list, people: { id: "who", name: "called" } })).ok);
  assert(!checkCapabilityDef(definition({ ...list, people: { id: "who" } })).ok, "no name");
  assert(
    !checkCapabilityDef(definition({ kind: "text", people: { id: "who", name: "called" } })).ok,
    "not a list",
  );

  // Which fields they are is checked when the definitions are read: both text, both in the list, not the same one.
  const dir = await Deno.makeTempDir();
  try {
    const refused = async (people: Record<string, string>) => {
      await Deno.writeTextFile(`${dir}/sample.json`, JSON.stringify(definition({ ...list, people })));
      return await Capabilities.load(dir).then(() => "", (e) => String(e.message));
    };
    assertEquals(await refused({ id: "who", name: "called" }), "");
    assert((await refused({ id: "nobody", name: "called" })).includes("no text field of that name"));
    assert((await refused({ id: "n", name: "called" })).includes("no text field of that name"));
    assert(
      (await refused({ id: "who", name: "who" })).includes("both who a person is and what they are called"),
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("each person a device knows can be added as an account or linked to one, and the account stays the hub's", async () => {
  const hub = await hubWith([{ dir: PLAN, mode: "act" }]);
  try {
    await hub.hosts.get("sim-plan")!.whenReady();
    const by = hub.owner.id;
    // Five people, though one of them is down for two things: a person is offered once.
    assertEquals(hub.links.offered().map((k) => [k.name, k.external, k.deviceName]), [
      ["Ada Okafor", "101", "Simulated plan"],
      ["Ben Ruiz", "102", "Simulated plan"],
      ["Chloe Tan", "103", "Simulated plan"],
      ["Dev Patel", "104", "Simulated plan"],
      ["Eli Stone", "105", "Simulated plan"],
    ]);

    // Add: an account by that name, and the link, as one step.
    const added = hub.links.add(by, "sim-plan", "101");
    assert(added.ok, JSON.stringify(added));
    assertEquals([added.person.name, added.person.kind, added.person.roles], ["Ada Okafor", "person", []]);
    assertEquals(hub.links.shown(added.person.id), [{
      device: "sim-plan",
      deviceName: "Simulated plan",
      listed: true,
    }]);
    assertEquals(hub.links.offered().length, 4, "she is no longer on offer");
    assertEquals(hub.links.add(by, "sim-plan", "101").ok, false, "and cannot be added twice");

    // Link: an account the hub already has. Nothing about the account changes.
    const ben = await hub.member("Benny", { slots: { ears: 4 } });
    const before = hub.accounts.person(ben.id);
    const linked = hub.links.link(by, ben.id, "sim-plan", "102");
    assert(linked.ok, JSON.stringify(linked));
    assertEquals(hub.accounts.person(ben.id), before);
    assertEquals(hub.links.offered().map((k) => k.name), ["Chloe Tan", "Dev Patel", "Eli Stone"]);

    // One account for one person on a device, and one person on a device for one account.
    const again = hub.links.link(by, ben.id, "sim-plan", "103");
    assert(
      !again.ok && again.message.includes("already linked to someone on Simulated plan"),
      JSON.stringify(again),
    );
    const sam = await hub.member("Sam");
    const taken = hub.links.link(by, sam.id, "sim-plan", "102");
    assert(!taken.ok && taken.message === "Ben Ruiz is already linked to an account.", JSON.stringify(taken));

    // A name the hub already has is not taken over. The superuser is told to link instead.
    await hub.member("Chloe Tan");
    const same = hub.links.add(by, "sim-plan", "103");
    assert(
      !same.ok && same.message === "There is already an account called Chloe Tan. Link it instead.",
      JSON.stringify(same),
    );

    // What is not there is said to be not there, and an agent's account is nobody a device knows.
    for (const [device, external] of [["sim-plan", "999"], ["nothing", "104"], [undefined, undefined]]) {
      assertEquals(hub.links.add(by, device, external).ok, false);
      assertEquals(hub.links.link(by, sam.id, device, external).ok, false);
    }
    const robin = hub.agent.make(by, "Robin");
    assert(robin.ok && !hub.links.link(by, robin.person.id, "sim-plan", "104").ok);

    // Unlink: the link goes, the account is as it was, and the person is on offer again.
    assert(hub.links.unlink(by, ben.id, "sim-plan").ok);
    assertEquals([hub.accounts.person(ben.id), hub.links.shown(ben.id)], [before, []]);
    assert(hub.links.offered().some((k) => k.external === "102"));
    assertEquals(hub.links.unlink(by, ben.id, "sim-plan").ok, false);

    // The log says who was linked and to which device, by their IDs. Never a name, nor what the device knows them by.
    const made = ofType(hub, "skillfully.person.linked");
    assertEquals(made.map((e) => [e.subject, e.actor, e.data]), [
      [added.person.id, by, { device: "sim-plan" }],
      [ben.id, by, { device: "sim-plan" }],
    ]);
    assertEquals(ofType(hub, "skillfully.person.unlinked").length, 1);
    assert(!JSON.stringify([...made, ...ofType(hub, "skillfully.person.unlinked")]).includes("Ruiz"));
  } finally {
    await hub.stop();
  }
});

Deno.test("any device that knows people offers them the same way, and a link outlives the device going quiet", async () => {
  const hub = await hubWith([{ dir: PLAN, mode: "act" }, { dir: DIRECTORY, mode: "act" }]);
  try {
    await hub.hosts.get("sim-plan")!.whenReady();
    await hub.hosts.get("directory")!.whenReady();
    const by = hub.owner.id;
    // A directory has no plan. It is offered from because its list says it is about people.
    const fromDirectory = hub.links.offered().filter((k) => k.device === "directory");
    assertEquals(fromDirectory.map((k) => [k.name, k.external]), [["Ada Okafor", "u1"], [
      "Gus Moreau",
      "u9",
    ]]);

    // The same person known to two devices: one account, a link to each.
    const ada = hub.links.add(by, "sim-plan", "101");
    assert(ada.ok);
    assert(hub.links.link(by, ada.person.id, "directory", "u1").ok);
    assertEquals(hub.links.shown(ada.person.id).map((l) => [l.deviceName, l.listed]), [
      ["Simulated plan", true],
      ["Staff directory (test fixture)", true],
    ]);
    // Adding her from the directory instead would have been refused by name, not made a second account.
    const gus = hub.links.add(by, "directory", "u9");
    assert(gus.ok && hub.accounts.people().filter((p) => p.name === "Gus Moreau").length === 1);

    // The device stops. What it knew is no longer on offer, and the link and the account are still there.
    await hub.hosts.get("directory")!.stop();
    assertEquals(hub.links.offered().filter((k) => k.device === "directory"), []);
    assertEquals(hub.links.shown(gus.person.id), [
      { device: "directory", deviceName: "Staff directory (test fixture)", listed: false },
    ]);
    assert(hub.accounts.person(gus.person.id));
  } finally {
    await hub.stop();
  }
});

Deno.test("a superuser's page is told who is on offer and who is linked, and adds and links through it", async () => {
  const hub = await hubWith([{ dir: PLAN, mode: "act" }]);
  try {
    await hub.hosts.get("sim-plan")!.whenReady();
    // deno-lint-ignore no-explicit-any
    const page = async (): Promise<any> => await (await hub.get("/admin/api/all")).json();
    const all = await page();
    assertEquals(all.found.length, 5);
    assertEquals(Object.keys(all.found[0]).sort(), ["device", "deviceName", "external", "name"]);

    const added = await hub.post("/admin/api/person/offered", { device: "sim-plan", external: "104" });
    assert(added.body.ok, JSON.stringify(added.body));
    const sam = await hub.member("Sam");
    assert(
      (await hub.post("/admin/api/person/link", { id: sam.id, device: "sim-plan", external: "105" })).body.ok,
    );
    const after = await page();
    assertEquals(after.found.map((f: { name: string }) => f.name), ["Ada Okafor", "Ben Ruiz", "Chloe Tan"]);
    const links = (name: string) => after.people.find((p: { name: string }) => p.name === name).links;
    assertEquals([links("Dev Patel"), links("Sam")], [
      [{ device: "sim-plan", deviceName: "Simulated plan", listed: true }],
      [{ device: "sim-plan", deviceName: "Simulated plan", listed: true }],
    ]);
    assert((await hub.post("/admin/api/person/unlink", { id: sam.id, device: "sim-plan" })).body.ok);
    assertEquals((await page()).found.length, 4);

    // Someone who is not a superuser is told nothing of it and can do none of it.
    const asSam = await hub.get("/admin/api/all", sam);
    const told = await asSam.json().catch(() => ({}));
    assert(told.found === undefined && told.people === undefined, JSON.stringify(told).slice(0, 200));
    const tried = await hub.post("/admin/api/person/offered", { device: "sim-plan", external: "101" }, sam);
    assert(!tried.body.ok && (await page()).found.length === 4, JSON.stringify(tried.body));
  } finally {
    await hub.stop();
  }
});

Deno.test("someone a device knows can be hidden, is listed as hidden, and can be shown again", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: PLAN, mode: "act" }]);
  type Told = {
    found: { name: string; external: string; device: string }[];
    hiddenFound: { name: string; external: string; device: string; deviceName: string; listed: boolean }[];
  };
  const told = async () => (await (await hub.get("/admin/api/all")).json()) as Told;
  const post = (what: string, body: unknown, as = hub.owner) =>
    hub.post(`/admin/api/person/${what}`, body, as);
  try {
    await until("the plan's people are known", () => hub.links.offered().length === 5);
    const ben = { device: "sim-plan", external: "102" };

    assertEquals((await post("hide", ben)).body, { ok: true, name: "Ben Ruiz" });
    const after = await told();
    assertEquals(after.found.map((f) => f.name), ["Ada Okafor", "Chloe Tan", "Dev Patel", "Eli Stone"]);
    assertEquals(after.hiddenFound, [{
      ...ben,
      deviceName: "Simulated plan",
      name: "Ben Ruiz",
      listed: true,
    }]);
    // Hiding twice is the same as once. Nobody who is not there, or not a superuser, hides anyone.
    assert((await post("hide", ben)).body.ok);
    assertEquals((await told()).hiddenFound.length, 1);
    for (const who of [{ device: "sim-plan", external: "999" }, { device: "no-such", external: "102" }, {}]) {
      assertEquals((await post("hide", who)).body.ok, false, JSON.stringify(who));
    }
    const sam = await hub.member("Sam");
    assert((await post("hide", { device: "sim-plan", external: "103" }, sam)).status >= 400);
    assertEquals((await told()).hiddenFound.length, 1);

    // Linking someone says they are wanted: added by the door that still knows them, they are hidden no more,
    // and with the link taken away again they are offered like anyone.
    assert((await post("offered", ben)).body.ok);
    assertEquals((await told()).hiddenFound, []);
    const account = hub.accounts.people().find((p) => p.name === "Ben Ruiz")!;
    assert((await post("unlink", { id: account.id, device: "sim-plan" })).body.ok);
    assert((await told()).found.some((f) => f.name === "Ben Ruiz"));
    assert((await post("hide", ben)).body.ok);

    // Someone linked to an account is not hidden: the link says more than hiding would.
    const ada = { device: "sim-plan", external: "101" };
    assert((await post("offered", ada)).body.ok);
    const linked = await post("hide", ada);
    assert(linked.body.ok === false && /linked to an account/.test(String(linked.body.message)));

    // The log says that someone was hidden, on which device and by whom. Not who.
    const noted = ofType(hub, "skillfully.person.hidden");
    assertEquals(noted.map((e) => [e.subject, e.actor, e.data]), [["sim-plan", hub.owner.id, {}], [
      "sim-plan",
      hub.owner.id,
      {},
    ]]);
    // Looked for in what an entry says, not in its id or its time: those are made of digits, and now and
    // then hold "102" by chance.
    const said = JSON.stringify(noted.map((e) => [e.type, e.subject, e.actor, e.via, e.data]));
    assert(!said.includes("Ben") && !said.includes("102"));

    // While the device is not running it lists nobody, and whoever was hidden is still named, for showing again.
    await hub.hosts.get("sim-plan")!.stop();
    assertEquals((await told()).hiddenFound.map((h) => [h.name, h.listed]), [["Ben Ruiz", false]]);
    assertEquals((await post("unhide", ben)).body, { ok: true, name: "Ben Ruiz" });
    assertEquals((await told()).hiddenFound, []);
    assertEquals((await post("unhide", ben)).body.ok, false);
    assertEquals(ofType(hub, "skillfully.person.shown").length, 1);
  } finally {
    await hub.stop();
  }
});
