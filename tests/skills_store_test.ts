// A skill added to a hub: from the store or from a package file, replaced by a newer one, and taken away.

import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { offered } from "../core/agent_skills.ts";
import { readPackage } from "../core/packages.ts";
import { newKey, sign } from "../core/signing.ts";
import { assert, assertEquals } from "./assert.ts";
import { startHub } from "../core/hub.ts";
import { addingHub, gzipped, OWNER_PIN, ROOT, tar } from "./helpers.ts";

/** A skill as a package: its files under one top folder, the way the store packs one. */
async function packedSkill(
  o: {
    id?: string;
    version?: string;
    uses?: Record<string, string>;
    body?: string;
    more?: Record<string, string>;
  } = {},
): Promise<Uint8Array> {
  const id = o.id ?? "before-a-service";
  return await gzipped(tar({
    [`${id}/plugin.json`]: JSON.stringify({
      kind: "skill",
      id,
      name: "Before a service",
      description: "A check to run before a service.",
      version: o.version ?? "1.0.0",
      license: "MIT",
      contract: "1",
      entry: "SKILL.md",
      uses: o.uses ?? {},
    }),
    [`${id}/SKILL.md`]:
      `---\nname: ${id}\ndescription: Use when asked to check things over before a service.\n---\n\n${
        o.body ?? "# Before a service\n\nLook at every device and say which is not ready.\n"
      }`,
    ...Object.fromEntries(Object.entries(o.more ?? {}).map(([path, text]) => [`${id}/${path}`, text])),
  }));
}
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const KEY = await newKey();
/** A store on this computer that lists skills, and no devices. */
async function skillStore(first: { bytes: Uint8Array; commit: string; version: string }) {
  let served = { list: new Uint8Array(), signature: "", bytes: first.bytes };
  let made = Date.now();
  const publish = async (
    now: { bytes: Uint8Array; commit: string; version: string },
    more: unknown[] = [],
  ) => {
    made += 1000;
    const list = new TextEncoder().encode(JSON.stringify({
      format: 1,
      generated: new Date(made).toISOString(),
      modules: [],
      skills: [{
        id: "before-a-service",
        name: "Before a service",
        description: "A check to run before a service.",
        version: now.version,
        license: "MIT",
        section: "skillfully",
        source: { repo: "https://github.com/wingsixaudio/skillfully-plugins", commit: now.commit },
        recipe: 1,
        // Whatever a list says a skill may reach, a skill reaches nothing.
        network: ["lan"],
        settings: {},
        tested: "starts",
        package: { path: "packages/skill.tgz", sha256: sha(now.bytes), bytes: now.bytes.length },
      }, ...more],
      advise: [],
    }));
    served = { list, signature: await sign(list, [KEY.privateKey]), bytes: now.bytes };
  };
  await publish(first);
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/index.json") return new Response(served.list as BodyInit);
    if (path === "/index.json.sig") return new Response(served.signature);
    if (path === "/packages/skill.tgz") return new Response(served.bytes as BodyInit);
    return new Response("not found", { status: 404 });
  });
  return { url: `http://127.0.0.1:${server.addr.port}/index.json`, publish, close: () => server.shutdown() };
}
const A = "a".repeat(40), B = "b".repeat(40);

Deno.test("a skill is read from its package, and what is wrong with one is said", async () => {
  const pkg = await readPackage(
    await packedSkill({ uses: { log: "read" }, more: { "notes/more.md": "More." } }),
  );
  assertEquals([pkg.kind, pkg.about.id, pkg.about.name, pkg.about.version, pkg.about.license], [
    "skill",
    "before-a-service",
    "Before a service",
    "1.0.0",
    "MIT",
  ]);
  assertEquals(pkg.files.map((f) => f.path).sort(), ["SKILL.md", "notes/more.md"]);
  const refused = async (o: Parameters<typeof packedSkill>[0]) =>
    await readPackage(await packedSkill(o)).then(() => "", (e) => (e as Error).message);
  // A skill is words. Anything that could be run, or is not text, is not a skill's to hold.
  assert(
    /a skill is words, and this one holds something else: run\.sh/.test(
      await refused({ more: { "run.sh": "x" } }),
    ),
  );
  assert(/something else: tool\.js/.test(await refused({ more: { "tool.js": "x" } })));
  assert(/a file in it is too large/.test(await refused({ more: { "big.md": "x".repeat(200_001) } })));
  assert(
    /16 files at most/.test(
      await refused({ more: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`n${i}.md`, "x"])) }),
    ),
  );
  const noText = await gzipped(tar({
    "s/plugin.json": JSON.stringify({
      kind: "skill",
      id: "s-kill",
      name: "S",
      version: "1.0.0",
      contract: "1",
      entry: "SKILL.md",
    }),
  }));
  assert(/it is a skill with no SKILL\.md/.test(await readPackage(noText).then(() => "", (e) => e.message)));
});

