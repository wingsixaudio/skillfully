// The WebSocket protocol as a server speaks it (RFC 6455): the handshake, and frames in and out.
//
// This file is only the protocol. It opens nothing and holds no connection: bytes go in and what they
// say comes out, so every rule in it can be tested a byte at a time. `serve.ts` is what puts it on a
// connection.
//
// It is here, and is not a library, for one reason. The hub is started by a small program that is not
// itself updated, with a fixed list of what the hub may read from its surroundings. The library everyone
// uses reads two settings from there as it loads, which a hub started that way is refused, so a hub that
// used it could not be started by a launcher already installed. The protocol has not changed since 2011
// and is small.
//
// What is spoken: text and bytes, messages in parts, ping, pong and close. No extensions, so no
// compression, and no named protocols on top.

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

/** The kinds of frame. */
export const TEXT = 1, BYTES = 2, CLOSE = 8, PING = 9, PONG = 10;

/** Something the other end did that the protocol does not allow, with the code to close the connection with. */
class Wrong extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** One thing the other end said. */
export type Heard =
  | { kind: "text"; text: string }
  | { kind: "bytes"; bytes: Uint8Array }
  | { kind: "ping"; bytes: Uint8Array }
  | { kind: "pong" }
  /** `code` is 1005 when it gave none. */
  | { kind: "close"; code: number; reason: string }
  /** It did something the protocol does not allow. Always the last thing heard. */
  | { kind: "wrong"; code: number; why: string };

/**
 * Look at a request that asks to become a WebSocket. Gives the lines to answer with when it may, and
 * what to refuse it with when it may not.
 */
export function handshake(
  method: string,
  header: (name: string) => string | null,
): { ok: true; answer: string } | { ok: false; status: number; headers: Record<string, string> } {
  const no = (status: number, headers: Record<string, string> = {}) => ({
    ok: false as const,
    status,
    headers,
  });
  if (method !== "GET") return no(405, { allow: "GET" });
  if ((header("upgrade") ?? "").trim().toLowerCase() !== "websocket") return no(400);
  const connection = (header("connection") ?? "").toLowerCase().split(",").map((t) => t.trim());
  if (!connection.includes("upgrade")) return no(400);
  // The only version there is. One asking for another is told which this speaks.
  if ((header("sec-websocket-version") ?? "").trim() !== "13") {
    return no(426, { "sec-websocket-version": "13" });
  }
  const key = (header("sec-websocket-key") ?? "").trim();
  // Sixteen bytes, as text.
  if (!/^[A-Za-z0-9+/]{22}==$/.test(key)) return no(400);
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  return {
    ok: true,
    answer: "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  };
}

/** The start of a frame a server sends, for a payload of this many bytes. The payload follows it as it is. */
export function head(kind: number, bytes: number): Buffer {
  const out = Buffer.alloc(bytes < 126 ? 2 : bytes < 65536 ? 4 : 10);
  out[0] = 0x80 | kind;
  if (bytes < 126) out[1] = bytes;
  else if (bytes < 65536) {
    out[1] = 126;
    out.writeUInt16BE(bytes, 2);
  } else {
    out[1] = 127;
    out.writeUInt32BE(Math.floor(bytes / 2 ** 32), 2);
    out.writeUInt32BE(bytes >>> 0, 6);
  }
  return out;
}

/** The longest a reason for closing may be, in bytes. A control frame holds 125, and two are the code. */
const MOST_REASON = 123;

/** A whole close frame. With no code it says nothing of why. A reason too long to fit is cut at a character. */
export function closing(code?: number, reason = ""): Buffer {
  if (code === undefined) return head(CLOSE, 0);
  let said = Buffer.from(reason, "utf8");
  while (said.byteLength > MOST_REASON) said = Buffer.from(reason = reason.slice(0, -1), "utf8");
  const body = Buffer.alloc(2 + said.byteLength);
  body.writeUInt16BE(code, 0);
  said.copy(body, 2);
  return Buffer.concat([head(CLOSE, body.byteLength), body]);
}

/** Whether a code may be sent in a close frame: the ones the protocol defines for that, and 3000 to 4999. */
export const sendable = (code: number) =>
  Number.isInteger(code) &&
  ((code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) ||
    (code >= 3000 && code <= 4999));

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const words = (bytes: Uint8Array, why: string): string => {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new Wrong(1007, why);
  }
};

/**
 * Reads what the other end sends. Bytes are pushed in as they arrive, in pieces of any size, and what
 * they complete comes out in order. Anything the protocol does not allow comes out too, as the last thing
 * heard, after whatever was whole before it. Nothing is read after that, or after a close.
 */
export class Reader {
  /** Bytes that have arrived and are not yet read, oldest first. */
  #waiting: Buffer[] = [];
  #have = 0;
  /** The message being put together from parts: which kind, 0 for none, and its parts so far. */
  #kind = 0;
  #parts: Buffer[] = [];
  #size = 0;
  #closed = false;

