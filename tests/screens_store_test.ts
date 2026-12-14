// A screen added to a hub: from the store or from a package file, replaced by a newer one, and taken away.

import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { readPackage } from "../core/packages.ts";
import { screenChange } from "../core/screens_added.ts";
import { newKey, sign } from "../core/signing.ts";
import type { ScreenManifest } from "../contract/types.ts";
import { assert, assertEquals } from "./assert.ts";
import { startHub } from "../core/hub.ts";
import {
  addingHub,
  CONTROLS,
  gzipped,
  type Member,
  OWNER_PIN,
  Phone,
  SIM,
  tar,
  type TestHub,
} from "./helpers.ts";

const PAGE = (words: string) =>
  `<!doctype html><meta charset="utf-8"><title>Wall</title><p>${words}</p><script>parent.postMessage({ type: "ready" }, "*")</script>`;

/** A screen as a package: its files under one top folder, the way the store packs one. */
async function packedScreen(
  o: {
    id?: string;
    version?: string;
    uses?: Record<string, string>;
    watch?: Record<string, unknown>;
    abilities?: unknown[];
    page?: string;
    entry?: string;
    more?: Record<string, string>;
  } = {},
): Promise<Uint8Array> {
  const id = o.id ?? "meter-wall";
  return await gzipped(tar({
    [`${id}/plugin.json`]: JSON.stringify({
      kind: "screen",
      id,
      name: "Meter wall",
      description: "Every input's meter on one page.",
      version: o.version ?? "1.0.0",
      license: "MIT",
      contract: "1",
      entry: o.entry ?? "index.html",
      uses: o.uses ?? { any: "read", documents: "write" },
      abilities: o.abilities ?? [{
        id: "watch",
        title: "See the meters",
        description: "See every meter of the devices this screen has been given.",
        allows: o.watch ?? { any: "read", documents: "write" },
      }],
      roles: [{ name: "Watcher", abilities: ["watch"] }],
    }),
    [`${id}/index.html`]: o.page ?? PAGE("One."),
    ...Object.fromEntries(Object.entries(o.more ?? {}).map(([path, text]) => [`${id}/${path}`, text])),
  }));
}
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const KEY = await newKey();
/** A store on this computer that lists one screen, and no devices or skills. */
async function screenStore(first: { bytes: Uint8Array; commit: string; version: string }) {
  let served = { list: new Uint8Array(), signature: "", bytes: first.bytes };
  let made = Date.now();
  const publish = async (now: { bytes: Uint8Array; commit: string; version: string }) => {
    made += 1000;
    const list = new TextEncoder().encode(JSON.stringify({
      format: 1,
      generated: new Date(made).toISOString(),
      modules: [],
      skills: [],
      screens: [{
        id: "meter-wall",
        name: "Meter wall",
        description: "Every input's meter on one page.",
        version: now.version,
        license: "MIT",
        section: "skillfully",
        source: { repo: "https://github.com/wingsixaudio/skillfully-plugins", commit: now.commit },
        recipe: 1,
        // Whatever a list says a screen may reach, a screen reaches nothing on the network.
        network: ["lan"],
        settings: {},
        tested: "starts",
        package: { path: "packages/screen.tgz", sha256: sha(now.bytes), bytes: now.bytes.length },
      }],
      advise: [],
    }));
    served = { list, signature: await sign(list, [KEY.privateKey]), bytes: now.bytes };
  };
  await publish(first);
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/index.json") return new Response(served.list as BodyInit);
    if (path === "/index.json.sig") return new Response(served.signature);
    if (path === "/packages/screen.tgz") return new Response(served.bytes as BodyInit);
    return new Response("not found", { status: 404 });
  });
  return { url: `http://127.0.0.1:${server.addr.port}/index.json`, publish, close: () => server.shutdown() };
}
const A = "a".repeat(40), B = "b".repeat(40);
type Shown = { plugin: string; from: string; version: string; update?: unknown; connections: string[] };
const shown = (all: { offered: Shown[] }, id = "meter-wall") => all.offered.find((o) => o.plugin === id);