Deno.test("a skill is added from the store, used by the agent, replaced by a newer one and removed", async () => {
  const v1 = await packedSkill(),
    v2 = await packedSkill({ version: "1.1.0", body: "# Before a service\n\nNewer.\n" });
  const store = await skillStore({ bytes: v1, commit: A, version: "1.0.0" });
  const h = await addingHub(store.url, [KEY.publicKey]);
  const sure = { confirm: OWNER_PIN };
  try {
    // The store's skills are listed apart from its devices.
    assertEquals((await h.get("/admin/api/store")).body.modules, []);
    const shelf = (await h.get("/admin/api/store/skills")).body;
    assertEquals([shelf.on, shelf.signed, shelf.skills.length], [true, true, 1]);
    assertEquals(
      [shelf.skills[0].id, shelf.skills[0].name, shelf.skills[0].version, shelf.skills[0].here],
      ["before-a-service", "Before a service", "1.0.0", false],
    );
    assertEquals((await h.all()).skills, { kept: [], canAdd: true, store: true });

    // Choosing it downloads it and shows what it is, what it needs and every word of it. Nothing is kept yet.
    const got = (await h.post("/admin/api/store/fetch", { id: "before-a-service", skill: true })).body;
    assert(got.ok, JSON.stringify(got));
    assertEquals([got.kind, got.upload, got.here, got.needs], ["skill", sha(v1), false, []]);
    assertEquals(got.about, "Use when asked to check things over before a service.");
    assert(/^# Before a service\n\nLook at every device/.test(got.text));
    assertEquals(h.hub.skills.size, 0);
    // It is not a device, and asking for it as one finds nothing.
    assertEquals((await h.post("/admin/api/store/fetch", { id: "before-a-service" })).status, 400);

    // Kept only when a superuser says who they are.
    assertEquals((await h.post("/admin/api/module/add", { upload: got.upload })).status, 400);
    const added = (await h.post("/admin/api/module/add", { upload: got.upload, ...sure })).body;
    assertEquals(added, { ok: true, kind: "skill", id: "before-a-service", name: "Before a service" });
    const dir = `${h.dataDir}/plugins/before-a-service`;
    assertEquals((await fs.readdir(dir)).sort(), ["SKILL.md", "plugin.json"]);
    let kept = (await h.all()).skills.kept;
    assertEquals(kept, [{
      id: "before-a-service",
      name: "Before a service",
      about: "Use when asked to check things over before a service.",
      version: "1.0.0",
      needs: [],
      from: "store",
      source: "https://github.com/wingsixaudio/skillfully-plugins",
      license: "MIT",
    }]);
    assertEquals((await h.get("/admin/api/store/skills")).body.skills[0].here, true);
    // There for the agent's next question, with nothing started again.
    const owner = h.hub.accounts.person(h.owner.id)!;
    const robin = h.hub.agent.make(h.owner.id, "Robin");
    assert(robin.ok);
    const l = h.hub.engine.looking(h.hub.accounts.person(robin.person.id)!, owner);
    assertEquals(offered(l, false).map((s) => s.manifest.id), ["before-a-service"]);
    // Twice is refused.
    const again = (await h.post("/admin/api/store/fetch", { id: "before-a-service", skill: true })).body;
    assertEquals(again.here, true);
    const twice = await h.post("/admin/api/module/add", { upload: again.upload, ...sure });
    assert(
      twice.status === 400 && /already has that skill/.test(twice.body.message),
      JSON.stringify(twice.body),
    );

    // The store has a newer one: the hub says so, and replaces it when told to.
    assertEquals(
      (await h.post("/admin/api/skill/update", { id: "before-a-service", ...sure })).body.message,
      "Already up to date.",
    );
    await store.publish({ bytes: v2, commit: B, version: "1.1.0" });
    h.hub.store.forget();
    await h.hub.store.list();
    kept = (await h.all()).skills.kept;
    assertEquals(kept[0].update, { version: "1.1.0" });
    assertEquals((await h.post("/admin/api/skill/update", { id: "before-a-service" })).status, 400);
    const updated = (await h.post("/admin/api/skill/update", { id: "before-a-service", ...sure })).body;
    assertEquals(updated, { ok: true, id: "before-a-service", version: "1.1.0" });
    assert(/Newer\./.test(await fs.readFile(`${dir}/SKILL.md`, "utf8")));
    kept = (await h.all()).skills.kept;
    assertEquals([kept[0].version, kept[0].update], ["1.1.0", undefined]);

    // Taken away: its folder, and the record of where it came from.
    assertEquals((await h.post("/admin/api/skill/remove", { id: "before-a-service" })).status, 400);
    assertEquals((await h.post("/admin/api/skill/remove", { id: "before-a-service", ...sure })).body, {
      ok: true,
    });
    assertEquals([h.hub.skills.size, await fs.stat(dir).catch(() => null)], [0, null]);
    assertEquals(h.hub.skillsKept.origin("before-a-service"), undefined);
    assertEquals((await h.post("/admin/api/skill/remove", { id: "before-a-service", ...sure })).status, 404);

    // On the record, as what it is.
    const said = h.hub.log.read({ limit: 200 }).filter((e) => /plugin\.(added|updated|removed)/.test(e.type));
    assertEquals(said.map((e) => [e.type.slice(18), e.subject, e.data.kind, e.actor]), [
      ["added", "before-a-service", "skill", h.owner.id],
      ["updated", "before-a-service", "skill", h.owner.id],
      ["removed", "before-a-service", "skill", h.owner.id],
    ]);
    assertEquals([said[0].data.version, said[0].data.sha256], ["1.0.0", sha(v1)]);
    assert(
      /the store, built from https:\/\/github\.com\/wingsixaudio\/skillfully-plugins at a{40}/.test(
        String(said[0].data.from),
      ),
    );
    assertEquals(said[1].data.to, { version: "1.1.0", sha256: sha(v2) });
    const lines = (await h.get("/admin/api/log?kind=devices")).body.lines.filter((x: { title: string }) =>
      /^Skill /.test(x.title)
    );
    assertEquals(lines.map((x: { title: string; about: string }) => [x.title, x.about]), [
      ["Skill removed", "Before a service"],
      ["Skill updated", "Before a service"],
      ["Skill added", "Before a service"],
    ]);
  } finally {
    await h.close();
    await store.close();
  }
});

Deno.test("a skill is added from a package file, with what it needs said in words", async () => {
  const h = await addingHub();
  const sure = { confirm: OWNER_PIN };
  try {
    const looked = (await h.send(await packedSkill({ uses: { log: "read", documents: "write" } }))).body;
    assert(looked.ok, JSON.stringify(looked));
    assertEquals([looked.kind, looked.needs, looked.store], [
      "skill",
      ["the log", "screens' saved documents (can ask for changes)"],
      undefined,
    ]);
    const added = (await h.post("/admin/api/module/add", { upload: looked.upload, ...sure })).body;
    assert(added.ok, JSON.stringify(added));
    const kept = (await h.all()).skills.kept;
    assertEquals([kept[0].from, kept[0].source, kept[0].update], ["file", undefined, undefined]);
    // One from a file has no store to be replaced from.
    const no = await h.post("/admin/api/skill/update", { id: "before-a-service", ...sure });
    assert(no.status === 400 && /not installed from the store/.test(no.body.message));
    // It was kept as a skill and not started as a device.
    assertEquals([h.hub.hosts.size, h.hub.skills.size], [0, 1]);
  } finally {
    await h.close();
  }
});

Deno.test("an added skill is there after the hub starts again, and one that came with the hub stays put", async () => {
  const dataDir = await Deno.makeTempDir({ prefix: "skillfully-data-" });
  const who = { actor: "p_test", via: "test" };
  const start = (more: string[] = []) =>
    startHub({
      dbPath: `${dataDir}/hub.db`,
      plugins: [{ dir: `${ROOT}/plugins/explain-a-change` }, ...more.map((dir) => ({ dir }))],
      dataDir,
    });
  let hub = await start();
  try {
    const pkg = await readPackage(await packedSkill());
    const origin = { from: "file" as const, sha256: pkg.sha256, added: new Date().toISOString() };
    await hub.skillsKept.add(pkg, origin, (id) => hub.screens.has(id), who);
    assertEquals([...hub.skills.keys()].sort(), ["before-a-service", "explain-a-change"]);
    // A package that is not this skill, or not a skill at all, replaces nothing.
    const other = await readPackage(await packedSkill({ id: "another-skill" }));
    const no = (p: Promise<unknown>) => p.then(() => "", (e) => String(e.message));
    assert(/not this skill/.test(await no(hub.skillsKept.update("before-a-service", other, origin, who))));
    // One that came with the hub is not the hub's data: it is neither replaced nor removed from here.
    assert(/came with the hub/.test(await no(hub.skillsKept.update("explain-a-change", pkg, origin, who))));
    assert(/came with the hub/.test(await no(hub.skillsKept.remove("explain-a-change", who))));
    assert(/already has that skill/.test(await no(hub.skillsKept.add(pkg, origin, () => false, who))));
    assert(/something else on this hub/.test(await no(hub.skillsKept.add(other, origin, () => true, who))));
    await hub.stop();

    // Started again the way the hub's own program starts it: with the folders under its data as plugins.
    hub = await start([`${dataDir}/plugins/before-a-service`]);
    assertEquals([...hub.skills.keys()].sort(), ["before-a-service", "explain-a-change"]);
    assertEquals(hub.skillsKept.origin("before-a-service")?.from, "file");
    assertEquals(hub.skillsKept.origin("explain-a-change"), undefined);
    await hub.skillsKept.remove("before-a-service", who);
    assertEquals([...hub.skills.keys()], ["explain-a-change"]);
  } finally {
    await hub.stop();
    await Deno.remove(dataDir, { recursive: true }).catch(() => {});
  }
});
