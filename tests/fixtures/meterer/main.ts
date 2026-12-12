// Speaks the raw protocol, so it can send what the SDK would not: a meter in its state, and readings for
// meters it does not have.
const arg = (n: string) => Deno.args.find((a) => a.startsWith(`--${n}=`))!.slice(n.length + 3);
const ws = new WebSocket(arg("hub"));
const send = (m: unknown) => ws.send(JSON.stringify(m));
const state = () =>
  send({
    type: "state",
    full: true,
    values: {
      "console/input/1/name": "One",
      "console/input/2/name": "Two",
      "console/input/1/bus/1/level": -90,
      "console/input/2/bus/1/level": -90,
      // A meter is not a value. The hub leaves this out.
      "console/input/1/meter": -3,
    },
  });

let count = 0;
ws.onopen = () =>
  send({ type: "hello", contract: "1", id: "meterer", version: "0.0.1", token: arg("token") });
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.type === "shutdown") Deno.exit(0);
  if (m.type === "resync") return state();
  if (m.type !== "welcome") return;
  send({ type: "health", status: "ok" });
  state();
  // A hundred times a second. The first meter climbs by a tenth of a dB each time and starts again.
  setInterval(() => {
    count++;
    send({
      type: "meters",
      values: {
        "console/input/1/meter": -60 + (count % 600) / 10,
        "console/input/2/meter": -200, // below the least it can read
        "console/input/3/meter": -5, // one more input than it has
        "console/bus/1/meter": -5, // it did not say its buses have meters
      },
    });
  }, 10);
  setInterval(() => send({ type: "health", status: "ok" }), 2000);
};
