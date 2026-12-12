// The WebSocket protocol as the hub speaks it, a byte at a time.
import { assert, assertEquals } from "./assert.ts";
import {
  BYTES,
  CLOSE,
  closing,
  handshake,
  head,
  type Heard,
  PING,
  PONG,
  Reader,
  sendable,
  TEXT,
} from "../core/websocket.ts";
import { Buffer } from "node:buffer";

/** A frame as a client sends one: masked. `last` false is a part of a message with more to come. */
function sent(
  kind: number,
  body: Uint8Array | string,
  last = true,
  mask = [0x37, 0xfa, 0x21, 0x3d],
): Uint8Array {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const n = bytes.byteLength;
  const top = n < 126 ? [0x80 | n] : n < 65536 ? [0x80 | 126, n >> 8, n & 255] : [
    0x80 | 127,
    0,
    0,
    0,
    0,
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
  ];
  const out = new Uint8Array(1 + top.length + 4 + n);
  out.set([(last ? 0x80 : 0) | kind, ...top, ...mask]);
  for (let i = 0; i < n; i++) out[1 + top.length + 4 + i] = bytes[i] ^ mask[i & 3];
  return out;
}
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
/** The code a reader refuses these bytes with. 0 when it does not. */
function refused(bytes: Uint8Array, most = 1000): number {
  const last = new Reader(most).push(bytes).at(-1);
  return last?.kind === "wrong" ? last.code : 0;
}