  #most: number;

  /** `most` is the longest one message may be, in bytes. */
  constructor(most: number) {
    this.#most = most;
  }

  /** The first `n` bytes without taking them. There must be that many. */
  #peek(n: number): Buffer {
    while (this.#waiting[0].byteLength < n) {
      const [a, b] = this.#waiting.splice(0, 2);
      this.#waiting.unshift(Buffer.concat([a, b]));
    }
    return this.#waiting[0];
  }
  /** Take the first `n` bytes. There must be that many. */
  #take(n: number): Buffer {
    this.#have -= n;
    const first = this.#waiting[0];
    if (first && first.byteLength >= n) {
      if (first.byteLength === n) this.#waiting.shift();
      else this.#waiting[0] = first.subarray(n);
      return first.subarray(0, n);
    }
    const out = Buffer.allocUnsafe(n);
    for (let at = 0; at < n;) {
      const next = this.#waiting[0];
      const some = Math.min(next.byteLength, n - at);
      next.copy(out, at, 0, some);
      at += some;
      if (some === next.byteLength) this.#waiting.shift();
      else this.#waiting[0] = next.subarray(some);
    }
    return out;
  }

  push(chunk: Uint8Array): Heard[] {
    const out: Heard[] = [];
    try {
      this.#read(chunk, out);
    } catch (err) {
      this.#closed = true;
      this.#waiting = [];
      this.#have = 0;
      out.push(
        err instanceof Wrong
          ? { kind: "wrong", code: err.code, why: err.message }
          : { kind: "wrong", code: 1011, why: "a frame could not be read" },
      );
    }
    return out;
  }

  #read(chunk: Uint8Array, out: Heard[]): void {
    if (this.#closed) return;
    if (chunk.byteLength) {
      this.#waiting.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      this.#have += chunk.byteLength;
    }
    while (this.#have >= 2) {
      const start = this.#peek(2);
      const last = (start[0] & 0x80) !== 0, kind = start[0] & 0x0f;
      if (start[0] & 0x70) throw new Wrong(1002, "a frame used bits that mean nothing here");
      // Everything a client sends is masked. One that is not is not a client that follows the protocol.
      if (!(start[1] & 0x80)) throw new Wrong(1002, "a frame was not masked");
      let size = start[1] & 0x7f;
      const more = size === 126 ? 2 : size === 127 ? 8 : 0;
      const before = 2 + more + 4;
      if (this.#have < before) break;
      const top = this.#peek(before);
      if (more === 2) size = top.readUInt16BE(2);
      else if (more === 8) {
        const high = top.readUInt32BE(2);
        // More than can be counted exactly is more than is ever allowed.
        if (high > 0x1fffff) throw new Wrong(1009, "a frame was too large");
        size = high * 2 ** 32 + top.readUInt32BE(6);
      }
      const control = kind >= 8;
      if (control && (!last || size > 125)) throw new Wrong(1002, "a control frame was too long or in parts");
      if (!control && this.#size + size > this.#most) throw new Wrong(1009, "a message was too large");
      if (this.#have < before + size) break;
      const mask = Buffer.from(this.#take(before).subarray(before - 4));
      const body = this.#take(size);
      for (let i = 0; i < size; i++) body[i] ^= mask[i & 3];

      if (kind === 0 || kind === TEXT || kind === BYTES) {
        if (kind === 0 && !this.#kind) throw new Wrong(1002, "a message was continued that had not begun");
        if (kind !== 0 && this.#kind) throw new Wrong(1002, "a message began before the last had ended");
        if (kind !== 0) this.#kind = kind;
        this.#parts.push(body);
        this.#size += size;
        if (!last) continue;
        const whole = this.#parts.length === 1 ? this.#parts[0] : Buffer.concat(this.#parts, this.#size);
        const was = this.#kind;
        this.#kind = 0;
        this.#parts = [];
        this.#size = 0;
        if (was === TEXT) out.push({ kind: "text", text: words(whole, "a message was not text") });
        // A copy: what was read may be part of something larger that is used again.
        else out.push({ kind: "bytes", bytes: new Uint8Array(whole) });
      } else if (kind === PING) {
        out.push({ kind: "ping", bytes: new Uint8Array(body) });
      } else if (kind === PONG) {
        out.push({ kind: "pong" });
      } else if (kind === CLOSE) {
        if (size === 1) throw new Wrong(1002, "a close frame was cut short");
        const code = size ? body.readUInt16BE(0) : 1005;
        if (size && !sendable(code)) throw new Wrong(1002, "a close frame gave a code that is not one");
        out.push({
          kind: "close",
          code,
          reason: size ? words(body.subarray(2), "a reason was not text") : "",
        });
        // Nothing after a close means anything.
        this.#closed = true;
        this.#waiting = [];
        this.#have = 0;
        return;
      } else {
        throw new Wrong(1002, "a frame was of a kind that does not exist");
      }
    }
  }
}
