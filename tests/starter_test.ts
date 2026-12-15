// What a hub comes with: screens and skills that live in the store, named in starter.json, carried in a
// release as packages, and put in place when a hub starts.

import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { type Hub, startHub } from "../core/hub.ts";
import { readPackage, writeScreenTo } from "../core/packages.ts";
import { newKey, sign } from "../core/signing.ts";
import { parseStarter, starterPackage, versionOrder } from "../core/starter.ts";
import { assert, assertEquals } from "./assert.ts";
import { gzipped, ofType, OWNER_PIN, ROOT, SIM, STARTER, tar, type TestHub } from "./helpers.ts";

const STORE = "https://github.com/example/store";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const PAGE = (words: string) =>
  `<!doctype html><meta charset="utf-8"><title>Wall</title><p>${words}</p><script>parent.postMessage({ type: "ready" }, "*")</script>`;

async function packedScreen(
  o: { id?: string; version?: string; uses?: Record<string, string>; page?: string } = {},
): Promise<Uint8Array> {
  const id = o.id ?? "meter-wall", uses = o.uses ?? { console: "read" };
  return await gzipped(tar({
    [`${id}/plugin.json`]: JSON.stringify({
      kind: "screen",
      id,
      name: "Meter wall",
      description: "Every input's meter on one page.",
      version: o.version ?? "1.0.0",
      license: "MIT",
      contract: "1",
      entry: "index.html",
      uses,
      abilities: [{ id: "watch", title: "See the meters", description: "See every meter.", allows: uses }],
    }),
    [`${id}/index.html`]: o.page ?? PAGE("One."),
  }));
}
async function packedSkill(o: { version?: string; uses?: Record<string, string> } = {}): Promise<Uint8Array> {
  return await gzipped(tar({
    "look-first/plugin.json": JSON.stringify({
      kind: "skill",
      id: "look-first",
      name: "Look first",
      description: "A check to run before anything is changed.",
      version: o.version ?? "1.0.0",
      license: "MIT",
      contract: "1",
      entry: "SKILL.md",
      uses: o.uses ?? {},
    }),
    "look-first/SKILL.md":
      "---\nname: look-first\ndescription: Use before changing anything.\n---\n\n# Look first\n\nRead it, then say what you found.\n",
  }));
}

type Named = { bytes: Uint8Array; commit?: string };
const A = "a".repeat(40), B = "b".repeat(40);
/** A release's worth: the list, and each package beside it. The folder is a new one each time. */
async function release(named: Named[], spoil?: (list: { plugins: Record<string, unknown>[] }) => void) {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-release-" });
  await fs.mkdir(`${dir}/starter`);
  const plugins = [];
  for (const n of named) {
    const pkg = await readPackage(n.bytes);
    await fs.writeFile(`${dir}/starter/${pkg.about.id}.tgz`, n.bytes);
    plugins.push({
      id: pkg.about.id,
      kind: pkg.kind,
      version: pkg.about.version,
      commit: n.commit ?? A,
      recipe: 1,
      license: "MIT",
      tested: "starts",
      url: `https://example.com/${pkg.about.id}.tgz`,
      sha256: sha(n.bytes),
      bytes: n.bytes.length,
    });
  }
  const list = { store: STORE, plugins };
  spoil?.(list);
  await fs.writeFile(`${dir}/starter.json`, JSON.stringify(list));
  return { file: `${dir}/starter.json`, dir: `${dir}/starter`, root: dir };
}

/** Start a hub the way an installed one starts: what is in its data folder, and what its release carries. */
async function start(dataDir: string, starter?: { file: string; dir: string }, more: { dir: string }[] = []) {
  const kept: { dir: string }[] = [];
  for (const e of await fs.readdir(`${dataDir}/plugins`, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) kept.push({ dir: `${dataDir}/plugins/${e.name}` });
  }
  return await startHub({
    dbPath: `${dataDir}/hub.db`,
    plugins: [{ dir: SIM }, ...more, ...kept],
    dataDir,
    ...(starter ? { starter } : {}),
  });
}
const log = (hub: Hub, type: string) => ofType(hub as unknown as TestHub, type);
const home = () => Deno.makeTempDir({ prefix: "skillfully-data-" });
const gone = async (...dirs: string[]) => {
  for (const d of dirs) await fs.rm(d, { recursive: true }).catch(() => {});
};

