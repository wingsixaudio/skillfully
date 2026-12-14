// A stand-in for the plugin store: one signed list and one package, served from this computer.
// The package is the Companion module the tests use. It makes itself a key at start and prints the public
// half, so the hub under test can be told who signs this store's list.
// Asked for /publish-newer, it publishes version 1.1.0 of the same module, the way a store would after its
// author released one. Asked for /publish-newer-skill, it does the same for its skill. Asked for
// /publish-newer-screen, it publishes a newer version of its screen, one
// that can do more than the first.
//   deno run --allow-net=127.0.0.1:7008 --allow-read testkit/browser/pretend_store.ts 7008
import { createHash } from "node:crypto";
import { newKey, sign } from "../../core/signing.ts";
import { gzipped, repacked, tar } from "../mod.ts";

const port = Number(Deno.args[0] ?? 7008);
const bytes = await Deno.readFile(
  new URL("../../tests/fixtures/companion/skillfully-test-lamp-1.0.0.tgz", import.meta.url),
);
// A skill the store lists apart from its devices: a folder of words, packed the way the store packs one.
const skill = await gzipped(tar({
  "before-a-service/plugin.json": JSON.stringify({
    kind: "skill",
    id: "before-a-service",
    name: "Before a service",
    description: "A check to run before a service.",
    version: "1.0.0",
    license: "MIT",
    contract: "1",
    entry: "SKILL.md",
    uses: { any: "read" },
  }),
  "before-a-service/SKILL.md":
    "---\nname: before-a-service\ndescription: Use when asked whether everything is ready before a service.\n---\n\n# Before a service\n\nLook at every device and say which is not ready. Never change a value.\n",
}));
// A screen the store lists apart from its devices and skills: a page that says which version it is and
// which devices it was given.
const screenOf = async (version: string, access: "read" | "write") =>
  await gzipped(tar({
    "stage-list/plugin.json": JSON.stringify({
      kind: "screen",
      id: "stage-list",
      name: "Stage list",
      description: "The devices on stage, by name.",
      version,
      license: "MIT",
      contract: "1",
      entry: "index.html",
      uses: { any: access },
      abilities: [{
        id: "see",
        title: "See the list",
        description: "See the names of the devices this screen has been given.",
        allows: { any: access },
      }],
      roles: [{ name: "Stage hand", abilities: ["see"] }],
    }),
    "stage-list/index.html":
      `<!doctype html><meta charset="utf-8"><title>Stage list</title><h1 id="v">Stage list ${version}</h1><ul id="devices"></ul><script>addEventListener("message", (e) => { const m = e.data; if (m && (m.type === "hello" || m.type === "plugins")) document.getElementById("devices").replaceChildren(...m.plugins.map((p) => Object.assign(document.createElement("li"), { textContent: p.name }))); }); parent.postMessage({ type: "ready" }, "*");</script>`,
  }));
const screen = await screenOf("1.0.0", "read");
const screenListed = (bytes: Uint8Array, version: string, commit: string, path: string) => ({
  id: "stage-list",
  name: "Stage list",
  description: "The devices on stage, by name.",
  version,
  license: "MIT",
  section: "skillfully",
  source: { repo: "https://github.com/wingsixaudio/skillfully", commit },
  recipe: 1,
  network: [],
  settings: {},
  tested: "starts",
  package: { path, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length },
});
const index = {
  format: 1,
  generated: new Date().toISOString(),
  modules: [{
    id: "skillfully-test-lamp",
    name: "Test lamp",
    description: "A pretend lamp that turns on and off and has a level.",
    version: "1.0.0",
    license: "MIT",
    source: { repo: "https://github.com/wingsixaudio/skillfully", commit: "0".repeat(40) },
    network: ["{host}:{port}"],
    settings: {},
    tested: "pretend-device",
    notes: "It only ever talks to the one address it is given.",
    package: {
      path: "packages/skillfully-test-lamp-1.0.0.tgz",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
    },
  }],
  skills: [{
    id: "before-a-service",
    name: "Before a service",
    description: "A check to run before a service.",
    version: "1.0.0",
    license: "MIT",
    section: "skillfully",
    source: { repo: "https://github.com/wingsixaudio/skillfully", commit: "2".repeat(40) },
    recipe: 1,
    network: [],
    settings: {},
    tested: "starts",
    package: {
      path: "packages/before-a-service.tgz",
      sha256: createHash("sha256").update(skill).digest("hex"),
      bytes: skill.length,
    },
  }],
  screens: [screenListed(screen, "1.0.0", "3".repeat(40), "packages/stage-list-1.0.0.tgz")],
  // What this store's reviewers say about anything a device asks for.
  advise: [{
    about: "this-computer",
    say: "no",
    why: "Only allow this for something you run on the hub's own computer yourself.",
  }],
  plugins: [],
};
const key = await newKey();
console.log(`KEY ${key.publicKey}`);
const signed = async (what: unknown) => {
  const list = new TextEncoder().encode(JSON.stringify(what));
  return { list, signature: await sign(list, [key.privateKey]) };
};
let now = await signed(index);
const packages = new Map<string, Uint8Array>([
  ["/packages/skillfully-test-lamp-1.0.0.tgz", bytes],
  ["/packages/before-a-service.tgz", skill],
  ["/packages/stage-list-1.0.0.tgz", screen],
]);
/** What the list says now, so that one thing can be published anew without taking back another. */
let listed: typeof index = index;

