// Speaks the raw protocol, so it can send rows the SDK's types would not let it write.
const arg = (n: string) => Deno.args.find((a) => a.startsWith(`--${n}=`))!.slice(n.length + 3);
const ws = new WebSocket(arg("hub"));
const send = (m: unknown) => ws.send(JSON.stringify(m));
const item = (number: number, title = `Item ${number}`) => ({
  number,
  title,
  kind: "item",
  length: 60,
  part: "during",
  key: "",
});

ws.onopen = () => send({ type: "hello", contract: "1", id: "lister", version: "0.0.1", token: arg("token") });
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.type === "shutdown") Deno.exit(0);
  if (m.type !== "welcome") return;
  send({ type: "health", status: "ok" });
  // Three rows that are kept, one of them without the field its list does not name, and four that do not
  // fit, each for its own reason. And something that is no list at all.
  // A row holding anything but plain values would break the message itself, which is another test.
  send({
    type: "state",
    full: true,
    values: {
      "plan/next/title": "A plan",
      "plan/items": [
        item(1),
        item(2),
        { ...item(3), email: "someone@example.com" }, // a field the definition does not name
        { number: 4, title: "No kind" }, // fields missing
        { ...item(5), length: "a minute" }, // the wrong kind
        item(6, "x".repeat(121)), // text longer than the list allows
        { ...item(7), key: 7 }, // a number where words go
      ],
      "plan/people": "everyone",
    },
  });
  const steps = [
    // The same three rows again: nothing has changed, so nothing is to be said.
    () => send({ type: "state", full: false, values: { "plan/items": [item(1), item(2), item(3)] } }),
    // One more row.
    () =>
      send({ type: "state", full: false, values: { "plan/items": [item(1), item(2), item(3), item(4)] } }),
    // One row more than the list may hold.
    () =>
      send({
        type: "state",
        full: false,
        values: { "plan/items": Array.from({ length: 201 }, (_, i) => item(i + 1)) },
      }),
    () => send({ type: "state", full: false, values: { "plan/next/title": "Done" } }),
  ];
  steps.forEach((step, i) => setTimeout(step, 60 * (i + 1)));
};