Deno.test("the list of what a hub comes with is read strictly, and this repository's own is a good one", async () => {
  const good = {
    id: "meter-wall",
    kind: "screen",
    version: "1.0.0",
    commit: A,
    recipe: 1,
    license: "MIT",
    tested: "starts",
    url: "https://example.com/meter-wall.tgz",
    sha256: "0".repeat(64),
    bytes: 10,
  };
  const read = (plugins: unknown[], store = STORE) => {
    try {
      return parseStarter(JSON.stringify({ store, plugins })).plugins.length;
    } catch (err) {
      return (err as Error).message;
    }
  };
  assertEquals(read([good]), 1);
  assertEquals(read([]), 0);
  for (
    const [change, said] of [
      [{ id: "Meter Wall" }, /its id/],
      [{ kind: "driver" }, /neither a screen nor a skill/],
      [{ version: "newest" }, /no version/],
      [{ commit: "abc" }, /no commit/],
      [{ recipe: 0 }, /how it was built/],
      [{ license: "" }, /no license/],
      [{ tested: "yes" }, /how far it was tried/],
      [{ url: "http://example.com/a.tgz" }, /where its package is kept/],
      [{ sha256: "abc" }, /no checksum/],
      [{ bytes: 0 }, /how big/],
    ] as [Record<string, unknown>, RegExp][]
  ) {
    const got = read([{ ...good, ...change }]);
    assert(typeof got === "string" && said.test(got), `${JSON.stringify(change)}: ${got}`);
  }
  assert(/named twice/.test(String(read([good, good]))));
  // Where the plugins' tests are taken from is one whole change to the store, or it is not said.
  const withSource = (source: unknown) => {
    try {
      return parseStarter(JSON.stringify({ store: STORE, source, plugins: [good] })).source;
    } catch (err) {
      return (err as Error).message;
    }
  };
  assertEquals(withSource(A), A);
  assertEquals(parseStarter(JSON.stringify({ store: STORE, plugins: [good] })).source, undefined);
  assert(/source is not one change/.test(String(withSource("main"))));
  assert(/which store/.test(String(read([good], "somewhere"))));
  assert(/not JSON/.test((() => {
    try {
      parseStarter("{");
      return "";
    } catch (err) {
      return (err as Error).message;
    }
  })()));

  // Later is later by number, not by spelling.
  assert(versionOrder("0.10.0", "0.9.9") > 0 && versionOrder("1.0.0", "1.0.0") === 0);
  assert(versionOrder("0.2.0", "0.11.0") < 0 && versionOrder("1.0.1-rc.1", "1.0.0") > 0);

  // The one in this repository: every package is kept by the store it names, and the copy `deno task
  // starter` unpacked for these tests is the one named.
  const mine = parseStarter(await Deno.readTextFile(`${ROOT}/starter.json`));
  assert(mine.plugins.length > 0);
  assert(mine.source, "starter.json does not say where its plugins' tests are taken from");
  assertEquals(mine.plugins.map((p) => p.id), mine.plugins.map((p) => p.id).sort());
  for (const p of mine.plugins) {
    assert(p.url.startsWith(`${mine.store}/releases/download/pkg-${p.id}/${p.commit.slice(0, 12)}-r`), p.url);
    const pkg = await starterPackage(p, await Deno.readFile(`${STARTER}/${p.id}.tgz`));
    const unpacked = JSON.parse(await Deno.readTextFile(`${STARTER}/${p.id}/plugin.json`));
    assertEquals([unpacked.id, unpacked.version, unpacked.kind], [p.id, pkg.about.version, p.kind]);
  }
  // None of them is kept here as code any more.
  for (const p of mine.plugins) {
    assert(!(await fs.stat(`${ROOT}/plugins/${p.id}`).catch(() => null)), `plugins/${p.id} is back`);
  }
});

