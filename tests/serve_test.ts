// The hub's web server: what it promises the rest of the hub, held against real connections.
import { assert, assertEquals } from "./assert.ts";
import { OPEN, serve, type Socket, upgrade } from "../core/serve.ts";
import { Buffer } from "node:buffer";
import { connect } from "node:net";

const at = (port: number, path = "/") => `http://127.0.0.1:${port}${path}`;
/** Send bytes to a port as they are, and give back everything it says before it closes the connection. */
function raw(port: number, text: string): Promise<string> {
  return new Promise((done, failed) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(text));
    const said: Buffer[] = [];
    socket.on("data", (d: Buffer) => said.push(d));
    socket.on("close", () => done(Buffer.concat(said).toString()));
    socket.on("error", failed);
  });
}
const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  assert(ok(), `never happened: ${what}`);
};

Deno.test("a request reaches the handler as the web's own, and its answer is sent whole", async () => {
  const seen: { method: string; url: string; from: string; body: string; cookie: string | null }[] = [];
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, async (req, from) => {
    seen.push({
      method: req.method,
      url: req.url,
      from: from.address,
      body: await req.text(),
      cookie: req.headers.get("cookie"),
    });
    const headers = new Headers({ "content-type": "text/plain; charset=utf-8", "x-said": "yes" });
    headers.append("set-cookie", "a=1; Path=/");
    headers.append("set-cookie", "b=2; Path=/");
    return new Response("héllo", { status: 201, headers });
  });
  try {
    assert(server.port > 0);
    const res = await fetch(at(server.port, "/some/where?x=1"), {
      method: "POST",
      body: "sent",
      headers: { cookie: "s=1" },
    });
    assertEquals([res.status, await res.text(), res.headers.get("x-said")], [201, "héllo", "yes"]);
    // A body that was all there is sent with its length, and two cookies stay two.
    assertEquals(res.headers.get("content-length"), "6");
    assertEquals(res.headers.getSetCookie(), ["a=1; Path=/", "b=2; Path=/"]);
    assertEquals(seen, [{
      method: "POST",
      url: at(server.port, "/some/where?x=1"),
      from: "127.0.0.1",
      body: "sent",
      cookie: "s=1",
    }]);
    // Asked only for the headers, it sends no body.
    const head = await fetch(at(server.port), { method: "HEAD" });
    assertEquals([head.status, await head.text()], [201, ""]);
  } finally {
    await server.close();
  }
});

Deno.test("a handler that throws is answered 500, and the server goes on answering", async () => {
  let calls = 0;
  const wasError = console.error;
  console.error = () => {};
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, () => {
    if (++calls === 1) throw new Error("broke");
    return new Response("fine");
  });
  try {
    const first = await fetch(at(server.port));
    assertEquals([first.status, await first.text()], [500, "Internal Server Error"]);
    assertEquals(await (await fetch(at(server.port))).text(), "fine");
  } finally {
    console.error = wasError;
    await server.close();
  }
});

Deno.test("an answer that is still being written is sent as it comes, not held until it ends", async () => {
  let more: (text: string | null) => void = () => {};
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode("first\n"));
        more = (text) => text === null ? c.close() : c.enqueue(new TextEncoder().encode(text));
      },
    });
    return new Response(body, { headers: { "content-type": "text/plain" } });
  });
  try {
    const res = await fetch(at(server.port));
    const reader = res.body!.getReader();
    // The first part arrives while the rest has not been written yet.
    assertEquals(new TextDecoder().decode((await reader.read()).value), "first\n");
    more("second\n");
    assertEquals(new TextDecoder().decode((await reader.read()).value), "second\n");
    more(null);
    assert((await reader.read()).done);
  } finally {
    await server.close();
  }
});

