// Fetch what a hub comes with: the screens and skills starter.json names, which live in the store and
// are kept out of this repository. Run from the root of the repository.
//
//   deno task starter                  fetch any package that is not here, hold each to starter.json, and
//                                      unpack them into starter/<id>/ for the tests and for a hub run from
//                                      its source
//   deno task starter --from=<folder>  take the packages from a folder (<folder>/<id>.tgz), not the network
//   deno task starter --check          fetch nothing. Exit 1 unless every package is here and is the one named
//   deno task starter --pin            rewrite starter.json to what the store lists now for the same plugins
//   deno task starter --pin --add=<id> the same, and name one more
//   deno task starter --source         change only where the plugins' tests are taken from, to the store's
//                                      newest change. For when a plugin's tests changed and its package did not
//
// --pin also writes down the store's newest change as the list's "source": where the plugins' own tests are
// taken from when they are run against this hub (tools/downstream.ts). --source=<commit> names another, with
// --pin or alone. Alone, nothing else in the file is touched and the store's list is not read.
//
// A package is trusted for one reason: its bytes have the checksum that starter.json gives, and that file
// is reviewed like any other change here. Where the bytes came from does not matter, so a mirror or a copy
// on a stick serves as well as the store.
//
// --pin reads the store's signed list with the hub's own reader, so a hub and this tool agree on what the
// store says. It changes one file and fetches no package: run the plain command after it.

import { createHash } from "node:crypto";
import { writeScreenTo, writeSkillTo } from "../core/packages.ts";
import { parseStarter, type StarterEntry, starterPackage, type StarterSet } from "../core/starter.ts";
import { Store, STORE_KEYS, STORE_URL, type StoreModule } from "../core/store.ts";

const arg = (name: string) => Deno.args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const LIST = "starter.json", DIR = "starter";
/** Set once nothing at all could be reached, so the rest are not each waited for. */
let unreachable = false;

const set: StarterSet = parseStarter(await Deno.readTextFile(LIST));
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

if (Deno.args.includes("--pin")) {
  await pin();
  Deno.exit(0);
}
if (Deno.args.includes("--source") || arg("source")) {
  await moveSource();
  Deno.exit(0);
}

