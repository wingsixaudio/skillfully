// Run by Node itself, from tests/node_test.ts: the hub's files that already run under Node, unchanged.
// Prints one line of JSON saying what happened.
import process from "node:process";
import { serve, upgrade } from "../../core/serve.ts";
import { ownProgram, run, start } from "../../core/run.ts";

const text = (bytes) => new TextDecoder().decode(bytes);
const out = {};

// --- The web server and a connection that stays open ---
const got = [];
const server = await serve({ hostname: "127.0.0.1", port: 0 }, (req) => {
  if (new URL(req.url).pathname !== "/ws") {
    return new Response("plain " + req.method, { headers: { "x-a": "1" } });
  }
  const { socket, response } = upgrade(req);
  socket.onopen = () => socket.send("hello");
  socket.onmessage = (e) => {
    got.push(e.data.length);
    socket.send("echo:" + e.data.slice(0, 5));
  };
  return response;
});
const res = await fetch(`http://127.0.0.1:${server.port}/x`, { method: "POST", body: "b" });
out.http = [res.status, await res.text(), res.headers.get("content-length"), res.headers.get("x-a")];
const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
const heard = [];
ws.onmessage = (e) => heard.push(e.data);
await new Promise((r) => (ws.onopen = r));
ws.send("héllo wörld");
ws.send("x".repeat(1_000_000));
for (let i = 0; i < 400 && heard.length < 3; i++) await new Promise((r) => setTimeout(r, 10));
out.socket = [heard, got];
const closed = new Promise((r) => (ws.onclose = (e) => r([e.code, e.reason])));
await server.close();
out.closed = await closed;

// --- Starting programs ---
const node = ownProgram();
const ok = await run(node, ["-e", `console.log("out"); console.error("err")`], {
  stdout: "kept",
  stderr: "kept",
});
out.run = [ok.success, ok.code, text(ok.stdout).trim(), text(ok.stderr).trim()];
const bad = await run(node, ["-e", "process.exit(3)"]);
out.bad = [bad.success, bad.code, bad.stdout.length];
process.env.SKILLFULLY_TEST_SECRET = "the hub's own";
const show = [
  "-e",
  `console.log(JSON.stringify([process.env.SKILLFULLY_TEST_SECRET ?? null, process.env.GIVEN ?? null]))`,
];
const needed = Object.fromEntries(
  ["SYSTEMROOT", "PATH"].flatMap((k) => process.env[k] ? [[k, process.env[k]]] : []),
);
out.only = JSON.parse(
  text((await run(node, show, { only: true, env: { ...needed, GIVEN: "yes" }, stdout: "kept" })).stdout),
);
out.shared = JSON.parse(text((await run(node, show, { env: { GIVEN: "yes" }, stdout: "kept" })).stdout));
out.missing = await run("skillfully-no-such-program", []).then(() => "ran", () => "refused");

const child = start(node, ["-e", `console.error("started"); setInterval(() => {}, 1000)`], {
  stderr: "kept",
});
let said = "";
const reading = (async () => {
  for await (const chunk of child.errors) said += text(chunk);
})();
for (let i = 0; i < 400 && !said.includes("started"); i++) await new Promise((r) => setTimeout(r, 25));
child.kill("SIGKILL");
const { code } = await child.ended;
await reading;
out.killed = [child.pid > 0, said.trim(), process.platform === "win32" ? code !== 0 : code];
const none = start("skillfully-no-such-program", [], { stderr: "kept" });
let why = "";
for await (const chunk of none.errors) why += text(chunk);
out.none = [(await none.ended).code, none.pid, why.length > 0];

console.log(JSON.stringify(out));
