// What the hub does for the app that starts it: the Mac app, the Windows app to come.
import { assert, assertEquals } from "./assert.ts";
import { ROOT } from "./helpers.ts";

Deno.test({
  name: "a hub started by an app stops when the app is gone, and keeps its owner's code out of its output",
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const home = await Deno.makeTempDir();
    const port = 20000 + Math.floor(Math.random() * 20000);
    const hub = new Deno.Command(Deno.execPath(), {
      args: [
        "run",
        "--no-prompt",
        "--allow-net",
        "--allow-read",
        "--allow-env=HOME,DENO_DIR,SYSTEMROOT,LOCALAPPDATA,USERPROFILE",
        `--allow-write=${home}`,
        "--allow-run",
        `${ROOT}/core/main.ts`,
        `--home=${home}`,
        `--port=${port}`,
        "--no-store",
        "--no-updates",
        "--stay-with-app",
      ],
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    // The app holds the hub's input open and says nothing through it.
    let status: { pid: number; claimCode: string } | undefined;
    for (let i = 0; i < 200 && !status; i++) {
      await new Promise((r) => setTimeout(r, 100));
      status = await Deno.readTextFile(`${home}/status.json`).then(JSON.parse, () => undefined);
    }
    assert(status, "the hub did not say it was up");
    assertEquals(status.pid, hub.pid);
    assert((await (await fetch(`http://127.0.0.1:${port}/auth/me`)).json()).claimed === false);

    // The app is gone: whatever it held is closed, with no goodbye.
    await hub.stdin.close();
    const done = await Promise.race([
      hub.output(),
      new Promise<null>((r) => setTimeout(() => r(null), 10000)),
    ]);
    if (!done) hub.kill();
    assert(done, "the hub was still running ten seconds after the app that started it was gone");
    assertEquals(done.code, 0);
    const said = new TextDecoder().decode(done.stdout) + new TextDecoder().decode(done.stderr);
    assert(said.includes("Skillfully hub is running"), said);
    assert(!said.includes(status.claimCode), "the first owner's code was written to the hub's output");
    await Deno.remove(home, { recursive: true }).catch(() => {});
  },
});

Deno.test({
  name:
    "a hub is started with a plugin folder from anywhere, and it stands in for one of that name the hub came with",
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const data = await Deno.makeTempDir(), work = await Deno.makeTempDir();
    // Someone's own copy of a screen the hub comes with, and a screen of their own beside it.
    const screen = (id: string) => ({
      kind: "screen",
      id,
      name: id,
      version: "9.9.9",
      contract: "1",
      entry: "index.html",
      uses: { console: "read" },
      abilities: [{ id: "watch", title: "See it", description: "See it.", allows: { console: "read" } }],
    });
    for (const id of ["one-fader", "my-wall"]) {
      await Deno.mkdir(`${work}/${id}`);
      await Deno.writeTextFile(`${work}/${id}/plugin.json`, JSON.stringify(screen(id)));
      await Deno.writeTextFile(`${work}/${id}/index.html`, "<!doctype html><title>Mine</title>");
    }
    const port = 20000 + Math.floor(Math.random() * 20000);
    const hub = new Deno.Command(Deno.execPath(), {
      args: [
        "run",
        "--no-prompt",
        "--allow-net",
        "--allow-read",
        "--allow-env=HOME,DENO_DIR,SYSTEMROOT,LOCALAPPDATA,USERPROFILE",
        `--allow-write=${data}`,
        "--allow-run",
        `${ROOT}/core/main.ts`,
        `--data=${data}`,
        `--port=${port}`,
        "--no-store",
        "--no-updates",
        "--stay-with-app",
        `--plugin=${work}/one-fader`,
        // A trailing separator is how a shell often completes a folder's name.
        `--plugin=${work}/my-wall/`,
      ],
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    let up = false;
    for (let i = 0; i < 200 && !up; i++) {
      await new Promise((r) => setTimeout(r, 100));
      up = await fetch(`http://127.0.0.1:${port}/auth/me`).then((r) =>
        r.body?.cancel().then(() =>
          r.ok
        ), () => false) ??
        false;
    }
    await hub.stdin.close();
    const done = await Promise.race([
      hub.output(),
      new Promise<null>((r) => setTimeout(() => r(null), 10000)),
    ]);
    if (!done) hub.kill();
    assert(up && done, "the hub did not start, or did not stop");
    const said = new TextDecoder().decode(done.stdout) + new TextDecoder().decode(done.stderr);
    assert(said.includes("  screen one-fader") && said.includes("  screen my-wall"), said);
    // Everything else the hub comes with was put in place. The one being worked on was not: the folder
    // named is the one that runs, and nothing of that name was written beside the hub's data.
    const kept = [];
    for await (const e of Deno.readDir(`${data}/plugins`)) kept.push(e.name);
    assert(kept.includes("controls") && kept.includes("canvas"), kept.join(" "));
    assert(!kept.includes("one-fader") && !kept.includes("my-wall"), kept.join(" "));
    await Deno.remove(data, { recursive: true }).catch(() => {});
    await Deno.remove(work, { recursive: true }).catch(() => {});
  },
});

Deno.test({
  name: "a hub started without what it comes with has only what is named, wherever it is run",
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const data = await Deno.makeTempDir();
    const port = 20000 + Math.floor(Math.random() * 20000);
    const hub = new Deno.Command(Deno.execPath(), {
      args: [
        "run",
        "--no-prompt",
        "--allow-net",
        "--allow-read",
        "--allow-env=HOME,DENO_DIR,SYSTEMROOT,LOCALAPPDATA,USERPROFILE",
        `--allow-write=${data}`,
        "--allow-run",
        `${ROOT}/core/main.ts`,
        `--data=${data}`,
        `--port=${port}`,
        "--no-store",
        "--no-updates",
        "--no-starter",
        "--stay-with-app",
        `--plugin=${ROOT}/tests/fixtures/screens/controls`,
      ],
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    let up = false;
    for (let i = 0; i < 200 && !up; i++) {
      await new Promise((r) => setTimeout(r, 100));
      up = await fetch(`http://127.0.0.1:${port}/auth/me`).then((r) =>
        r.body?.cancel().then(() =>
          r.ok
        ), () => false) ??
        false;
    }
    await hub.stdin.close();
    const done = await Promise.race([
      hub.output(),
      new Promise<null>((r) => setTimeout(() => r(null), 10000)),
    ]);
    if (!done) hub.kill();
    assert(up && done, "the hub did not start, or did not stop");
    const said = new TextDecoder().decode(done.stdout) + new TextDecoder().decode(done.stderr);
    // The one screen named, and none of the screens a hub comes with, though their packages are here.
    assertEquals(said.split("\n").filter((l) => l.startsWith("  screen ")), ["  screen controls"]);
    assert(!said.includes("Fetch it with"), "it complained of missing what it was told to do without");
    // Nothing was put beside its data.
    const kept: string[] = [];
    for await (const e of Deno.readDir(`${data}/plugins`)) kept.push(e.name);
    assertEquals(kept, []);
    await Deno.remove(data, { recursive: true }).catch(() => {});
  },
});