Deno.test("a new hub is given what it comes with, once, as if each had been added from the store", async () => {
  const data = await home();
  const rel = await release([{ bytes: await packedScreen() }, { bytes: await packedSkill() }]);
  let hub = await start(data, rel);
  try {
    assertEquals([hub.screens.has("meter-wall"), hub.skills.has("look-first")], [true, true]);
    // Each is kept with the hub's data, like anything a superuser adds, and nothing was written beside the
    // release.
    assert((await fs.readFile(`${data}/plugins/meter-wall/index.html`, "utf8")).includes("One."));
    assert((await fs.readFile(`${data}/plugins/look-first/SKILL.md`, "utf8")).includes("Look first"));
    assertEquals((await fs.readdir(rel.dir)).sort(), ["look-first.tgz", "meter-wall.tgz"]);
    // The hub's record of it is the store's: so the store's newer one is offered, and it can be removed.
    const came = hub.screensAdded.origin("meter-wall")!;
    assertEquals(
      [came.from, came.starter, came.store, came.package],
      [
        "store",
        true,
        { id: "meter-wall", repo: STORE, commit: A, license: "MIT", tested: "starts", recipe: 1 },
        { id: "meter-wall", name: "Meter wall", version: "1.0.0" },
      ],
    );
    assertEquals(hub.skillsKept.origin("look-first")!.store!.commit, A);
    const added = log(hub, "skillfully.plugin.added").map((e) => [e.subject, e.data.kind, e.data.from]);
    assertEquals(added, [
      ["meter-wall", "screen", `this hub's release, built from ${STORE} at ${A}`],
      ["look-first", "skill", `this hub's release, built from ${STORE} at ${A}`],
    ]);
    // Being given a screen gives nobody anything on it.
    assertEquals(hub.approvals.of("meter-wall"), []);
    assertEquals(hub.accounts.roles().filter((r) => r.grants["meter-wall"]), []);
    assertEquals([hub.starter.given("meter-wall"), hub.starter.given("look-first")], [true, true]);

    // Started again, it is what is in its data folder. Nothing is given twice.
    await hub.stop();
    hub = await start(data, rel);
    assertEquals([hub.screens.has("meter-wall"), hub.skills.has("look-first")], [true, true]);
    assertEquals(log(hub, "skillfully.plugin.added").length, 2);
    assertEquals(log(hub, "skillfully.plugin.refused"), []);
    assertEquals(log(hub, "skillfully.starter.refused"), []);

    // A superuser takes one away. That stands: it is not put back the next time the hub starts, nor by a
    // later release that names a newer one.
    await hub.screensAdded.remove("meter-wall", { actor: "someone" });
    await hub.skillsKept.remove("look-first", { actor: "someone" });
    await hub.stop();
    const later = await release([
      { bytes: await packedScreen({ version: "1.1.0" }), commit: B },
      { bytes: await packedSkill({ version: "1.1.0" }), commit: B },
    ]);
    hub = await start(data, later);
    assertEquals([hub.screens.has("meter-wall"), hub.skills.has("look-first")], [false, false]);
    assertEquals(log(hub, "skillfully.plugin.added").length, 2);
    await gone(later.root);
  } finally {
    await hub.stop();
    await gone(data, rel.root);
  }
});