Deno.test("a screen is read from its package, and what is wrong with one is said", async () => {
  const pkg = await readPackage(
    await packedScreen({ more: { "art/logo.svg": "<svg/>", "README.md": "Hi." } }),
  );
  assertEquals([pkg.kind, pkg.about.id, pkg.about.name, pkg.about.version, pkg.about.license], [
    "screen",
    "meter-wall",
    "Meter wall",
    "1.0.0",
    "MIT",
  ]);
  assertEquals(pkg.files.map((f) => f.path).sort(), ["README.md", "art/logo.svg", "index.html"]);
  const refused = async (o: Parameters<typeof packedScreen>[0]) =>
    await readPackage(await packedScreen(o)).then(() => "", (e) => (e as Error).message);
  // A screen is pages for a browser. Anything a computer could be told to run is not a screen's to hold,
  // and neither is a kind of file the hub would never serve.
  for (const path of ["run.sh", "tool.ts", "bin/helper", "native.node", "page.php", "movie.mp4"]) {
    assert(
      /a screen is pages for a browser, and this one holds something else/.test(
        await refused({ more: { [path]: "x" } }),
      ),
      path,
    );
  }
  assert(/a file in it is too large/.test(await refused({ more: { "big.js": "x".repeat(2_000_001) } })));
  assert(/it is a screen with no start\.html/.test(await refused({ entry: "start.html" })));
  assert(
    /400 files at most/.test(
      await refused({ more: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`n${i}.js`, "x"])) }),
    ),
  );
  // What it says it can use has to be something this hub knows.
  assert(/plugin\.json is not one this hub accepts/.test(await refused({ abilities: [{ id: "x" }] })));
});

Deno.test("what a newer version of a screen could do that the one here cannot is worked out", () => {
  const ability = (id: string, allows: Record<string, unknown>) => ({ id, title: id, allows });
  const was = {
    uses: { console: "read", log: "read" },
    abilities: [ability("watch", { console: "read" }), ability("old", { log: "read" })],
  } as unknown as ScreenManifest;
  const now = {
    uses: { console: "write", agent: "read" },
    abilities: [
      ability("watch", { console: "write" }),
      ability("ask", { agent: "read" }),
    ],
  } as unknown as ScreenManifest;
  assertEquals(screenChange(was, now), {
    usesMore: [{ name: "console", access: "write" }, { name: "agent", access: "read" }],
    usesLess: ["log"],
    abilitiesMore: [{ id: "watch", title: "watch" }],
    abilitiesLess: [],
    abilitiesAdded: [{ id: "ask", title: "ask" }],
    abilitiesRemoved: [{ id: "old", title: "old" }],
  });
  // The same abilities described in other words are the same abilities.
  const reworded = { ...was, abilities: was.abilities.map((a) => ({ ...a, title: "Other words" })) };
  const none = screenChange(was, reworded as ScreenManifest);
  assertEquals([none.usesMore, none.abilitiesMore, none.abilitiesLess, none.abilitiesAdded], [
    [],
    [],
    [],
    [],
  ]);
  // All of something where it was only the values named is more. Fewer of the values named is less.
  const keyed = (keys: string[]) =>
    ({
      uses: { console: "write" },
      abilities: [ability("mix", { console: { access: "write", keys } })],
    }) as unknown as ScreenManifest;
  const whole = {
    uses: { console: "write" },
    abilities: [ability("mix", { console: "write" })],
  } as unknown as ScreenManifest;
  assertEquals(screenChange(keyed(["input/*/fader"]), whole).abilitiesMore.length, 1);
  assertEquals(
    screenChange(keyed(["input/*/fader"]), keyed(["input/*/fader", "input/*/mute"])).abilitiesMore.length,
    1,
  );
  const less = screenChange(keyed(["input/*/fader", "input/*/mute"]), keyed(["input/*/fader"]));
  assertEquals([less.abilitiesMore.length, less.abilitiesLess.length], [0, 1]);
  assertEquals(screenChange(whole, keyed(["input/*/fader"])).abilitiesLess.length, 1);
});

