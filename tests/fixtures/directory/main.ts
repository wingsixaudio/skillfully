// A device that only knows people. It has no plan and no board: it stands for a directory or a group chat.
const arg = (n: string) => Deno.args.find((a) => a.startsWith(`--${n}=`))!.slice(n.length + 3);
const ws = new WebSocket(arg("hub"));
const send = (m: unknown) => ws.send(JSON.stringify(m));
const EVERYONE = [
  { id: "u1", name: "Ada Okafor", group: "Band" },
  { id: "u9", name: "Gus Moreau" },
  // Nothing to know them by, and nothing to call them: neither can be offered.
  { id: "", name: "Nobody" },
  { id: "u3", name: " " },
];

ws.onopen = () =>
  send({ type: "hello", contract: "1", id: "directory", version: "0.0.1", token: arg("token") });
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.type === "shutdown") Deno.exit(0);
  if (m.type === "resync" || m.type === "welcome") {
    send({ type: "state", full: true, values: { "people/everyone": EVERYONE } });
    send({ type: "health", status: "ok" });
  }
};