Deno.test("a hub that had a screen built in keeps everything decided for it when the screen comes this way instead", async () => {
  const data = await home();
  // The hub as it was: the screen in the hub's own folder, with a device and a role of its own.
  const builtIn = await Deno.makeTempDir({ prefix: "skillfully-built-in-" });
  await writeScreenTo(await readPackage(await packedScreen({ version: "0.9.0" })), `${builtIn}/meter-wall`);
  let hub = await start(data, undefined, [{ dir: `${builtIn}/meter-wall` }]);
  const rel = await release([{ bytes: await packedScreen({ version: "1.0.0", page: PAGE("Two.") }) }]);
  try {
    assertEquals(hub.screensAdded.origin("meter-wall"), undefined);
    hub.approvals.set("someone", "meter-wall", ["sim-console"]);
    const role = hub.accounts.saveRole(
      "someone",
      { name: "Watcher", grants: { "meter-wall": ["watch"] }, home: "meter-wall" },
      (plugin, ability) => hub.screening.abilityExists(plugin, ability),
    );
    assert(role.ok);
    await hub.stop();

    // The hub is updated. Its own folder no longer holds the screen, and its release carries it.
    hub = await start(data, rel);
    assertEquals(hub.screens.get("meter-wall")!.manifest.version, "1.0.0");
    // It is kept with the hub's data now. (Compared by what is there: a system may spell one folder two ways.)
    assert(/[\\/]plugins[\\/]meter-wall$/.test(hub.screens.get("meter-wall")!.dir));
    assertEquals(
      JSON.parse(await fs.readFile(`${data}/plugins/meter-wall/plugin.json`, "utf8")).version,
      "1.0.0",
    );
    assertEquals(hub.screensAdded.origin("meter-wall")!.store!.commit, A);
    assertEquals(hub.approvals.of("meter-wall"), ["sim-console"]);
    const kept = hub.accounts.roles().find((r) => r.name === "Watcher")!;
    assertEquals([kept.grants["meter-wall"], kept.home], [["watch"], "meter-wall"]);
  } finally {
    await hub.stop();
    await gone(data, rel.root, builtIn);
  }
});