Deno.test("a screen is added from the store, opened, replaced by a newer one and removed", async () => {
  const v1 = await packedScreen();
  // The newer one can also change things, and its one ability now allows that.
  const v2 = await packedScreen({
    version: "1.1.0",
    page: PAGE("Two."),
    uses: { any: "write", documents: "write" },
    watch: { any: "write", documents: "write" },
  });
  const store = await screenStore({ bytes: v1, commit: A, version: "1.0.0" });
  const h = await addingHub(store.url, [KEY.publicKey]);
  const sure = { confirm: OWNER_PIN };
  const { hub } = h;
  try {
    // The store's screens are listed apart from its devices and its skills.
    assertEquals((await h.get("/admin/api/store")).body.modules, []);
    assertEquals((await h.get("/admin/api/store/skills")).body.skills, []);
    const shelf = (await h.get("/admin/api/store/screens")).body;
    assertEquals([shelf.on, shelf.signed, shelf.screens.length], [true, true, 1]);
    assertEquals(
      [shelf.screens[0].id, shelf.screens[0].name, shelf.screens[0].version, shelf.screens[0].here],
      ["meter-wall", "Meter wall", "1.0.0", false],
    );
    assertEquals((await h.all()).screensCan, { add: true, store: true });

    // Choosing it downloads it and shows what it is, what it can ever use and what it offers a role.
    const got = (await h.post("/admin/api/store/fetch", { id: "meter-wall", screen: true })).body;
    assert(got.ok, JSON.stringify(got));
    assertEquals([got.kind, got.upload, got.here, got.replaces], ["screen", sha(v1), false, undefined]);
    assertEquals(got.uses, [
      "Any device: read only",
      "Documents it keeps on the hub: read and change",
    ]);
    assertEquals(got.abilities, [{
      id: "watch",
      title: "See the meters",
      description: "See every meter of the devices this screen has been given.",
    }]);
    assertEquals(hub.screens.has("meter-wall"), false);
    // It is not a device or a skill, and asking for it as one finds nothing.
    assertEquals((await h.post("/admin/api/store/fetch", { id: "meter-wall" })).status, 400);
    assertEquals((await h.post("/admin/api/store/fetch", { id: "meter-wall", skill: true })).status, 400);

    // Kept only when a superuser says who they are.
    assertEquals((await h.post("/admin/api/module/add", { upload: got.upload })).status, 400);
    const added = (await h.post("/admin/api/module/add", { upload: got.upload, ...sure })).body;
    assertEquals(added, {
      ok: true,
      kind: "screen",
      id: "meter-wall",
      name: "Meter wall",
      version: "1.0.0",
      replaced: false,
      // Nothing was chosen for it, so nothing was given.
      devices: 0,
      roles: [],
    });
    const dir = `${h.dataDir}/plugins/meter-wall`;
    assertEquals((await fs.readdir(dir)).sort(), ["index.html", "plugin.json"]);
    let wall = shown(await h.all())!;
    assertEquals([wall.from, wall.version, wall.update, wall.connections], ["store", "1.0.0", undefined, []]);
    assertEquals(shown(await h.all(), "controls")!.from, "hub");
    // It was kept as a screen: nothing was started.
    assertEquals([hub.hosts.size, hub.skills.size], [0, 0]);

    // Its pages are served like any screen's, shut in the same way. Its manifest is not.
    const page = await fetch(`http://127.0.0.1:${hub.port}/screens/meter-wall/index.html`);
    assert((await page.text()).includes("<p>One.</p>"));
    assert(/connect-src 'none'/.test(page.headers.get("content-security-policy") ?? ""));
    const manifest = await fetch(`http://127.0.0.1:${hub.port}/screens/meter-wall/plugin.json`);
    await manifest.body?.cancel();
    assertEquals(manifest.status, 404);

    // Adding it gave nobody anything. A superuser can open it. Anyone else can once a role allows it.
    const owner = hub.accounts.person(h.owner.id)!;
    assertEquals(hub.screening.of(owner).map((m) => m.id).sort(), ["controls", "meter-wall"]);
    const made = hub.accounts.addPerson(h.owner.id, "Sam");
    assert(made.ok);
    assertEquals(hub.screening.of(hub.accounts.person(made.person.id)!), []);
    const role = hub.accounts.saveRole(
      h.owner.id,
      { name: "Watcher", grants: { "meter-wall": ["watch"] }, home: "meter-wall" },
      (plugin, ability) => hub.screening.abilityExists(plugin, ability),
    );
    assert(role.ok);
    assert(hub.accounts.setRoles(h.owner.id, made.person.id, [role.role.id]).ok);
    assertEquals(hub.screening.of(hub.accounts.person(made.person.id)!).map((m) => m.id), ["meter-wall"]);
    // A person's page is told which version it is showing, and keeps a document with it.
    const me = { id: h.owner.id, token: h.owner.token } as Member;
    const phone = await Phone.connect(hub as unknown as TestHub, me, "meter-wall");
    for (let i = 0; i < 100 && !phone.hello; i++) await new Promise((r) => setTimeout(r, 10));
    assertEquals([phone.hello.screen, phone.hello.version], ["meter-wall", "1.0.0"]);
    assertEquals((await phone.putDoc("layout", { rows: 4 })).ok, true);
    // Something decided for it that the next version will not be able to use.
    hub.approvals.set(h.owner.id, "meter-wall", ["a-device-that-is-gone"]);

    // Twice is refused: what the store lists is what is here.
    const again = (await h.post("/admin/api/store/fetch", { id: "meter-wall", screen: true })).body;
    assertEquals([again.here, again.replaces.version, again.replaces.change.further], [true, "1.0.0", false]);
    assertEquals(
      (await h.post("/admin/api/screen/newer", { id: "meter-wall", ...sure })).body.message,
      "Already up to date.",
    );

    // The store has a newer one. The hub says so, and before it takes the older one's place a superuser is
    // shown what it could do that the one here cannot.
    await store.publish({ bytes: v2, commit: B, version: "1.1.0" });
    hub.store.forget();
    await hub.store.list();
    wall = shown(await h.all())!;
    assertEquals(wall.update, { version: "1.1.0" });
    const newer = (await h.post("/admin/api/screen/newer", { id: "meter-wall" })).body;
    assert(newer.ok, JSON.stringify(newer));
    assertEquals([newer.upload, newer.here, newer.replaces.version], [sha(v2), true, "1.0.0"]);
    assertEquals(newer.replaces.change, {
      usesMore: ["Any device: read and change"],
      abilitiesMore: ["See the meters"],
      abilitiesLess: [],
      abilitiesAdded: [],
      abilitiesRemoved: [],
      further: true,
    });
    // Looking replaced nothing.
    assert((await fs.readFile(`${dir}/index.html`, "utf8")).includes("One."));
    assertEquals((await h.post("/admin/api/module/add", { upload: newer.upload })).status, 400);
    const updated = (await h.post("/admin/api/module/add", { upload: newer.upload, ...sure })).body;
    assertEquals([updated.ok, updated.version, updated.replaced], [true, "1.1.0", true]);
    assert((await fs.readFile(`${dir}/index.html`, "utf8")).includes("Two."));
    wall = shown(await h.all())!;
    assertEquals([wall.version, wall.update, wall.from], ["1.1.0", undefined, "store"]);
    // Whoever had it open was sent back for the new one, and is told which that is.
    for (let i = 0; i < 100 && phone.closed === null; i++) await new Promise((r) => setTimeout(r, 10));
    assertEquals(phone.closed, 4403);
    const back = await Phone.connect(hub as unknown as TestHub, me, "meter-wall");
    for (let i = 0; i < 100 && !back.hello; i++) await new Promise((r) => setTimeout(r, 10));
    assertEquals(back.hello.version, "1.1.0");
    // The role and the document are as they were. The device it could no longer use is no longer its.
    assertEquals(hub.accounts.roles().find((r) => r.id === role.role.id)!.grants, {
      "meter-wall": ["watch"],
    });
    assertEquals((await hub.documents.list("meter-wall")).map((d) => d.id), ["layout"]);
    assertEquals(hub.approvals.of("meter-wall"), []);
    await back.close();

    // Taken away: its pages, where it came from, its devices, and what any role allowed on it. What people
    // kept with it stays.
    hub.approvals.set(h.owner.id, "meter-wall", ["something"]);
    assertEquals((await h.post("/admin/api/screen/remove", { id: "meter-wall" })).status, 400);
    assertEquals((await h.post("/admin/api/screen/remove", { id: "meter-wall", ...sure })).body, {
      ok: true,
      roles: 1,
    });
    assertEquals([hub.screens.has("meter-wall"), await fs.stat(dir).catch(() => null)], [false, null]);
    assertEquals(hub.screensAdded.origin("meter-wall"), undefined);
    assertEquals(hub.approvals.of("meter-wall"), []);
    const after = hub.accounts.roles().find((r) => r.id === role.role.id)!;
    assertEquals([after.grants, after.home ?? null], [{}, null]);
    assertEquals(hub.screening.of(hub.accounts.person(made.person.id)!), []);
    assertEquals((await hub.documents.list("meter-wall")).map((d) => d.id), ["layout"]);
    const gone = await fetch(`http://127.0.0.1:${hub.port}/screens/meter-wall/index.html`);
    await gone.body?.cancel();
    assertEquals(gone.status, 404);
    assertEquals((await h.post("/admin/api/screen/remove", { id: "meter-wall", ...sure })).status, 404);
    // One that came with the hub is not removed from here.
    const builtIn = await h.post("/admin/api/screen/remove", { id: "controls", ...sure });
    assert(builtIn.status === 400 && /included with Skillfully/.test(builtIn.body.message));

    // On the record, as what it is, with what it can use, and that the newer one could do more.
    const said = hub.log.read({ limit: 400 }).filter((e) => /plugin\.(added|updated|removed)/.test(e.type));
    assertEquals(said.map((e) => [e.type.slice(18), e.subject, e.data.kind, e.actor]), [
      ["added", "meter-wall", "screen", h.owner.id],
      ["updated", "meter-wall", "screen", h.owner.id],
      ["removed", "meter-wall", "screen", h.owner.id],
    ]);
    assertEquals([said[0].data.version, said[0].data.sha256, said[0].data.uses], ["1.0.0", sha(v1), {
      any: "read",
      documents: "write",
    }]);
    assertEquals(said[1].data.to, { version: "1.1.0", sha256: sha(v2) });
    assertEquals((said[1].data.reachesFurther as { usesMore: unknown }).usesMore, [{
      name: "any",
      access: "write",
    }]);
    const lines = (await h.get("/admin/api/log?kind=devices")).body.lines.filter((x: { title: string }) =>
      /^Screen /.test(x.title)
    );
    assertEquals(lines.map((x: { title: string; about: string }) => [x.title, x.about]), [
      ["Screen removed", "Meter wall"],
      ["Screen updated", "Meter wall"],
      ["Screen added", "Meter wall"],
    ]);
  } finally {
    await h.close();
    await store.close();
  }
});

