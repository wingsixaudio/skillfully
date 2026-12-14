// Run the store's own tests of its plugins against this hub, as it is here. Run from the root of the
// repository.
//
//   deno task downstream                   fetch the store at the change starter.json names as its source,
//                                          and run its tests with this repository as their platform
//   deno task downstream --from=<folder>   use a checkout of the store that is already on this computer, as
//                                          it stands, whatever change it is at
//   deno task downstream --into=<folder>   where to keep the fetched copy. A folder of its own under the
//                                          system's temporary folder unless told
//   deno task downstream --browser=<chromium|webkit>
//                                          run the store's real-browser stories in that browser, and nothing
//                                          else. --shots=<folder> keeps their pictures. Needs Python and
//                                          Playwright
//
// The screens and skills a hub comes with are tested where they live, in the store, against the version of
// the hub the store pins. That finds a screen breaking. This finds the other half: a change to the hub
// breaking a screen it ships, before the change is merged and not when the store next moves its pin.
//
// What is run, in the store's checkout:
//   1. every plugin there is one this hub would accept
//   2. each plugin's own tests
//   3. each plugin's tests against a real hub, which is this one
// and, when a browser is named, each plugin's story in a real browser against this hub, in place of those.
//
// First it is held that the tests are about what this hub ships: at the store's change named, each plugin in
// starter.json is known by the very change the list pins for it.

import { parseStarter } from "../core/starter.ts";

const arg = (name: string) => Deno.args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = Deno.cwd();
const set = parseStarter(await Deno.readTextFile("starter.json"));

const run = async (what: string, cmd: string, args: string[], cwd: string, quiet = false) => {
  if (!quiet) console.log(`\n== ${what}`);
  const done = await new Deno.Command(cmd, {
    args,
    cwd,
    stdout: quiet ? "piped" : "inherit",
    stderr: quiet ? "piped" : "inherit",
  }).output();
  if (!done.success) {
    // The first of what it said is where the reason is. The end is only where it was when it stopped.
    const said = quiet ? new TextDecoder().decode(done.stderr).trim().slice(0, 900) : "";
    throw new Error(`${what}: it failed${said ? `\n${said}` : ""}`);
  }
  return quiet ? new TextDecoder().decode(done.stdout) : "";
};
const real = (path: string) => Deno.realPath(path).catch(() => null);

let store: string;
const from = arg("from")?.replace(/[\\/]$/, "");
if (from) {
  store = from;
  // Someone's own checkout is used as it stands. It is pointed at this hub only if it points nowhere yet.
  const link = await real(`${store}/.platform`);
  if (!link) await Deno.symlink(root, `${store}/.platform`);
  else if (link !== await real(root)) {
    throw new Error(`${store}/.platform is another copy of the hub (${link}), and this would test that one`);
  }
} else {
  if (!set.source) {
    throw new Error('starter.json names no "source": the change to the store its tests are taken from');
  }
  store = arg("into") ??
    `${Deno.env.get("RUNNER_TEMP") ?? Deno.env.get("TMPDIR") ?? "/tmp"}/skillfully-downstream`;
  const at = await run("reading where the copy is", "git", ["rev-parse", "HEAD"], store, true).then(
    (t) => t.trim(),
    () => "",
  );
  if (at !== set.source) {
    await Deno.remove(store, { recursive: true }).catch(() => {});
    await Deno.mkdir(store, { recursive: true });
    await run("making a place for the store's copy", "git", ["init", "-q"], store, true);
    // The whole history: the store knows a plugin by the change that last touched its package.
    await run(`fetching ${set.store} at ${set.source.slice(0, 12)}`, "git", [
      "fetch",
      "-q",
      set.store,
      set.source,
    ], store);
    await run(
      "checking out the store's copy",
      "git",
      ["checkout", "-q", "--detach", "FETCH_HEAD"],
      store,
      true,
    );
  }
  await Deno.remove(`${store}/.platform`).catch(() => {});
  await Deno.symlink(root, `${store}/.platform`);
}

// The tests are about what this hub ships, or they prove nothing about it.
const known = JSON.parse(
  // Allowed to run anything, not only git: where a job has set up Python, the library path it leaves in the
  // environment makes Deno refuse to start any program for a script that may only start one by name.
  await run(
    "asking the store which change each plugin is known by",
    Deno.execPath(),
    ["run", "--allow-read", "--allow-run", "tools/known.ts"],
    store,
    true,
  ),
) as Record<string, string>;
const apart = set.plugins.filter((p) => known[p.id] !== p.commit).map((p) =>
  `${p.id}: this hub comes with the package built from ${p.commit.slice(0, 12)}, and the store there has ${
    known[p.id]?.slice(0, 12) ?? "no such plugin"
  }`
);
if (apart.length) {
  const said =
    `The store's tests ${from ? "in that folder" : "at that change"} are not about what this hub ships.\n  ` +
    apart.join("\n  ");
  // A checkout someone is working in is often ahead. That is said, and its tests are still worth running.
  if (!from) throw new Error(`${said}\nPin both together: deno task starter --pin`);
  console.log(`\n${said}\nRunning them all the same.`);
}

const browser = arg("browser");
if (browser) {
  if (browser !== "chromium" && browser !== "webkit") throw new Error("--browser is chromium or webkit");
  const shots = arg("shots");
  // Pictures are kept where whoever asked said, which is somewhere of theirs and not in the store's copy.
  const kept = shots ? (shots.startsWith("/") ? shots : `${root}/${shots}`) : "";
  await run(`Each plugin's story in ${browser}`, "bash", ["tools/browser.sh", browser, kept], store);
  console.log(
    `\nThe store's browser stories${
      from ? "" : ` at ${set.source!.slice(0, 12)}`
    } pass in ${browser} against this hub.`,
  );
  Deno.exit(0);
}

const platform = ["--config", ".platform/deno.json"];
await run("Every plugin in the store is one this hub would accept", Deno.execPath(), [
  "run",
  ...platform,
  "--allow-read",
  "--allow-env=HOME,DENO_DIR,SYSTEMROOT,LOCALAPPDATA,USERPROFILE",
  "--allow-run",
  ".platform/core/check_plugin.ts",
  "--all",
  "plugins",
], store);
await run("Each plugin's own tests", Deno.execPath(), ["task", "test"], store);
await run("Each plugin's tests against this hub", Deno.execPath(), ["task", "test-hub"], store);
console.log(`\nThe store's plugins${from ? "" : ` at ${set.source!.slice(0, 12)}`} pass against this hub.`);