Deno.test("what is not a request the hub could answer is refused before the handler sees it", async () => {
  let calls = 0;
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, (req) => {
    calls++;
    return new Response(new URL(req.url).host + " " + new URL(req.url).pathname);
  });
  try {
    // A host that could be read as somewhere else, or as part of a path, is not passed on.
    for (const host of ["evil.example/x", "a@b", "a b", "x?y", ""]) {
      const said = await raw(server.port, `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      assert(said.startsWith("HTTP/1.1 400"), `${host}: ${said.slice(0, 40)}`);
    }
    // Nor is an address in place of a path.
    const whole = await raw(
      server.port,
      "GET http://elsewhere.example/ HTTP/1.1\r\nHost: here\r\nConnection: close\r\n\r\n",
    );
    assert(whole.startsWith("HTTP/1.1 400"), whole.slice(0, 40));
    assertEquals(calls, 0);
    // A path that starts with two slashes stays a path on this host, and is not somewhere else.
    const two = await raw(
      server.port,
      "GET //elsewhere.example/x HTTP/1.1\r\nHost: here:1\r\nConnection: close\r\n\r\n",
    );
    assert(two.endsWith("here:1 //elsewhere.example/x"), two);
  } finally {
    await server.close();
  }
});

Deno.test("a WebSocket is taken by the handler, opens once it has been set up, and carries text both ways", async () => {
  const got: unknown[] = [], order: string[] = [];
  let ours: Socket | undefined, closed: { code: number; reason: string } | undefined;
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, (req) => {
    if (new URL(req.url).pathname !== "/ws") return new Response("no", { status: 403 });
    const { socket, response } = upgrade(req);
    order.push("taken");
    // Set after it was taken, as the hub does. It must still be called.
    socket.onopen = () => {
      order.push("open");
      socket.send("hello from the hub");
    };
    socket.onmessage = (e) => got.push(e.data);
    socket.onclose = (e) => (closed = e);
    ours = socket;
    return response;
  });
  try {
    const heard: string[] = [];
    const ws = new WebSocket(at(server.port, "/ws").replace("http", "ws"));
    ws.onmessage = (e) => heard.push(e.data);
    await new Promise((r) => (ws.onopen = r));
    await until("the hub's hello", () => heard.length === 1);
    assertEquals([order, heard, ours!.readyState], [["taken", "open"], ["hello from the hub"], OPEN]);
    ws.send("héllo");
    ws.send(new Uint8Array([1, 2, 3]));
    await until("both messages", () => got.length === 2);
    // Text is a string. Anything else is bytes, for the hub to refuse in its own words.
    assertEquals(got[0], "héllo");
    assert(got[1] instanceof Uint8Array && got[1].length === 3);
    // Closed by the hub with a reason, the other end hears it, and so does the hub.
    const told = new Promise<CloseEvent>((r) => (ws.onclose = r));
    ours!.close(4403, "access changed");
    const end = await told;
    assertEquals([end.code, end.reason], [4403, "access changed"]);
    await until("the hub hears its own close", () => closed !== undefined);
    assertEquals(closed, { code: 4403, reason: "access changed" });
    // Sending on what is closed does nothing, and does not throw.
    ours!.send("too late");
    assert(ours!.readyState !== OPEN);

    // A request for a WebSocket that the handler does not take is answered like any other, and closed.
    const refused = await raw(
      server.port,
      "GET /elsewhere HTTP/1.1\r\nHost: here\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
    );
    assert(refused.startsWith("HTTP/1.1 403") && refused.endsWith("\r\n\r\nno"), refused);
    // And an ordinary request cannot be taken as one.
    let threw = false;
    try {
      upgrade(new Request("http://here/ws"));
    } catch {
      threw = true;
    }
    assert(threw);
  } finally {
    await server.close();
  }
});

Deno.test("messages sent together are handed over one turn at a time, in order, and large ones whole", async () => {
  const seen: string[] = [];
  let busy = false, overlapped = false, ours: Socket | undefined;
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, (req) => {
    const { socket, response } = upgrade(req);
    ours = socket;
    socket.onmessage = async (e) => {
      // What one message sets going, with no waiting on anything outside, is done before the next is seen.
      if (busy) overlapped = true;
      busy = true;
      await Promise.resolve();
      await Promise.resolve();
      seen.push(String(e.data).slice(0, 20));
      busy = false;
    };
    return response;
  });
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    const back: string[] = [];
    ws.onmessage = (e) => back.push(e.data);
    await new Promise((r) => (ws.onopen = r));
    const big = "é".repeat(600_000);
    for (const text of ["one", "two", "three", big, "five"]) ws.send(text);
    await until("all five", () => seen.length === 5);
    assertEquals(seen, ["one", "two", "three", big.slice(0, 20), "five"]);
    assert(!overlapped);
    // And a large one goes back the other way whole.
    ours!.send(big);
    await until("it comes back", () => back.length === 1);
    assert(back[0] === big);
    ws.close();
  } finally {
    await server.close();
  }
});

Deno.test("a client that breaks the protocol is told why and closed", async () => {
  let closed: { code: number; reason: string } | undefined;
  const got: unknown[] = [];
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, (req) => {
    const { socket, response } = upgrade(req);
    socket.onmessage = (e) => got.push(e.data);
    socket.onclose = (e) => (closed = e);
    return response;
  });
  try {
    // A handshake, a good message, and then a frame that is not masked, which no real client sends.
    const good = [0x81, 0x82, 1, 2, 3, 4, 0x68 ^ 1, 0x69 ^ 2];
    const said = await new Promise<Buffer>((done) => {
      const wire = connect(server.port, "127.0.0.1", () => {
        wire.write(
          "GET / HTTP/1.1\r\nHost: here\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
        );
        wire.write(new Uint8Array([...good, 0x81, 0x02, 0x68, 0x69]));
      });
      const all: Buffer[] = [];
      wire.on("data", (d: Buffer) => all.push(d));
      wire.on("end", () => wire.end());
      wire.on("close", () => done(Buffer.concat(all)));
    });
    const text = said.toString("latin1");
    const frames = said.subarray(text.indexOf("\r\n\r\n") + 4);
    // What came back after the handshake is one close frame: the code for a broken protocol, and why.
    assert(text.startsWith("HTTP/1.1 101 "));
    assertEquals([frames[0], frames.readUInt16BE(2), frames.subarray(4).toString()], [
      0x88,
      1002,
      "a frame was not masked",
    ]);
    await until("the hub's side is over", () => closed !== undefined);
    // The message before it was still handed over, and the connection is counted as lost, not closed well.
    assertEquals([got, closed!.code], [["hi"], 1006]);
  } finally {
    await server.close();
  }
});

Deno.test("a socket whose other end has gone quiet is found and closed", async () => {
  let closed: { code: number } | undefined, opened = 0;
  const server = await serve({ hostname: "127.0.0.1", port: 0, askEveryMs: 40 }, (req) => {
    const { socket, response } = upgrade(req);
    socket.onopen = () => opened++;
    socket.onclose = (e) => (closed = e);
    return response;
  });
  try {
    // One that answers when asked stays open.
    const alive = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    let aliveClosed = false;
    alive.onclose = () => (aliveClosed = true);
    await new Promise((r) => (alive.onopen = r));
    // One that shook hands and then never says another word: bytes on a wire, with nothing behind them.
    const quiet = connect(server.port, "127.0.0.1", () =>
      quiet.write(
        "GET / HTTP/1.1\r\nHost: here\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      ));
    let ended = false;
    quiet.on("data", () => {});
    quiet.on("close", () => (ended = true));
    quiet.on("error", () => {});
    await until("both are open", () => opened === 2);
    await until("the quiet one is closed", () => ended && closed !== undefined);
    assertEquals(closed!.code, 1006);
    assert(!aliveClosed && alive.readyState === WebSocket.OPEN);
    alive.close();
    await until("the other is closed by its own end", () => aliveClosed);
  } finally {
    await server.close();
  }
});

Deno.test("closing the server closes every socket and leaves nothing behind", async () => {
  let closedHere = 0;
  const server = await serve({ hostname: "127.0.0.1", port: 0 }, (req) => {
    const { socket, response } = upgrade(req);
    socket.onclose = () => closedHere++;
    return response;
  });
  const ends: Promise<unknown>[] = [];
  for (let i = 0; i < 3; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    await new Promise((r) => (ws.onopen = r));
    ends.push(new Promise((r) => (ws.onclose = r)));
  }
  await server.close();
  await Promise.all(ends);
  assertEquals(closedHere, 3);
  // Nothing is listening any more.
  let refused = false;
  await fetch(at(server.port)).then((r) => r.body?.cancel()).catch(() => (refused = true));
  assert(refused);
});