Deno.test("a screen is added from a package file, replaced from one, and one that came with the hub is not", async () => {
  const h = await addingHub();
  const sure = { confirm: OWNER_PIN };
  try {
    // What would stop a screen being kept is said when it is looked at, before anyone is asked for a yes.
    const odd = await h.send(await packedScreen({ uses: { console: "read" } }));
    assert(
      odd.status === 400 && /allows "any", which the screen does not list under uses/.test(odd.body.message),
    );
    const strange = await h.send(
      await packedScreen({ uses: { teleporter: "read" }, watch: { teleporter: "read" } }),
    );
    assert(strange.status === 400 && /which this hub has no definition for/.test(strange.body.message));
    const all = { console: "write", log: "read", agent: "write" };
    const looked = (await h.send(await packedScreen({ uses: all, watch: all }))).body;
    assert(looked.ok, JSON.stringify(looked));
    assertEquals([looked.kind, looked.store, looked.here], ["screen", undefined, false]);
    assertEquals(looked.uses, [
      "Soundboard: read and change",
      "The log: read only",
      "The agent: ask it, and have it make changes",
    ]);
    const added = (await h.post("/admin/api/module/add", { upload: looked.upload, ...sure })).body;
    assert(added.ok, JSON.stringify(added));
    const wall = shown(await h.all())!;
    assertEquals([wall.from, wall.update], ["file", undefined]);
    // One from a file has no store to be replaced from. Another file replaces it.
    const no = await h.post("/admin/api/screen/newer", { id: "meter-wall", ...sure });
    assert(no.status === 400 && /not installed from the store/.test(no.body.message));
    const fewer = { console: "write", log: "read" };
    const next = (await h.send(await packedScreen({ version: "2.0.0", uses: fewer, watch: fewer }))).body;
    assertEquals([next.here, next.replaces.version, next.replaces.change.further], [true, "1.0.0", false]);
    const replaced = (await h.post("/admin/api/module/add", { upload: next.upload, ...sure })).body;
    assertEquals([replaced.ok, replaced.version, replaced.replaced], [true, "2.0.0", true]);
    assertEquals(shown(await h.all())!.version, "2.0.0");

    // A package under the name of a screen that came with the hub replaces nothing.
    const fake = (await h.send(await packedScreen({ id: "controls" }))).body;
    assertEquals([fake.ok, fake.here, fake.builtIn], [true, true, true]);
    const refused = await h.post("/admin/api/module/add", { upload: fake.upload, ...sure });
    assert(refused.status === 400 && /included with Skillfully/.test(refused.body.message));
    assertEquals(h.hub.screens.get("controls")!.manifest.name, "Controls");
  } finally {
    await h.close();
  }
});