Deno.test("a newer one in a release takes the older one's place by itself only when it could do no more", async () => {
  const data = await home();
  const first = await release([{ bytes: await packedScreen() }, { bytes: await packedSkill() }]);
  let hub = await start(data, first);
  // Asks for nothing more: a page that reads differently.
  const second = await release([
    { bytes: await packedScreen({ version: "1.1.0", page: PAGE("Two.") }), commit: B },
    { bytes: await packedSkill({ version: "1.1.0" }), commit: B },
  ]);
  // Could change a soundboard where the one here can only read it, and a skill that would use the log.
  const more = { console: "write" };
  const third = await release([
    {
      bytes: await packedScreen({ version: "1.2.0", uses: more, page: PAGE("Three.") }),
      commit: "c".repeat(40),
    },
    { bytes: await packedSkill({ version: "1.2.0", uses: { log: "read" } }), commit: "c".repeat(40) },
  ]);
  try {
    hub.approvals.set("someone", "meter-wall", ["sim-console"]);
    const was = hub.screensAdded.origin("meter-wall")!.added;
    await hub.stop();

    hub = await start(data, second);
    assertEquals(hub.screens.get("meter-wall")!.manifest.version, "1.1.0");
    assertEquals(hub.skills.get("look-first")!.manifest.version, "1.1.0");
    assert((await fs.readFile(`${data}/plugins/meter-wall/index.html`, "utf8")).includes("Two."));
    const now = hub.screensAdded.origin("meter-wall")!;
    assertEquals([now.store!.commit, now.package!.version, now.added], [B, "1.1.0", was]);
    assertEquals(hub.approvals.of("meter-wall"), ["sim-console"]);
    const updated = log(hub, "skillfully.plugin.updated").map((e) => [e.subject, e.data.source]);
    assertEquals(updated, [
      ["meter-wall", `this hub's release, built from ${STORE} at ${B}`],
      ["look-first", `this hub's release, built from ${STORE} at ${B}`],
    ]);
    assertEquals(hub.starter.waiting("meter-wall"), undefined);
    await hub.stop();

    // An older release started over newer data changes nothing.
    hub = await start(data, first);
    assertEquals(hub.screens.get("meter-wall")!.manifest.version, "1.1.0");
    assertEquals(log(hub, "skillfully.plugin.updated").length, 2);
    await hub.stop();

    // One that could do more waits. The hub runs the one it has, and a superuser is shown the other.
    hub = await start(data, third);
    assertEquals(hub.screens.get("meter-wall")!.manifest.version, "1.1.0");
    assertEquals(hub.skills.get("look-first")!.manifest.version, "1.1.0");
    assertEquals(hub.starter.waiting("meter-wall")!.entry.version, "1.2.0");
    assertEquals(log(hub, "skillfully.plugin.updated").length, 2);

    // This hub has no store at all. The newer one is still there to look at, and to take.
    const claimed = await hub.accounts.claim(hub.accounts.claimCode, "Owner", OWNER_PIN, "test");
    assert(claimed.ok);
    const post = async (path: string, body: unknown) => {
      const res = await fetch(`http://127.0.0.1:${hub.port}${path}`, {
        method: "POST",
        headers: { cookie: `sk_session=${claimed.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };
    const all = await (await fetch(`http://127.0.0.1:${hub.port}/admin/api/all`, {
      headers: { cookie: `sk_session=${claimed.token}` },
    })).json();
    const shown = all.offered.find((o: { plugin: string }) => o.plugin === "meter-wall");
    assertEquals([shown.version, shown.from, shown.update], ["1.1.0", "store", { version: "1.2.0" }]);
    const newer = (await post("/admin/api/screen/newer", { id: "meter-wall" })).body;
    assert(newer.ok, JSON.stringify(newer));
    assertEquals([newer.here, newer.replaces.version, newer.replaces.change.further], [true, "1.1.0", true]);
    assertEquals(newer.replaces.change.usesMore, ["Soundboard: read and change"]);
    // Looking replaced nothing, and taking it needs the superuser's own yes.
    assertEquals(hub.screens.get("meter-wall")!.manifest.version, "1.1.0");
    assertEquals((await post("/admin/api/module/add", { upload: newer.upload })).status, 400);
    const took = (await post("/admin/api/module/add", { upload: newer.upload, confirm: OWNER_PIN })).body;
    assertEquals([took.ok, took.version, took.replaced], [true, "1.2.0", true]);
    const after = hub.screensAdded.origin("meter-wall")!;
    assertEquals([after.store!.commit, after.starter, after.added], ["c".repeat(40), true, was]);
    assertEquals(hub.starter.waiting("meter-wall"), undefined);
    assertEquals((await post("/admin/api/screen/newer", { id: "meter-wall" })).status, 400);
  } finally {
    await hub.stop();
    await gone(data, first.root, second.root, third.root);
  }
});

Deno.test("only what is the store's own is replaced: one a superuser added from a file is theirs", async () => {
  const data = await home();
  let hub = await start(data);
  const rel = await release([{ bytes: await packedScreen({ version: "2.0.0" }), commit: B }]);
  try {
    const pkg = await readPackage(await packedScreen({ version: "1.0.0", page: PAGE("Mine.") }));
    await hub.screensAdded.add(
      pkg,
      { from: "file", package: pkg.about, sha256: pkg.sha256, added: new Date().toISOString() },
      () => false,
      {},
    );
    await hub.stop();
    hub = await start(data, rel);
    assertEquals(hub.screens.get("meter-wall")!.manifest.version, "1.0.0");
    assertEquals(hub.screensAdded.origin("meter-wall")!.from, "file");
    assert((await fs.readFile(`${data}/plugins/meter-wall/index.html`, "utf8")).includes("Mine."));
    assertEquals(hub.starter.waiting("meter-wall"), undefined);
  } finally {
    await hub.stop();
    await gone(data, rel.root);
  }
});

Deno.test("a package that is not the one named is refused, a missing one is said, and the hub runs either way", async () => {
  const data = await home();
  // The list says one thing and the folder holds another: a different package under the right name.
  const swapped = await release([{ bytes: await packedScreen() }, { bytes: await packedSkill() }]);
  await fs.writeFile(`${swapped.dir}/meter-wall.tgz`, await packedScreen({ page: PAGE("Not this.") }));
  await fs.rm(`${swapped.dir}/look-first.tgz`);
  // A list nobody could have meant.
  const broken = await release(
    [{ bytes: await packedScreen() }],
    (list) => (list.plugins[0].kind = "driver"),
  );
  // Something else on the hub already has the name.
  const clash = await release([{ bytes: await packedScreen({ id: "sim-console" }) }]);
  let hub = await start(data, swapped);
  try {
    assertEquals([hub.screens.has("meter-wall"), hub.skills.has("look-first")], [false, false]);
    const refused = log(hub, "skillfully.starter.refused");
    assertEquals(refused.map((e) => e.subject), ["meter-wall"]);
    assert(/not the one the list names|bytes/.test(String(refused[0].data.message)));
    assertEquals(log(hub, "skillfully.starter.missing").map((e) => e.data.plugins), [["look-first"]]);
    assertEquals(hub.starter.missing, ["look-first"]);
    // Nothing was kept, and nothing is remembered as given: a good release puts them in place later.
    assertEquals(await fs.readdir(`${data}/plugins`).catch(() => []), []);
    assertEquals(hub.starter.given("meter-wall"), false);
    await hub.stop();

    hub = await start(data, broken);
    assertEquals(hub.screens.has("meter-wall"), false);
    assert(
      /neither a screen nor a skill/.test(String(log(hub, "skillfully.starter.refused")[1].data.message)),
    );
    await hub.stop();

    hub = await start(data, clash);
    assertEquals(hub.screens.has("sim-console"), false);
    assert(/something else on this hub/.test(String(log(hub, "skillfully.starter.refused")[2].data.message)));
    assert(hub.hosts.has("sim-console"));
    await hub.stop();

    // A hub with nowhere to keep anything is given nothing, and one with no list comes with nothing.
    const good = await release([{ bytes: await packedScreen() }]);
    hub = await startHub({ dbPath: ":memory:", plugins: [{ dir: SIM }], starter: good });
    assertEquals(hub.screens.has("meter-wall"), false);
    await hub.stop();
    hub = await start(data, { file: `${data}/no-such.json`, dir: `${data}/none` });
    assertEquals(hub.screens.size, 0);
    assertEquals(log(hub, "skillfully.starter.refused").length, 3);
    await gone(good.root);
  } finally {
    await hub.stop();
    await gone(data, swapped.root, broken.root, clash.root);
  }
});

Deno.test("a hub started with what this repository names is given every one of them, as this hub would run them", async () => {
  const data = await home();
  const mine = parseStarter(await Deno.readTextFile(`${ROOT}/starter.json`));
  const hub = await start(data, { file: `${ROOT}/starter.json`, dir: STARTER });
  try {
    assertEquals(log(hub, "skillfully.starter.refused"), []);
    assertEquals(hub.starter.missing, []);
    for (const p of mine.plugins) {
      const here = p.kind === "screen" ? hub.screens.get(p.id) : hub.skills.get(p.id);
      assert(here, `${p.id} was not put in place`);
      assertEquals([here.manifest.kind, here.manifest.version], [p.kind, p.version]);
      assertEquals(
        (p.kind === "screen" ? hub.screensAdded : hub.skillsKept).origin(p.id)!.store!.commit,
        p.commit,
      );
    }
    // And nothing else: a hub comes with what the list names.
    assertEquals(
      [...hub.screens.keys(), ...hub.skills.keys()].sort(),
      mine.plugins.map((p) => p.id).sort(),
    );
  } finally {
    await hub.stop();
    await gone(data);
  }
});

/** Run the tool that fetches what a hub comes with, in a folder that stands in for this repository. */
async function tool(cwd: string, ...args: string[]) {
  const out = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--config",
      `${ROOT}/deno.json`,
      "--allow-read",
      "--allow-write=starter,starter.json",
      "--allow-net=127.0.0.1",
      `${ROOT}/tools/starter.ts`,
      ...args,
    ],
    cwd,
    stdout: "piped",
    stderr: "piped",
  }).output();
  return {
    code: out.code,
    said: new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr),
  };
}