async function publishNewer(): Promise<void> {
  const newer = await repacked(bytes, (files) => {
    const theirs = JSON.parse(files["pkg/companion/manifest.json"]);
    theirs.version = "1.1.0";
    files["pkg/companion/manifest.json"] = JSON.stringify(theirs);
  });
  packages.set("/packages/skillfully-test-lamp-1.1.0.tgz", newer);
  listed = {
    ...listed,
    generated: new Date().toISOString(),
    modules: [{
      ...index.modules[0],
      version: "1.1.0",
      // A later version is its author's source at a later commit.
      source: { ...index.modules[0].source, commit: "1".repeat(40) },
      tested: "real-device",
      package: {
        path: "packages/skillfully-test-lamp-1.1.0.tgz",
        sha256: createHash("sha256").update(newer).digest("hex"),
        bytes: newer.length,
      },
    }],
  };
  now = await signed(listed);
}

async function publishNewerSkill(): Promise<void> {
  const newer = await repacked(skill, (files) => {
    const about = JSON.parse(files["before-a-service/plugin.json"]);
    about.version = "1.1.0";
    files["before-a-service/plugin.json"] = JSON.stringify(about);
    files["before-a-service/SKILL.md"] += "\nSay it in one line.\n";
  });
  packages.set("/packages/before-a-service-1.1.0.tgz", newer);
  listed = {
    ...listed,
    generated: new Date().toISOString(),
    skills: [{
      ...index.skills[0],
      version: "1.1.0",
      source: { ...index.skills[0].source, commit: "5".repeat(40) },
      package: {
        path: "packages/before-a-service-1.1.0.tgz",
        sha256: createHash("sha256").update(newer).digest("hex"),
        bytes: newer.length,
      },
    }],
  };
  now = await signed(listed);
}

async function publishNewerScreen(): Promise<void> {
  const newer = await screenOf("1.1.0", "write");
  packages.set("/packages/stage-list-1.1.0.tgz", newer);
  listed = {
    ...listed,
    generated: new Date().toISOString(),
    screens: [screenListed(newer, "1.1.0", "4".repeat(40), "packages/stage-list-1.1.0.tgz")],
  };
  now = await signed(listed);
}

Deno.serve(
  { hostname: "127.0.0.1", port, onListen: () => console.log(`STORE listening on ${port}`) },
  async (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/index.json") return new Response(now.list);
    if (path === "/index.json.sig") return new Response(now.signature);
    if (path === "/publish-newer") {
      await publishNewer();
      return new Response("published 1.1.0");
    }
    if (path === "/publish-newer-skill") {
      await publishNewerSkill();
      return new Response("published the skill's 1.1.0");
    }
    if (path === "/publish-newer-screen") {
      await publishNewerScreen();
      return new Response("published the screen's 1.1.0");
    }
    const pkg = packages.get(path);
    return pkg ? new Response(pkg as BodyInit) : new Response("not found", { status: 404 });
  },
);