Deno.test("what a screen is given can be chosen as it is added: its devices, and which roles may use it", async () => {
  const h = await addingHub(undefined, undefined, [{ dir: SIM }]);
  const sure = { confirm: OWNER_PIN };
  const { hub } = h;
  try {
    const exists = (plugin: string, ability: string) => hub.screening.abilityExists(plugin, ability);
    const tech = hub.accounts.saveRole(
      h.owner.id,
      { name: "Technician", grants: { controls: ["watch"] } },
      exists,
    );
    const hand = hub.accounts.saveRole(h.owner.id, { name: "watcher", grants: {} }, exists);
    assert(tech.ok && hand.ok);
    const looked = (await h.send(await packedScreen())).body;
    // Looking says what could be chosen: the devices it could use, and the roles it suggests, with whether
    // a role of that name is already here, whatever its capitals.
    assertEquals(looked.setup, {
      // The board, and the hub's own device, which holds the values a team keeps on the hub itself.
      devices: [{ id: "sim-console", name: "Simulated board" }, { id: "hub", name: "Hub" }],
      suggested: [{ name: "Watcher", abilities: ["watch"], home: false, exists: true }],
    });
    // A choice there is not, of any kind, and nothing is kept: not the screen, and none of the rest.
    const add = (setup: unknown) =>
      h.post("/admin/api/module/add", { upload: looked.upload, setup, ...sure });
    for (
      const [setup, why] of [
        [{ devices: ["no-such-device"] }, /does not support one of the selected devices/],
        [{ devices: ["sim-console"], grants: { "r_nobody": ["watch"] } }, /Role not found/],
        [{ grants: { superuser: ["watch"] } }, /Role not found/],
        [{ grants: { [tech.role.id]: ["operate"] } }, /does not offer one of those abilities/],
        [{ create: ["Owner of everything"] }, /does not suggest that role/],
      ] as [unknown, RegExp][]
    ) {
      const no = await add(setup);
      assert(no.status === 400 && why.test(no.body.message), JSON.stringify(no.body));
    }
    assertEquals([hub.screens.has("meter-wall"), hub.approvals.of("meter-wall")], [false, []]);
    // Without saying who they are, nothing is chosen either.
    assertEquals(
      (await h.post("/admin/api/module/add", { upload: looked.upload, setup: { devices: ["sim-console"] } }))
        .status,
      400,
    );
    assertEquals(hub.screens.has("meter-wall"), false);

    // Chosen: the board, an ability for a role that is here, and the role the screen suggests.
    const added = (await add({
      devices: ["sim-console"],
      grants: { [tech.role.id]: ["watch"] },
      create: ["Watcher"],
    })).body;
    assertEquals([added.ok, added.devices, added.roles], [true, 1, ["Technician", "watcher"]]);
    assertEquals(hub.approvals.of("meter-wall"), ["sim-console"]);
    const roles = hub.accounts.roles();
    // What a role already allowed is kept, and the suggested role was not made twice.
    assertEquals(roles.find((r) => r.id === tech.role.id)!.grants, {
      controls: ["watch"],
      "meter-wall": ["watch"],
    });
    assertEquals(roles.find((r) => r.id === hand.role.id)!.grants, { "meter-wall": ["watch"] });
    assertEquals(roles.length, 2);
    // Someone with that role can open it at once, and is told of the board it was given.
    const made = hub.accounts.addPerson(h.owner.id, "Sam");
    assert(made.ok && hub.accounts.setRoles(h.owner.id, made.person.id, [hand.role.id]).ok);
    assertEquals(hub.screening.of(hub.accounts.person(made.person.id)!).map((m) => m.id), ["meter-wall"]);
    // Each choice is on the record as the thing it is, by the superuser who made it.
    const said = hub.log.read({ limit: 400 }).filter((e) =>
      e.subject === "meter-wall" || (e.type === "skillfully.role.saved" && e.actor === h.owner.id)
    );
    assert(said.some((e) => e.type === "skillfully.screen.connections" && e.actor === h.owner.id));
    assert(said.filter((e) => e.type === "skillfully.role.saved").length >= 4);

    // A screen with a role to suggest that is not here: it is made, and can be where its people land.
    await hub.screensAdded.remove("meter-wall", { actor: h.owner.id });
    const again = (await h.send(await packedScreen({ id: "other-wall" }))).body;
    assertEquals(again.setup.suggested, [{
      name: "Watcher",
      abilities: ["watch"],
      home: false,
      exists: true,
    }]);
    assert(hub.accounts.deleteRole(h.owner.id, hand.role.id).ok);
    const fresh = (await h.send(await packedScreen({ id: "other-wall" }))).body;
    assertEquals(fresh.setup.suggested[0].exists, false);
    const second = (await h.post("/admin/api/module/add", {
      upload: fresh.upload,
      setup: { create: ["Watcher"] },
      ...sure,
    })).body;
    assertEquals([second.ok, second.devices, second.roles], [true, 0, ["Watcher"]]);
    assertEquals(hub.accounts.roles().find((r) => r.name === "Watcher")!.grants, { "other-wall": ["watch"] });
    // Nothing chosen is nothing given, as before.
    const bare = (await h.send(await packedScreen({ id: "bare-wall" }))).body;
    const third = (await h.post("/admin/api/module/add", { upload: bare.upload, ...sure })).body;
    assertEquals([third.ok, third.devices, third.roles, hub.approvals.of("bare-wall")], [true, 0, [], []]);
  } finally {
    await h.close();
  }
});