Deno.test("the packages are fetched by checksum from anywhere, unpacked once, and a wrong one is never kept", async () => {
  const wall = await packedScreen(), skill = await packedSkill();
  const rel = await release([{ bytes: wall }, { bytes: skill }]);
  const from = await Deno.makeTempDir({ prefix: "skillfully-mirror-" });
  try {
    // Nothing is here yet, and checking fetches nothing.
    const before = await tool(rel.root, "--check");
    assertEquals(before.code, 1, before.said);
    assert(/FAIL\s+look-first/.test(before.said) && /FAIL\s+meter-wall/.test(before.said), before.said);
    await fs.rm(`${rel.root}/starter`, { recursive: true });

    // From a folder: a mirror, or a stick. One of the two there is not the package the list names.
    await fs.writeFile(`${from}/meter-wall.tgz`, wall);
    await fs.writeFile(`${from}/look-first.tgz`, await packedSkill({ version: "9.9.9" }));
    const half = await tool(rel.root, `--from=${from}`);
    assertEquals(half.code, 1, half.said);
    assert(
      /OK\s+screen meter-wall 1\.0\.0/.test(half.said) && /FAIL\s+look-first/.test(half.said),
      half.said,
    );
    assertEquals((await fs.readdir(`${rel.root}/starter`)).sort(), [
      "meter-wall",
      "meter-wall.tgz",
      "meter-wall.unpacked",
    ]);
    // Unpacked the way a hub writes one, so a test can start a hub with the folder.
    const unpacked = JSON.parse(await fs.readFile(`${rel.root}/starter/meter-wall/plugin.json`, "utf8"));
    assertEquals([unpacked.id, unpacked.version], ["meter-wall", "1.0.0"]);

    await fs.writeFile(`${from}/look-first.tgz`, skill);
    const whole = await tool(rel.root, `--from=${from}`);
    assertEquals(whole.code, 0, whole.said);
    assert(whole.said.includes("meter-wall 1.0.0 (already here)"), whole.said);
    assert(whole.said.includes(`look-first 1.0.0 (from ${from})`), whole.said);
    // Run again, it changes nothing: not one file is written.
    const at = (await fs.stat(`${rel.root}/starter/meter-wall/plugin.json`)).mtimeMs;
    assertEquals((await tool(rel.root)).code, 0);
    assertEquals((await tool(rel.root, "--check")).code, 0);
    assertEquals((await fs.stat(`${rel.root}/starter/meter-wall/plugin.json`)).mtimeMs, at);

    // The list is pinned to something else. What is here no longer counts, and what the list no longer
    // names is cleared away.
    const next = await packedScreen({ version: "1.1.0" });
    const list = JSON.parse(await fs.readFile(rel.file, "utf8"));
    list.plugins = list.plugins.filter((p: { id: string }) => p.id === "meter-wall");
    Object.assign(list.plugins[0], { version: "1.1.0", sha256: sha(next), bytes: next.length });
    await fs.writeFile(rel.file, JSON.stringify(list));
    assertEquals((await tool(rel.root, "--check")).code, 1);
    await fs.writeFile(`${from}/meter-wall.tgz`, next);
    assertEquals((await tool(rel.root, `--from=${from}`)).code, 0);
    assertEquals((await fs.readdir(`${rel.root}/starter`)).sort(), [
      "meter-wall",
      "meter-wall.tgz",
      "meter-wall.unpacked",
    ]);
    assertEquals(
      JSON.parse(await fs.readFile(`${rel.root}/starter/meter-wall/plugin.json`, "utf8")).version,
      "1.1.0",
    );
  } finally {
    await gone(rel.root, from);
  }
});