Deno.test("the handshake answers the protocol's own example, and refuses what is not one", () => {
  const asked: Record<string, string> = {
    upgrade: "websocket",
    connection: "keep-alive, Upgrade",
    "sec-websocket-version": "13",
    "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  };
  const shake = (over: Record<string, string | null> = {}, method = "GET") =>
    handshake(method, (name) => ({ ...asked, ...over })[name] ?? null);
  const ok = shake();
  // The key and the answer are the ones the protocol's own text gives.
  assert(ok.ok && ok.answer.startsWith("HTTP/1.1 101 ") && ok.answer.endsWith("\r\n\r\n"));
  assert(ok.ok && ok.answer.includes("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n"));
  assert(shake({ upgrade: "WebSocket" }).ok);
  for (
    const [over, status] of [
      [{ upgrade: "h2c" }, 400],
      [{ upgrade: null }, 400],
      [{ connection: "keep-alive" }, 400],
      [{ "sec-websocket-key": "short" }, 400],
      [{ "sec-websocket-key": null }, 400],
      [{ "sec-websocket-version": "8" }, 426],
    ] as [Record<string, string | null>, number][]
  ) {
    const no = shake(over);
    assert(!no.ok && no.status === status, JSON.stringify(over));
  }
  // One that asks for a version there is not is told the one there is.
  const old = shake({ "sec-websocket-version": "8" });
  assert(!old.ok && old.headers["sec-websocket-version"] === "13");
  assert(!shake({}, "POST").ok);
});

Deno.test("what a client sends is read whole, however the bytes arrive", () => {
  // The protocol's own example of a masked "Hello".
  const hello = new Uint8Array([0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58]);
  assertEquals(new Reader(1000).push(hello), [{ kind: "text", text: "Hello" }]);

  const long = "é".repeat(40_000); // 80,000 bytes: a length that takes eight bytes to say
  const all = join(
    sent(TEXT, "one"),
    sent(TEXT, "x".repeat(300)), // a length that takes two
    sent(TEXT, long),
    sent(TEXT, "in "),
    sent(TEXT, "three ", false),
    sent(PING, "are you there"), // a ping may come between the parts of a message
    sent(0, "par", false),
    sent(0, "ts"),
    sent(BYTES, new Uint8Array([0, 255, 7])),
    sent(TEXT, ""),
    sent(PONG, ""),
  );
  const want: Heard[] = [
    { kind: "text", text: "one" },
    { kind: "text", text: "x".repeat(300) },
    { kind: "text", text: long },
    { kind: "text", text: "in " },
    { kind: "ping", bytes: new TextEncoder().encode("are you there") },
    { kind: "text", text: "three parts" },
    { kind: "bytes", bytes: new Uint8Array([0, 255, 7]) },
    { kind: "text", text: "" },
    { kind: "pong" },
  ];
  // All at once, a byte at a time, and in pieces of awkward sizes: the same every way.
  assertEquals(new Reader(100_000).push(all.slice()), want);
  for (const size of [1, 2, 3, 7, 13, 1000, 65_536]) {
    const reader = new Reader(100_000), heard: Heard[] = [];
    for (let at = 0; at < all.byteLength; at += size) heard.push(...reader.push(all.slice(at, at + size)));
    assertEquals(heard, want, `in pieces of ${size}`);
  }
});

Deno.test("a close is read with its code and reason, and nothing after it is", () => {
  const body = (code: number, reason = "") =>
    join(new Uint8Array([code >> 8, code & 255]), new TextEncoder().encode(reason));
  const reader = new Reader(1000);
  assertEquals(
    reader.push(join(sent(TEXT, "bye"), sent(CLOSE, body(4403, "access changed")), sent(TEXT, "more"))),
    [
      { kind: "text", text: "bye" },
      { kind: "close", code: 4403, reason: "access changed" },
    ],
  );
  assertEquals(reader.push(sent(TEXT, "and more")), []);
  // With no code given, it is the code that means none was.
  assertEquals(new Reader(1000).push(sent(CLOSE, "")), [{ kind: "close", code: 1005, reason: "" }]);
  // A code that is half there, or is one that is never sent, is not a close the protocol allows.
  assertEquals(refused(sent(CLOSE, new Uint8Array([3]))), 1002);
  for (const code of [0, 999, 1004, 1005, 1006, 1015, 2999, 5000]) {
    assertEquals(refused(sent(CLOSE, body(code))), 1002);
  }
  assertEquals(refused(sent(CLOSE, join(body(1000), new Uint8Array([0xff])))), 1007);
});

Deno.test("what the protocol does not allow is refused, with the code that says why", () => {
  const unmasked = new Uint8Array([0x81, 0x05, 0x48, 0x65, 0x6c, 0x6c, 0x6f]);
  assertEquals(refused(unmasked), 1002);
  const reserved = sent(TEXT, "x");
  reserved[0] |= 0x40; // the bit that would mean compressed, which was never agreed to
  assertEquals(refused(reserved), 1002);
  assertEquals(refused(sent(3, "x")), 1002); // a kind that does not exist
  assertEquals(refused(sent(11, "x")), 1002);
  assertEquals(refused(sent(0, "x")), 1002); // more of a message that never began
  assertEquals(refused(join(sent(TEXT, "a", false), sent(TEXT, "b"))), 1002); // a new one inside another
  assertEquals(refused(sent(PING, "x".repeat(126))), 1002); // a control frame too long
  assertEquals(refused(sent(PING, "x", false)), 1002); // or in parts
  // Text that is not text.
  assertEquals(refused(sent(TEXT, new Uint8Array([0xc3, 0x28]))), 1007);
  // A character cut in two across parts is whole once the parts are joined.
  const e = new TextEncoder().encode("é");
  assertEquals(new Reader(10).push(join(sent(TEXT, e.slice(0, 1), false), sent(0, e.slice(1)))), [
    { kind: "text", text: "é" },
  ]);
  // Too large: in one frame, across parts, and a length no computer has. Refused from the length alone,
  // before the bytes have come.
  assertEquals(refused(sent(TEXT, "x".repeat(1001))), 1009);
  assertEquals(refused(sent(TEXT, "x".repeat(1001)).slice(0, 8)), 1009);
  assertEquals(refused(join(sent(TEXT, "x".repeat(600), false), sent(0, "x".repeat(600)))), 1009);
  assertEquals(
    refused(new Uint8Array([0x81, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 1, 2, 3, 4])),
    1009,
  );
  assertEquals(refused(sent(TEXT, "x".repeat(1000))), 0);
  // What was whole before it is still heard, and nothing after it is.
  const reader = new Reader(1000);
  assertEquals(reader.push(join(sent(TEXT, "kept"), sent(3, "x"), sent(TEXT, "lost"))), [
    { kind: "text", text: "kept" },
    { kind: "wrong", code: 1002, why: "a frame was of a kind that does not exist" },
  ]);
  assertEquals(reader.push(sent(TEXT, "and this")), []);
  // A mark at the start of text is part of the text.
  assertEquals(new Reader(10).push(sent(TEXT, "﻿hi")), [{ kind: "text", text: "﻿hi" }]);
});

Deno.test("what the hub sends is framed as a server's: not masked, with its length said the short way", () => {
  assertEquals([...head(TEXT, 5)], [0x81, 5]);
  assertEquals([...head(TEXT, 125)], [0x81, 125]);
  assertEquals([...head(TEXT, 126)], [0x81, 126, 0, 126]);
  assertEquals([...head(BYTES, 65_535)], [0x82, 126, 255, 255]);
  assertEquals([...head(TEXT, 65_536)], [0x81, 127, 0, 0, 0, 0, 0, 1, 0, 0]);
  assertEquals([...head(TEXT, 2 ** 32 + 5)], [0x81, 127, 0, 0, 0, 1, 0, 0, 0, 5]);
  assertEquals([...head(PING, 0)], [0x89, 0]);
  assertEquals([...closing()], [0x88, 0]);
  assertEquals([...closing(1000)], [0x88, 2, 3, 232]);
  assertEquals([...closing(4403, "no")], [0x88, 4, 0x11, 0x33, 110, 111]);
  // A reason too long for a close frame is cut where a character ends, and the frame still fits.
  const cut = closing(1001, "é".repeat(100));
  assertEquals([cut.byteLength, cut[1]], [2 + 2 + 122, 124]);
  assertEquals(new TextDecoder("utf-8", { fatal: true }).decode(cut.subarray(4)), "é".repeat(61));
  assert(sendable(1000) && sendable(1001) && sendable(4999) && sendable(3000));
  assert(!sendable(1005) && !sendable(1006) && !sendable(999) && !sendable(5000) && !sendable(1000.5));
});