Deno.test("an added screen is there after the hub starts again, and starts with nothing decided for it", async () => {
  const dataDir = await Deno.makeTempDir({ prefix: "skillfully-data-" });
  const who = { actor: "p_test", via: "test" };
  const start = (more: string[] = []) =>
    startHub({
      dbPath: `${dataDir}/hub.db`,
      plugins: [{ dir: CONTROLS }, ...more.map((dir) => ({ dir }))],
      dataDir,
    });
  let hub = await start();
  try {
    const pkg = await readPackage(await packedScreen());
    const origin = { from: "file" as const, sha256: pkg.sha256, added: new Date().toISOString() };
    // Something was once decided for a screen of this name. One added now does not inherit it.
    hub.approvals.set("p_test", "meter-wall", ["left-over"]);
    const role = hub.accounts.saveRole(
      "p_test",
      { name: "Old", grants: { "meter-wall": ["watch"] } },
      () => true,
    );
    assert(role.ok);
    await hub.screensAdded.add(pkg, origin, () => false, who);
    assertEquals([...hub.screens.keys()].sort(), ["controls", "meter-wall"]);
    assertEquals(hub.approvals.of("meter-wall"), []);
    assertEquals(hub.accounts.roles().find((r) => r.id === role.role.id)!.grants, {});
    // A package that is not this screen replaces nothing, and neither does anything touch a built-in one.
    const other = await readPackage(await packedScreen({ id: "another-wall" }));
    const no = (p: Promise<unknown>) => p.then(() => "", (e) => String(e.message));
    assert(/not this screen/.test(await no(hub.screensAdded.update("meter-wall", other, origin, who))));
    assert(/came with the hub/.test(await no(hub.screensAdded.update("controls", pkg, origin, who))));
    assert(/came with the hub/.test(await no(hub.screensAdded.remove("controls", who))));
    assert(/already has that screen/.test(await no(hub.screensAdded.add(pkg, origin, () => false, who))));
    assert(/something else on this hub/.test(await no(hub.screensAdded.add(other, origin, () => true, who))));
    await hub.stop();

    // Started again the way the hub's own program starts it: with the folders under its data as plugins.
    hub = await start([`${dataDir}/plugins/meter-wall`]);
    assertEquals([...hub.screens.keys()].sort(), ["controls", "meter-wall"]);
    assertEquals(hub.screensAdded.origin("meter-wall")?.from, "file");
    assertEquals(hub.screensAdded.origin("controls"), undefined);
    await hub.screensAdded.remove("meter-wall", who);
    assertEquals([...hub.screens.keys()], ["controls"]);
  } finally {
    await hub.stop();
    await Deno.remove(dataDir, { recursive: true }).catch(() => {});
  }
});