Deno.test("pinning rewrites the list to what the store's signed list says now, and to nothing an unsigned one says", async () => {
  const wall = await packedScreen(), skill = await packedSkill();
  const rel = await release([{ bytes: wall }]);
  const key = await newKey();
  const next = await packedScreen({ version: "1.1.0" });
  const listed = (id: string, bytes: Uint8Array, version: string, commit: string) => ({
    id,
    name: id,
    description: "",
    version,
    license: "MIT",
    section: "skillfully",
    source: { repo: STORE, commit },
    recipe: 1,
    network: [],
    settings: {},
    tested: "starts",
    package: { url: `https://example.com/${id}-${version}.tgz`, sha256: sha(bytes), bytes: bytes.length },
  });
  const list = new TextEncoder().encode(JSON.stringify({
    format: 1,
    generated: new Date().toISOString(),
    modules: [],
    screens: [listed("meter-wall", next, "1.1.0", B)],
    skills: [listed("look-first", skill, "1.0.0", B)],
    advise: [],
  }));
  const signature = await sign(list, [key.privateKey]);
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/index.json") return new Response(list as BodyInit);
    if (path === "/index.json.sig") return new Response(signature);
    return new Response("not found", { status: 404 });
  });
  const store = `--store=http://127.0.0.1:${server.addr.port}/index.json`;
  try {
    const was = await fs.readFile(rel.file, "utf8");
    // Another store has to say whose word its list is.
    const nobody = await tool(rel.root, "--pin", store);
    assert(nobody.code !== 0 && /--store-key/.test(nobody.said), nobody.said);
    // A list signed by someone else is not read.
    const other = await newKey();
    const wrong = await tool(rel.root, "--pin", store, `--store-key=${other.publicKey}`);
    assert(wrong.code !== 0, wrong.said);
    assertEquals(await fs.readFile(rel.file, "utf8"), was);

    const pinned = await tool(
      rel.root,
      "--pin",
      store,
      `--store-key=${key.publicKey}`,
      "--add=look-first",
      `--source=${B}`,
    );
    assertEquals(pinned.code, 0, pinned.said);
    assert(/changed\s+meter-wall 1\.0\.0 -> 1\.1\.0/.test(pinned.said), pinned.said);
    assert(/added\s+look-first 1\.0\.0/.test(pinned.said), pinned.said);
    const now = parseStarter(await fs.readFile(rel.file, "utf8"));
    assertEquals([now.store, now.source], [STORE, B]);
    assertEquals(
      now.plugins.map((p) => [p.id, p.kind, p.version, p.commit, p.url, p.sha256, p.bytes]),
      [
        [
          "look-first",
          "skill",
          "1.0.0",
          B,
          "https://example.com/look-first-1.0.0.tgz",
          sha(skill),
          skill.length,
        ],
        [
          "meter-wall",
          "screen",
          "1.1.0",
          B,
          "https://example.com/meter-wall-1.1.0.tgz",
          sha(next),
          next.length,
        ],
      ],
    );
    // Pinned again with nothing new in the store, it says so and the list is the same.
    const again = await tool(rel.root, "--pin", store, `--store-key=${key.publicKey}`);
    assert(/the same look-first/.test(again.said) && /the same meter-wall/.test(again.said), again.said);
    // Where the tests are taken from stays as it was unless another change is named.
    assertEquals(parseStarter(await fs.readFile(rel.file, "utf8")).source, B);
    const bad = await tool(rel.root, "--pin", store, `--store-key=${key.publicKey}`, "--source=main");
    assert(bad.code !== 0 && /--source is not one whole commit/.test(bad.said), bad.said);
    // Where the tests are taken from can be moved alone: no store is read and no package named changes.
    const before = JSON.parse(await fs.readFile(rel.file, "utf8"));
    const moved = await tool(rel.root, `--source=${A}`);
    assertEquals(moved.code, 0, moved.said);
    assert(moved.said.includes(`from ${A.slice(0, 12)}, were from ${B.slice(0, 12)}`), moved.said);
    assertEquals(JSON.parse(await fs.readFile(rel.file, "utf8")), { ...before, source: A });
    const same = await tool(rel.root, `--source=${A}`);
    assert(same.code === 0 && /already from/.test(same.said), same.said);
    const half = await tool(rel.root, "--source=main");
    assert(half.code !== 0 && /--source is not one whole commit/.test(half.said), half.said);
    assertEquals(JSON.parse(await fs.readFile(rel.file, "utf8")).source, A);
    assertEquals((await tool(rel.root, `--source=${B}`)).code, 0);
    // Something the store does not list cannot be named.
    const absent = await tool(
      rel.root,
      "--pin",
      store,
      `--store-key=${key.publicKey}`,
      "--add=no-such-thing",
    );
    assert(
      absent.code !== 0 && /lists no screen or skill called no-such-thing/.test(absent.said),
      absent.said,
    );
  } finally {
    await server.shutdown();
    await gone(rel.root);
  }
});
