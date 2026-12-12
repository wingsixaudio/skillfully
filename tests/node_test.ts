// The hub is moving to Node a piece at a time. This runs the pieces that have already moved under Node
// itself, unchanged, so that "it would run on Node" is something a check says and not something hoped.
//
// Node has to be on the computer, and new enough to run these files as they are. Where it is not, this
// says so and passes: the other tests have held the same files on the runtime the hub has today.
import { assertEquals } from "./assert.ts";
import { run } from "../core/run.ts";
import { ROOT } from "./helpers.ts";

/** Node's version as [major, minor], or null when there is no Node here. */
async function nodeHere(): Promise<[number, number] | null> {
  const said = await run("node", ["--version"], { stdout: "kept" }).catch(() => null);
  const m = said?.success ? /^v(\d+)\.(\d+)\./.exec(new TextDecoder().decode(said.stdout)) : null;
  return m ? [Number(m[1]), Number(m[2])] : null;
}

Deno.test("the files that have moved run under Node itself: the web server, its connections, and starting programs", async () => {
  const node = await nodeHere();
  // Running a .ts file as it is came with Node 22.6.
  if (!node || node[0] < 22 || (node[0] === 22 && node[1] < 6)) {
    console.log(
      `      not run: needs Node 22.6 or newer, and this computer has ${node ? node.join(".") : "none"}`,
    );
    return;
  }
  const out = await run("node", [
    "--experimental-strip-types",
    "--no-warnings",
    `${ROOT}/tests/node/smoke.mjs`,
  ], {
    stdout: "kept",
    stderr: "kept",
  });
  const errors = new TextDecoder().decode(out.stderr).trim();
  assertEquals([out.code, errors], [0, ""]);
  const said = JSON.parse(new TextDecoder().decode(out.stdout).trim().split("\n").at(-1)!);
  assertEquals(said, {
    http: [200, "plain POST", "10", "1"],
    socket: [["hello", "echo:héllo", "echo:xxxxx"], [11, 1_000_000]],
    closed: [1001, "the hub is stopping"],
    run: [true, 0, "out", "err"],
    bad: [false, 3, 0],
    only: [null, "yes"],
    shared: ["the hub's own", "yes"],
    missing: "refused",
    killed: [true, "started", Deno.build.os === "windows" ? true : 137],
    none: [127, 0, true],
  });
});