const from = arg("from")?.replace(/[\\/]$/, "");
const checkOnly = Deno.args.includes("--check");
await Deno.mkdir(DIR, { recursive: true });
let failed = 0;
for (const entry of set.plugins) {
  const file = `${DIR}/${entry.id}.tgz`;
  try {
    const here: Uint8Array | null = await Deno.readFile(file).catch(() => null);
    // One that is here and is not the one named was pinned to something else since. Fetched again.
    let bytes: Uint8Array, got = "already here";
    if (here && sha(here) === entry.sha256) bytes = here;
    else {
      if (checkOnly) throw new Error("its package is not here, or is not the one starter.json names");
      bytes = from ? await Deno.readFile(`${from}/${entry.id}.tgz`) : await fetched(entry);
      got = from ? `from ${from}` : "fetched";
    }
    const pkg = await starterPackage(entry, bytes);
    if (got !== "already here") {
      // Written beside it and moved into place, so a fetch that is cut short leaves nothing that looks whole.
      await Deno.writeFile(`${file}.part`, bytes);
      await Deno.rename(`${file}.part`, file);
    }
    // Unpacked the way a hub writes one it is given, for the tests that start a hub with it. One that is
    // already unpacked from this package is left alone, so running this again changes nothing.
    const dir = `${DIR}/${entry.id}`, mark = `${DIR}/${entry.id}.unpacked`;
    if (await Deno.readTextFile(mark).catch(() => "") !== entry.sha256) {
      if (checkOnly) throw new Error("it is not unpacked from the package starter.json names");
      await Deno.remove(dir, { recursive: true }).catch(() => {});
      if (pkg.kind === "screen") await writeScreenTo(pkg, dir);
      else await writeSkillTo(pkg, dir);
      await Deno.writeTextFile(mark, entry.sha256);
    }
    console.log(`OK    ${entry.kind} ${entry.id} ${entry.version} (${got})`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${entry.id}\n      ${(err as Error).message}`);
  }
}
// Whatever else is in the folder was named once and is not now.
const named = new Set(set.plugins.flatMap((p) => [p.id, `${p.id}.tgz`, `${p.id}.unpacked`]));
for await (const e of Deno.readDir(DIR)) {
  if (!named.has(e.name) && !checkOnly) await Deno.remove(`${DIR}/${e.name}`, { recursive: true });
}
if (failed) {
  console.log(
    `\n${failed} of what a hub comes with could not be put in place. The packages are kept at the addresses` +
      ` in ${LIST}; with no network, take them from a folder with --from=<folder>.`,
  );
}
Deno.exit(failed ? 1 : 0);

/** One package from where the store keeps it. What arrives is checked by whoever asked. */
async function fetched(entry: StarterEntry): Promise<Uint8Array> {
  let last: unknown;
  // Tried again, since one dropped connection should not fail a whole check. Once nothing at all could be
  // reached, the rest are asked for once each, so a computer with no network is told so quickly.
  for (let attempt = 0; attempt < (unreachable ? 1 : 3); attempt++) {
    try {
      const res = await fetch(entry.url, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`${entry.url} answered ${res.status}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length !== entry.bytes) {
        throw new Error(`${entry.url} sent ${bytes.length} bytes, and ${LIST} says ${entry.bytes}`);
      }
      return bytes;
    } catch (err) {
      last = err;
      if (!unreachable && attempt < 2) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  if (last instanceof TypeError) unreachable = true;
  throw last;
}

/** Rewrite starter.json to the packages the store lists now. */
async function pin(): Promise<void> {
  const url = arg("store") ?? STORE_URL;
  const keys = arg("store")
    ? Deno.args.filter((a) => a.startsWith("--store-key=")).map((a) => a.slice(12))
    : STORE_KEYS;
  if (!keys.length) throw new Error("a store other than the hub's own needs --store-key=<its public key>");
  const store = new Store(url, keys);
  await store.list();
  const kinds = new Map(set.plugins.map((p) => [p.id, p.kind]));
  const add = arg("add");
  const ids = [...new Set([...set.plugins.map((p) => p.id), ...(add ? [add] : [])])].sort();
  const plugins: StarterEntry[] = [];
  for (const id of ids) {
    const screen = store.listedScreen(id), skill = store.listedSkill(id);
    const listed: StoreModule | undefined = kinds.get(id) === "skill"
      ? skill
      : kinds.get(id) === "screen"
      ? screen
      : screen ?? skill;
    if (!listed) throw new Error(`the store lists no screen or skill called ${id}`);
    if (!listed.package.url) throw new Error(`the store does not say where the package for ${id} is kept`);
    const was = set.plugins.find((p) => p.id === id);
    const now: StarterEntry = {
      id,
      kind: listed === skill ? "skill" : "screen",
      version: listed.version,
      commit: listed.source.commit,
      recipe: listed.recipe,
      license: listed.license,
      tested: listed.tested,
      url: listed.package.url,
      sha256: listed.package.sha256,
      bytes: listed.package.bytes,
    };
    plugins.push(now);
    console.log(
      !was
        ? `added    ${id} ${now.version}`
        : was.sha256 === now.sha256
        ? `the same ${id} ${now.version}`
        : `changed  ${id} ${was.version} -> ${now.version}`,
    );
  }
  // The store's repository, as its own list names it.
  const repo = store.listedScreen(ids[0])?.source.repo ?? store.listedSkill(ids[0])?.source.repo ?? set.store;
  // Where the plugins' tests are taken from: the change named, or the newest on the store's main branch.
  let source = arg("source") ?? set.source;
  if (!arg("source") && !arg("store")) source = await newestChange(repo);
  if (source && !/^[0-9a-f]{40}$/.test(source)) throw new Error("--source is not one whole commit");
  await Deno.writeTextFile(
    LIST,
    JSON.stringify({ store: repo, ...(source ? { source } : {}), plugins }, null, 2) + "\n",
  );
  if (source) console.log(`tests     from ${source.slice(0, 12)}. Check them with: deno task downstream`);
}

/** The newest change on the main branch of the store's repository. */
async function newestChange(repo: string): Promise<string> {
  const out = await new Deno.Command("git", { args: ["ls-remote", repo, "refs/heads/main"], stdout: "piped" })
    .output();
  const newest = new TextDecoder().decode(out.stdout).split(/\s/)[0];
  if (!out.success || !/^[0-9a-f]{40}$/.test(newest)) {
    throw new Error(`the newest change to ${repo} could not be read`);
  }
  return newest;
}

/**
 * Change only where the plugins' tests are taken from. The packages a hub comes with stay exactly as they
 * are named, so this is the whole of what a hub needs when a plugin's tests changed and its package did not.
 */
async function moveSource(): Promise<void> {
  const source = arg("source") ?? await newestChange(set.store);
  if (!/^[0-9a-f]{40}$/.test(source)) throw new Error("--source is not one whole commit");
  // The file as it is written, so nothing else in it moves.
  const { store, source: was, plugins, ...rest } = JSON.parse(await Deno.readTextFile(LIST));
  await Deno.writeTextFile(LIST, JSON.stringify({ store, source, plugins, ...rest }, null, 2) + "\n");
  console.log(
    was === source
      ? `tests     already from ${source.slice(0, 12)}`
      : `tests     from ${source.slice(0, 12)}${was ? `, were from ${String(was).slice(0, 12)}` : ""}. ` +
        "Check them with: deno task downstream",
  );
}
