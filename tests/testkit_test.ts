// The kit a plugin's own tests are written with, used the way a test outside this repository uses it:
// nothing is imported here but the kit.

import {
  ajv,
  assert,
  assertEquals,
  board,
  claimedHub,
  definitions,
  gzipped,
  ofType,
  OWNER_PIN,
  Phone,
  repacked,
  SIM_CONSOLE,
  SIM_PLAN,
  SIM_SWITCH,
  tar,
  until,
} from "../testkit/mod.ts";

const LEVEL = "console/input/1/bus/1/level";
const PAGE =
  '<!doctype html><meta charset="utf-8"><title>Wall</title><script>parent.postMessage({ type: "ready" }, "*")</script>';

/** A screen written for the test: a folder like the one a plugin's author is working in. */
async function wall(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-kit-" });
  await Deno.mkdir(`${dir}/wall`);
  await Deno.writeTextFile(
    `${dir}/wall/plugin.json`,
    JSON.stringify({
      kind: "screen",
      id: "wall",
      name: "Wall",
      version: "1.0.0",
      contract: "1",
      entry: "index.html",
      uses: { console: "write" },
      abilities: [
        { id: "watch", title: "See levels", description: "See every level.", allows: { console: "read" } },
        {
          id: "own",
          title: "Set my own level",
          description: "Set input 1 into my own bus.",
          allows: { console: { access: "write", keys: ["input/1/bus/{ears}/level"] } },
        },
      ],
    }),
  );
  await Deno.writeTextFile(`${dir}/wall/index.html`, PAGE);
  return `${dir}/wall`;
}

Deno.test("a plugin's test starts a hub, makes people with roles, and plays a phone with the screen open", async () => {
  const dir = await wall();
  const hub = await claimedHub([{ dir: SIM_CONSOLE, mode: "act" }, { dir: SIM_SWITCH }, { dir }]);
  try {
    // The screen was given the device it can use, and not the one it cannot.
    assertEquals(hub.approvals.of("wall"), ["sim-console"]);
    assertEquals(board(hub).id, "sim-console");

    const watcher = hub.role("Watcher", { wall: ["watch"] });
    const player = hub.role("Player", { wall: ["watch", "own"] }, "wall");
    const sam = await hub.member("Sam", { roles: [watcher] });
    const lee = await hub.member("Lee", { roles: [player], slots: { ears: 1 } });

    const looks = await Phone.connect(hub, sam, "wall");
    const plays = await Phone.connect(hub, lee, "wall");
    await until("both are told the board", () => LEVEL in looks.state && LEVEL in plays.state);
    assertEquals([looks.hello.screen, looks.hello.version], ["wall", "1.0.0"]);

    // The hub holds each to what their role allows on this screen, whatever the page sends.
    const no = await looks.set(LEVEL, -8);
    assertEquals(no.ok, false);
    const yes = await plays.set(LEVEL, -8);
    assertEquals(yes.ok, true, JSON.stringify(yes));
    await until("the other phone sees the change", () => looks.state[LEVEL] === -8);
    const other = await plays.set("console/input/1/bus/2/level", -8);
    assertEquals(other.ok, false, "someone else's bus");
    // Each refusal is on the record, with who was refused.
    assertEquals(ofType(hub, "skillfully.command.rejected").map((e) => e.actor), [sam.id, lee.id]);

    // A hub says nothing at all to some things a person may not ask. The phone gives up, and says so.
    looks.patience = 300;
    const silence = await looks.log(5);
    assertEquals([silence.type, silence.ok, silence.unanswered], ["log", false, true]);
    // And something still asked when the phone is closed is let go, not left waiting.
    looks.patience = 60000;
    const left = looks.log(5);

    // A person's page and the hub's own API, as whoever is asked for.
    const notTheirs = await hub.get("/admin/api/all", sam);
    await notTheirs.body?.cancel();
    assertEquals(notTheirs.status, 403);
    const all = await (await hub.get("/admin/api/all")).json();
    assert(all.offered.some((o: { plugin: string }) => o.plugin === "wall"));
    const refused = await hub.post("/admin/api/screen/connections", { id: "wall", drivers: [] });
    assertEquals(refused.status, 400, "a superuser's own yes is still needed");
    const given = await hub.post("/admin/api/screen/connections", {
      id: "wall",
      drivers: [],
      confirm: OWNER_PIN,
    });
    assertEquals([given.status, hub.approvals.of("wall")], [200, []]);
    await looks.close();
    assertEquals((await left).unanswered, true);
    await plays.close();
  } finally {
    await hub.stop();
    await Deno.remove(dir.replace(/[\\/]wall$/, ""), { recursive: true });
  }
});

Deno.test("a role names only what a screen offers, and a hub can be left as one nobody has set up", async () => {
  const dir = await wall();
  const hub = await claimedHub([{ dir: SIM_CONSOLE }, { dir: SIM_PLAN }, { dir }], { approve: false });
  try {
    assertEquals(hub.approvals.of("wall"), []);
    let said = "";
    try {
      hub.role("Nobody", { wall: ["no-such-ability"] });
    } catch (err) {
      said = (err as Error).message;
    }
    assert(said.length > 0, "a role was made for an ability the screen does not have");
    // Someone with no role can open nothing.
    const sam = await hub.member("Sam");
    assertEquals(hub.screening.of(hub.accounts.person(sam.id)!), []);
  } finally {
    await hub.stop();
    await Deno.remove(dir.replace(/[\\/]wall$/, ""), { recursive: true });
  }
});

Deno.test("the kit brings the small things a test of a package or a document needs", async () => {
  const packed = await gzipped(tar({ "wall/plugin.json": "{}", "wall/index.html": PAGE }));
  const changed = await repacked(packed, (files) => (files["wall/index.html"] = "changed"));
  assert(changed.length > 0 && changed.length !== packed.length);
  const valid = ajv.compile({ type: "object", required: ["kind"], properties: { kind: { const: "wall" } } });
  assertEquals([valid({ kind: "wall" }), valid({ kind: "floor" })], [true, false]);
  // What each kind of device is, with no hub started: what a screen that draws any device is tested against.
  const defs = await definitions();
  assert(defs.console && defs.switch && defs.plan, Object.keys(defs).join(" "));
  assertEquals(defs.console.capability, "console");
  assert(defs.console.values.some((v) => v.key.includes("level")));
});

Deno.test("the kit stands by itself: it reaches into nothing that is only here for the hub's own tests", async () => {
  const text = await Deno.readTextFile(new URL("../testkit/mod.ts", import.meta.url));
  const from = [...text.matchAll(/^(?:import|export)[^\n]* from "([^"]+)";$/gm)].map((m) => m[1]);
  assert(from.length > 0);
  for (const f of from) {
    assert(/^node:|^\.\.\/(core|contract)\//.test(f), `the kit imports ${f}`);
  }
});
