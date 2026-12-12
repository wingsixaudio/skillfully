// Starting other programs: what the hub is promised about how they start, what they are given, and how they end.
import { assert, assertEquals } from "./assert.ts";
import { ownProgram, run, start } from "../core/run.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
/** A small program for this runtime, as text. */
const program = (code: string) => ["eval", "--no-lock", code];

Deno.test("a program run to its end gives back what it printed, its errors, and how it ended", async () => {
  const ok = await run(ownProgram(), program(`console.log("out"); console.error("err");`), {
    stdout: "kept",
    stderr: "kept",
  });
  assertEquals([ok.success, ok.code, text(ok.stdout).trim(), text(ok.stderr).trim()], [
    true,
    0,
    "out",
    "err",
  ]);
  const bad = await run(ownProgram(), program(`Deno.exit(3)`), { stdout: "kept" });
  assertEquals([bad.success, bad.code], [false, 3]);
  // What was not asked to be kept is not.
  const quiet = await run(ownProgram(), program(`console.log("out")`));
  assertEquals([quiet.success, quiet.stdout.length, quiet.stderr.length], [true, 0, 0]);
  // A great deal printed is all there, not only what fit at first.
  const much = await run(ownProgram(), program(`console.log("x".repeat(2_000_000))`), { stdout: "kept" });
  assertEquals(text(much.stdout).trim().length, 2_000_000);
  // One that does not exist cannot be run, and says so by refusing.
  let refused = false;
  await run("skillfully-no-such-program", []).catch(() => (refused = true));
  assert(refused);
});

Deno.test("a program is given the surroundings it is handed, and with `only`, nothing else", async () => {
  Deno.env.set("SKILLFULLY_TEST_SECRET", "the hub's own");
  try {
    const show = program(
      `console.log(JSON.stringify([Deno.env.get("SKILLFULLY_TEST_SECRET") ?? null, Deno.env.get("GIVEN") ?? null]))`,
    );
    // The paths a program needs to start at all are still handed over, as the hub does for a driver.
    const needed = Object.fromEntries(
      ["HOME", "DENO_DIR", "SYSTEMROOT", "LOCALAPPDATA", "USERPROFILE", "PATH"].flatMap((k) =>
        Deno.env.get(k) ? [[k, Deno.env.get(k)!]] : []
      ),
    );
    const only = await run(ownProgram(), show, {
      only: true,
      env: { ...needed, GIVEN: "yes" },
      stdout: "kept",
    });
    assertEquals(JSON.parse(text(only.stdout)), [null, "yes"]);
    const shared = await run(ownProgram(), show, { env: { GIVEN: "yes" }, stdout: "kept" });
    assertEquals(JSON.parse(text(shared.stdout)), ["the hub's own", "yes"]);
  } finally {
    Deno.env.delete("SKILLFULLY_TEST_SECRET");
  }
});

Deno.test("a program left running says what it writes to its errors, can be ended, and ends as a number", async () => {
  const child = start(ownProgram(), program(`console.error("started"); setInterval(() => {}, 1000);`), {
    stderr: "kept",
  });
  assert(child.pid > 0);
  let said = "";
  const reading = (async () => {
    for await (const chunk of child.errors) said += text(chunk);
  })();
  for (let i = 0; i < 400 && !said.includes("started"); i++) await new Promise((r) => setTimeout(r, 25));
  assert(said.includes("started"), said);
  child.kill("SIGKILL");
  const { code } = await child.ended;
  await reading;
  // Ended from outside: not its own number. Where there are signals, it is 128 and the signal's.
  assert(code !== 0);
  if (Deno.build.os !== "windows") assertEquals(code, 137);
  // Ending one that is already over does nothing.
  child.kill();

  // One that ends by itself gives its own number, and what it said last is all read.
  const short = start(ownProgram(), program(`console.error("bye"); Deno.exit(7)`), { stderr: "kept" });
  let last = "";
  for await (const chunk of short.errors) last += text(chunk);
  assertEquals([(await short.ended).code, last.trim()], [7, "bye"]);

  // One that cannot be started ends at once with 127, and why is where its errors would have been.
  const none = start("skillfully-no-such-program", [], { stderr: "kept" });
  let why = "";
  for await (const chunk of none.errors) why += text(chunk);
  assertEquals([(await none.ended).code, none.pid], [127, 0]);
  assert(why.length > 0);
});
