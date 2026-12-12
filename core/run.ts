// Starting other programs: drivers, and the few small tools the hub leans on.
//
// This is the one place the hub starts a program. What a driver is allowed is not decided here: whoever
// starts one says which program to run and with what, and this runs exactly that.
//
// Underneath is `node:child_process`, which every runtime the hub could run on has, with one exception
// that is kept inside this file. On the runtime the hub has today, `node:child_process` reads a setting
// from the program's surroundings every time it starts something. A hub is started by a small program
// that is not itself updated, with a fixed list of what it may read there, and that setting is not on it.
// So on that runtime its own way of starting a program is used. Both ways are held to the same tests: this
// runtime's by the ordinary ones, and Node's by `tests/node_test.ts`, which runs this file under Node.
//
// What this file promises the rest of the hub:
//   - A program is given the surroundings it is handed and nothing else of the hub's own, when asked.
//   - How a program ended is always a number: its own, or 128 and the signal that ended it, as a shell
//     says it. One that could not be started at all ends with 127, and says why where its errors go.
//   - Nothing is left open: when a program is over, so is everything that was reading from it.

import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { constants } from "node:os";
import process from "node:process";

export interface How {
  /** The folder it is started in. */
  cwd?: string;
  /** Its surroundings. With `only`, these and nothing of the hub's own. */
  env?: Record<string, string>;
  only?: boolean;
  /** What becomes of what it prints, and of its errors. Not kept unless asked for. */
  stdout?: "kept" | "dropped" | "shown";
  stderr?: "kept" | "dropped" | "shown";
}

/** A program that was started and is left running. */
export interface Running {
  /** 0 when it could not be started. */
  readonly pid: number;
  /** How it ended. Never refuses. */
  readonly ended: Promise<{ code: number }>;
  /** What it writes to its errors, when that is kept. Ends when the program does. */
  readonly errors: AsyncIterable<Uint8Array>;
  /** End it. Does nothing to one that is already over. */
  kill(signal?: "SIGKILL" | "SIGTERM" | "SIGINT"): void;
}

/** The program this hub itself is run by. A driver written for the same runtime is run by it too. */
export const ownProgram = (): string => process.execPath;

const pipe = (what: How["stdout"]) => what === "kept" ? "pipe" : what === "shown" ? "inherit" : "ignore";
const surroundings = (how: How) => how.only ? { ...how.env } : { ...process.env, ...how.env };

/** How a program ended, as one number. */
function codeOf(code: number | null, signal: string | null): number {
  if (code !== null) return code;
  const n = signal ? (constants.signals as Record<string, number>)[signal] : undefined;
  return 128 + (n ?? 0);
}

/** Whether this is the runtime whose own way of starting a program has to be used. See the top of this file. */
const own = typeof Deno !== "undefined";
const piped = (what: How["stdout"]) => what === "kept" ? "piped" : what === "shown" ? "inherit" : "null";

function startOwn(program: string, args: string[], how: How): Running {
  let child: Deno.ChildProcess;
  try {
    child = new Deno.Command(program, {
      args,
      cwd: how.cwd,
      clearEnv: !!how.only,
      env: how.env,
      stdin: "null",
      stdout: piped(how.stdout),
      stderr: piped(how.stderr),
    }).spawn();
  } catch (err) {
    // It could not be started. That is an ending like any other, with why where its errors would be.
    const why = new TextEncoder().encode((err as Error).message);
    return {
      pid: 0,
      ended: Promise.resolve({ code: 127 }),
      errors: (async function* () {
        yield why;
      })(),
      kill() {},
    };
  }
  let over = false;
  const ended = child.status.then((s) => {
    over = true;
    return { code: s.code };
  });
  const errors = (async function* () {
    if (how.stderr !== "kept") return;
    try {
      for await (const chunk of child.stderr) yield chunk;
    } catch {
      // Cut off part way, because the program was ended from outside.
    }
  })();
  return {
    pid: child.pid,
    ended,
    errors,
    kill(signal = "SIGKILL") {
      if (over) return;
      try {
        child.kill(signal);
      } catch { /* already gone */ }
    },
  };
}

/** Start a program and leave it running. */
export function start(program: string, args: string[], how: How = {}): Running {
  if (own) return startOwn(program, args, how);
  const child = spawn(program, args, {
    cwd: how.cwd,
    env: surroundings(how),
    stdio: ["ignore", pipe(how.stdout), pipe(how.stderr)],
    // On Windows, no window of its own.
    windowsHide: true,
  });
  let refused: Error | undefined;
  const ended = new Promise<{ code: number }>((done) => {
    child.once("error", (err: Error) => {
      // One that never started has nothing more to wait for. Any other trouble is followed by its ending.
      if (child.pid !== undefined) return;
      refused ??= err;
      done({ code: 127 });
    });
    child.once("exit", (code: number | null, signal: string | null) => done({ code: codeOf(code, signal) }));
  });
  // Read as it comes and handed on in order. A program that is ended from outside can have its errors cut
  // off part way, which is an ending like any other and never a failure of the hub's.
  const waiting: Uint8Array[] = [];
  let over = !child.stderr, wake: (() => void) | undefined;
  const more = () => {
    wake?.();
    wake = undefined;
  };
  child.stderr?.on("data", (chunk: Buffer) => {
    waiting.push(new Uint8Array(chunk));
    more();
  });
  for (const last of ["end", "close", "error"]) {
    child.stderr?.once(last, () => {
      over = true;
      more();
    });
  }
  const errors = (async function* () {
    for (;;) {
      while (waiting.length) yield waiting.shift()!;
      if (over) break;
      await new Promise<void>((woken) => (wake = woken));
    }
    // One that never started has nothing to say for itself, so why is said for it.
    await ended;
    if (refused) yield new TextEncoder().encode(refused.message);
  })();
  return {
    pid: child.pid ?? 0,
    ended,
    errors,
    kill(signal = "SIGKILL") {
      if (child.exitCode !== null || child.signalCode !== null) return;
      try {
        child.kill(signal);
      } catch { /* already gone */ }
    },
  };
}

/** Run a program to its end. Refuses only when it could not be started at all. */
export async function run(
  program: string,
  args: string[],
  how: How = {},
): Promise<{ success: boolean; code: number; stdout: Uint8Array; stderr: Uint8Array }> {
  if (own) {
    return await new Deno.Command(program, {
      args,
      cwd: how.cwd,
      clearEnv: !!how.only,
      env: how.env,
      stdin: "null",
      stdout: piped(how.stdout),
      stderr: piped(how.stderr),
    }).output().then((out) => ({
      success: out.success,
      code: out.code,
      stdout: how.stdout === "kept" ? out.stdout : new Uint8Array(),
      stderr: how.stderr === "kept" ? out.stderr : new Uint8Array(),
    }));
  }
  return await new Promise((done, failed) => {
    const child = spawn(program, args, {
      cwd: how.cwd,
      env: surroundings(how),
      stdio: ["ignore", pipe(how.stdout), pipe(how.stderr)],
      windowsHide: true,
    });
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout?.on("data", (d: Buffer) => out.push(d));
    child.stderr?.on("data", (d: Buffer) => err.push(d));
    child.once("error", failed);
    // Closed, not only ended: everything it printed has been read by then.
    child.once("close", (code: number | null, signal: string | null) => {
      const n = codeOf(code, signal);
      done({
        success: n === 0,
        code: n,
        stdout: new Uint8Array(Buffer.concat(out)),
        stderr: new Uint8Array(Buffer.concat(err)),
      });
    });
  });
}
