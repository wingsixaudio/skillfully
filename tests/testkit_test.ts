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
  pretendModel,
  repacked,
  results,
  says,
  SIM_CONSOLE,
  SIM_PLAN,
  SIM_SWITCH,
  tar,
  until,
  uses,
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
        {
          id: "all",
          title: "Set anything",
          description: "Set anything on the board.",
          allows: { console: "write" },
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

Deno.test("a screen that talks to the agent is tested with a pretend model: what it says, what it asks, and the yes", async () => {
  // A screen for the agent, written for the test, and the wall beside it for the person's own reach.
  const dir = await wall();
  const talk = dir.replace(/wall$/, "talk");
  await Deno.mkdir(talk);
  await Deno.writeTextFile(
    `${talk}/plugin.json`,
    JSON.stringify({
      kind: "screen",
      id: "talk",
      name: "Talk",
      version: "1.0.0",
      contract: "1",
      entry: "index.html",
      uses: { agent: "write" },
      values: "asked",
      abilities: [
        { id: "ask", title: "Ask", description: "Ask the agent.", allows: { agent: "read" } },
        { id: "act", title: "Act", description: "Have the agent do things.", allows: { agent: "write" } },
      ],
    }),
  );
  await Deno.writeTextFile(`${talk}/index.html`, PAGE);
  // What the model answers, turn by turn: it asks for a change, then says what came of it.
  const model = pretendModel((sent, nth) =>
    nth === 1
      ? [says("I will ask."), uses("set_value", { device: "sim-console", value: LEVEL, to: -8 })]
      : [says(`Done: ${results(sent)[0].content}`)]
  );
  const hub = await claimedHub([{ dir: SIM_CONSOLE, mode: "act" }, { dir }, { dir: talk }], {
    engine: { againMs: 10 },
  });
  try {
    const player = hub.role("Player", { wall: ["watch", "own"], talk: ["ask", "act"] });
    // The agent may set anything on the board. It does for a person no more than both of them may.
    const robin = hub.agentWith(model, { roles: [hub.role("Operator", { wall: ["watch", "all"] })] });
    assert(hub.accounts.person(robin), "the agent is someone on the hub");
    const lee = await hub.member("Lee", { roles: [player], slots: { ears: 1 } });
    const phone = await Phone.connect(hub, lee, "talk");
    phone.ask("Bring input 1 up in my ears.");
    await until("it stops to ask", () => phone.ended.length === 1);
    assertEquals(phone.asked.length, 1, JSON.stringify(phone.ended.at(-1)).slice(0, 600));
    assertEquals(board(hub).state.get(LEVEL) === -8, false, "nothing is changed before the yes");
    phone.answer(true);
    await until("it finishes", () => phone.ended.length === 2);
    assertEquals(board(hub).state.get(LEVEL), -8);
    assert(phone.said.includes("I will ask.") && phone.said.includes("Done:"), phone.said);
    // What the model was sent can be read back: the person's words, and never the key's owner or their PIN.
    assert(model.sent[0].text.includes("Bring input 1 up in my ears."));
    assert(!model.sent.some((s) => s.text.includes(OWNER_PIN)));
    await phone.close();
  } finally {
    await hub.stop();
    await model.stop();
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
    assert(/^node:|^\.\.\/(core|contract)\/|^\.\/[a-z]+\.ts$/.test(f), `the kit imports ${f}`);
  }
});
