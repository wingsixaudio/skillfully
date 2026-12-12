// The hub's web server, and the connections screens and drivers keep open.
//
// This is the one place the hub meets the server its runtime gives it. Everywhere else a request is the
// web's own Request, an answer is the web's own Response, and a connection is the small Socket below. So
// the rest of the hub does not change when what is underneath does.
//
// Underneath is `node:http`, which every runtime the hub could run on has. None of them has a WebSocket
// server that the others share, so the protocol is the hub's own, in `websocket.ts`.
//
// What this file promises the rest of the hub:
//   - A handler is given every request, and whatever it returns is sent. One that throws is answered 500.
//   - A request that asks to become a WebSocket goes to the same handler. It is taken with `upgrade`, or
//     answered like any other request and closed.
//   - A Socket opens once, after the handler has had the chance to say what happens when it does.
//   - What a Socket hears is handed over one message at a time, each in a turn of its own, in the order
//     it was sent. Whatever one message set going has had its chance before the next is looked at.
//   - A connection whose other end has gone quiet is found and closed, within about a minute.
//   - Closing the server lets requests in hand finish, closes every Socket, and leaves nothing running.

import { Buffer } from "node:buffer";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { Duplex } from "node:stream";
import { closing, handshake, head as frameHead, PING, PONG, Reader, sendable, TEXT } from "./websocket.ts";

/** A Socket that can be written to. The number every WebSocket uses for that. */
export const OPEN = 1;
const CLOSING = 2, CLOSED = 3;

/** A connection that stays open, as the hub uses one. */
export interface Socket {
  /** 1 while it can be written to. See OPEN. */
  readonly readyState: number;
  /** Send text. On a Socket that is not open this does nothing. */
  send(text: string): void;
  close(code?: number, reason?: string): void;
  /** Called once, when it can be written to. */
  onopen: (() => void) | null;
  /** Called with each message: text as a string, anything else as bytes. */
  onmessage: ((e: { data: unknown }) => void) | null;
  /** Called once, when it is over, however that came about. */
  onclose: ((e: { code: number; reason: string }) => void) | null;
}

/** Where a request came from. */
export interface From {
  address: string;
}
export type Handler = (req: Request, from: From) => Response | Promise<Response>;

export interface Server {
  /** The port it is listening on: the one asked for, or the one it was given when 0 was asked for. */
  readonly port: number;
  /** Stop listening, let requests in hand finish, and close every Socket. */
  close(): Promise<void>;
}

/** The longest one message may be. The hub has limits of its own well under this. */
const MOST_BYTES = 64 * 1024 * 1024;
/** How often the other end of a Socket is asked whether it is still there. One that has not answered by
 * the next time is closed. */
const ASK_EVERY_MS = 30_000;
/** How long closing waits for requests in hand before it ends them. */
const CLOSE_WAIT_MS = 5_000;
/** How long a Socket that was closed from here waits for the other end to say so too. */
const AGREE_WAIT_MS = 5_000;

/** What a host header may be: a name or an address, and perhaps a port. Nothing that could become a path. */
const HOST = /^(?:[A-Za-z0-9._-]{1,253}|\[[0-9A-Fa-f:.]{2,45}\])(?::[0-9]{1,5})?$/;

/** Requests that asked to become a WebSocket and have not been answered yet, with how to take each. */
const asking = new WeakMap<Request, () => Socket>();

class Link implements Socket {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  readyState = OPEN;
  #wire: Duplex;
  #reader = new Reader(MOST_BYTES);
  #asking: ReturnType<typeof setInterval>;
  #agreeing: ReturnType<typeof setTimeout> | undefined;
  #answered = true;
  /** What the other end said as it closed, when it did. Without it the connection was simply lost. */
  #said: { code: number; reason: string } | undefined;
  /** What is waiting to be handed over, in order, and whether a turn is already set aside for it. */
  #turns: (() => void)[] = [];
  #turning = false;
  /** Settled when it is over and that has been handed over too. */
  readonly over: Promise<void>;

  constructor(wire: Duplex, first: Buffer, open: Set<Link>, askEvery: number) {
    this.#wire = wire;
    open.add(this);
    let finished: () => void;
    this.over = new Promise((done) => (finished = done));
    wire.on("data", (bytes: Buffer) => this.#hear(bytes));
    // An error is always followed by the close below, which is where it is dealt with.
    wire.on("error", () => {});
    // The other end has hung up without saying so. This end hangs up too, or the connection would stay.
    wire.on("end", () => wire.writableEnded || wire.end());
    wire.on("close", () => {
      clearInterval(this.#asking);
      clearTimeout(this.#agreeing);
      this.readyState = CLOSED;
      open.delete(this);
      this.#later(() => {
        this.onclose?.(this.#said ?? { code: 1006, reason: "" });
        finished();
      });
    });
    this.#asking = setInterval(() => {
      if (!this.#answered) return wire.destroy();
      this.#answered = false;
      this.#write(frameHead(PING, 0));
    }, askEvery);
    // The handshake is already done. Whoever took this socket says what happens when it opens right
    // after taking it, so that comes first, in a turn of its own.
    this.#later(() => this.onopen?.());
    if (first.byteLength) this.#hear(first);
  }

  /** Hand something over in a turn of its own, after everything that was already waiting. */
  #later(turn: () => void): void {
    this.#turns.push(turn);
    if (this.#turning) return;
    this.#turning = true;
    const next = () => {
      const now = this.#turns.shift();
      if (!this.#turns.length) this.#turning = false;
      else setImmediate(next);
      try {
        now?.();
      } catch (err) {
        // One message that could not be dealt with does not take the rest, or the hub, with it.
        console.error(err);
      }
    };
    setImmediate(next);
  }

  #write(...parts: Uint8Array[]): void {
    if (this.#wire.destroyed || this.#wire.writableEnded) return;
    for (const part of parts) this.#wire.write(part);
  }

  #hear(bytes: Buffer): void {
    const heard = this.#reader.push(bytes);
    for (const one of heard) {
      if (one.kind === "text") this.#later(() => this.onmessage?.({ data: one.text }));
      else if (one.kind === "bytes") this.#later(() => this.onmessage?.({ data: one.bytes }));
      else if (one.kind === "ping") this.#write(frameHead(PONG, one.bytes.byteLength), one.bytes);
      else if (one.kind === "pong") this.#answered = true;
      else if (one.kind === "wrong") {
        // It is told why, and that is the end of it. If it does not hang up, this end does.
        this.readyState = CLOSING;
        if (!this.#wire.writableEnded) this.#wire.end(closing(one.code, one.why));
        clearTimeout(this.#agreeing);
        this.#agreeing = setTimeout(() => this.#wire.destroy(), AGREE_WAIT_MS);
      } else {
        // It is closing. If this end had not said so already, it says so back, and then it is over.
        this.#said = { code: one.code, reason: one.reason };
        const mine = this.readyState === OPEN;
        this.readyState = CLOSING;
        if (!this.#wire.writableEnded) {
          this.#wire.end(mine ? closing(one.code === 1005 ? undefined : one.code) : undefined);
        }
        // It hangs up next. If it does not, this end does.
        clearTimeout(this.#agreeing);
        this.#agreeing = setTimeout(() => this.#wire.destroy(), AGREE_WAIT_MS);
      }
    }
  }

  send(text: string): void {
    if (this.readyState !== OPEN) return;
    const body = Buffer.from(text, "utf8");
    this.#write(frameHead(TEXT, body.byteLength), body);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState !== OPEN) return;
    if (code !== undefined && !sendable(code)) {
      throw new RangeError(`${code} is not a code a WebSocket can close with`);
    }
    this.readyState = CLOSING;
    this.#write(closing(code, reason));
    // The other end says so back, and then hangs up. One that does neither is not waited for long.
    this.#agreeing = setTimeout(() => this.#wire.destroy(), AGREE_WAIT_MS);
  }

  /** The server is closing: say so, and do not wait to hear back. */
  end(): void {
    const wire = this.#wire;
    const said = this.readyState === OPEN && !wire.writableEnded;
    this.readyState = CLOSING;
    if (!said) return void wire.destroy();
    // Hung up once the word has gone out, or after a moment if it cannot be sent.
    clearTimeout(this.#agreeing);
    this.#agreeing = setTimeout(() => wire.destroy(), 1000);
    wire.end(closing(1001, "the hub is stopping"), () => wire.destroy());
  }
}

/** The request as the web defines one. Null when it is not something to answer. */
function asRequest(msg: IncomingMessage, signal: AbortSignal, body: boolean): Request | null {
  const host = msg.headers.host ?? `${msg.socket.localAddress}:${msg.socket.localPort}`;
  const path = msg.url ?? "/";
  // The address is put together as text and never resolved: a path of "//elsewhere" stays a path.
  if (!HOST.test(host) || !path.startsWith("/")) return null;
  const headers = new Headers();
  for (let i = 0; i + 1 < msg.rawHeaders.length; i += 2) {
    try {
      headers.append(msg.rawHeaders[i], msg.rawHeaders[i + 1]);
    } catch {
      // A header the web does not allow is left out.
    }
  }
  const method = msg.method ?? "GET";
  try {
    return new Request(`http://${host}${path}`, {
      method,
      headers,
      signal,
      ...(body && method !== "GET" && method !== "HEAD"
        ? { body: Readable.toWeb(msg) as unknown as ReadableStream<Uint8Array>, duplex: "half" }
        : {}),
    } as RequestInit);
  } catch {
    return null;
  }
}

/** The headers of an answer, as `node:http` takes them. A cookie is one line each, never joined. */
function headersOf(res: Response): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of res.headers) if (name !== "set-cookie") out[name] = value;
  const cookies = res.headers.getSetCookie();
  if (cookies.length) out["set-cookie"] = cookies;
  return out;
}

const soon = () => new Promise<"later">((done) => setImmediate(() => done("later")));

/** Send an answer. One whose whole body is there at once is sent with its length. Any other is sent as it comes. */
async function answer(out: ServerResponse, res: Response, head: boolean): Promise<void> {
  const headers = headersOf(res);
  if (!res.body || head) {
    await res.body?.cancel().catch(() => {});
    out.writeHead(res.status, headers);
    return void out.end();
  }
  const reader = res.body.getReader();
  out.on("close", () => reader.cancel().catch(() => {}));
  try {
    const first = await reader.read();
    if (first.done) {
      out.writeHead(res.status, { ...headers, "content-length": "0" });
      return void out.end();
    }
    // The next read is asked for once and waited on only for a moment: a body that was all there has
    // already ended, and one that is still being written must not hold up what it has said so far.
    const next = reader.read();
    const after = await Promise.race([next, soon()]);
    if (after !== "later" && after.done) {
      if (!("content-length" in headers)) headers["content-length"] = String(first.value.byteLength);
      out.writeHead(res.status, headers);
      return void out.end(first.value);
    }
    out.writeHead(res.status, headers);
    out.write(first.value);
    for (let part = await next; !part.done; part = await reader.read()) {
      if (out.destroyed) return;
      if (!out.write(part.value)) await new Promise((drained) => out.once("drain", drained));
    }
    out.end();
  } catch {
    // The body failed part way. What was sent cannot be taken back, so the connection is ended.
    out.destroy();
  }
}

/** Answer a request that asked to become a WebSocket and was not taken: the answer, then the end. */
async function refuse(socket: Duplex, res: Response): Promise<void> {
  const body = new Uint8Array(await res.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (socket.destroyed) return;
  const lines = [`HTTP/1.1 ${res.status} ${res.statusText || "Refused"}`];
  for (const [name, value] of Object.entries(headersOf(res))) {
    for (const one of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${one}`);
  }
  lines.push(`content-length: ${body.byteLength}`, "connection: close", "", "");
  socket.end(Buffer.concat([Buffer.from(lines.join("\r\n")), body]));
}

const failed = (err: unknown) => {
  console.error(err);
  return new Response("Internal Server Error", { status: 500 });
};

/**
 * Start listening, and hand every request to the handler. `askEveryMs` is how often the other end of a
 * Socket is asked whether it is still there, for a test that cannot wait half a minute.
 */
export async function serve(
  opts: { hostname: string; port: number; askEveryMs?: number },
  handler: Handler,
): Promise<Server> {
  const askEvery = opts.askEveryMs ?? ASK_EVERY_MS;
  const open = new Set<Link>();
  const server = createServer((msg, out) => {
    const gone = new AbortController();
    out.on("close", () => out.writableFinished || gone.abort());
    const req = asRequest(msg, gone.signal, true);
    if (!req) {
      out.writeHead(400, { "content-type": "text/plain" });
      return void out.end("bad request");
    }
    const from = { address: msg.socket.remoteAddress ?? "" };
    Promise.resolve().then(() => handler(req, from)).catch(failed).then((res) =>
      answer(out, res, msg.method === "HEAD")
    ).catch(() => out.destroy());
  });

  server.on("upgrade", (msg: IncomingMessage, socket: Duplex, head: Buffer) => {
    // A broken connection that nothing is listening to would otherwise stop the program.
    socket.on("error", () => {});
    const req = asRequest(msg, new AbortController().signal, false);
    if (!req) return void refuse(socket, new Response("bad request", { status: 400 }));
    let taken = false;
    asking.set(req, () => {
      taken = true;
      const shook = handshake(msg.method ?? "", (name) => req.headers.get(name));
      if (!shook.ok) {
        // Not a request a WebSocket can come of. It is told so, and whoever tried to take it is too.
        void refuse(socket, new Response("this request cannot become a WebSocket", shook));
        throw new TypeError("this request cannot become a WebSocket");
      }
      // What it sends is handed over as it comes, with no wait to fill a packet and no end for being quiet.
      (socket as Duplex & { setNoDelay?(on: boolean): void; setTimeout?(ms: number): void }).setNoDelay?.(
        true,
      );
      (socket as Duplex & { setTimeout?(ms: number): void }).setTimeout?.(0);
      socket.write(shook.answer);
      return new Link(socket, head, open, askEvery);
    });
    const from = { address: msg.socket.remoteAddress ?? "" };
    Promise.resolve().then(() => handler(req, from)).catch((err) => taken ? null : failed(err)).then(
      (res) => {
        asking.delete(req);
        if (!taken && res) return refuse(socket, res);
      },
    ).catch(() => socket.destroy());
  });

  await new Promise<void>((listening, refused) => {
    server.once("error", refused);
    server.listen(opts.port, opts.hostname, () => {
      server.off("error", refused);
      listening();
    });
  });
  const at = server.address();
  const port = at && typeof at === "object" ? at.port : opts.port;

  return {
    port,
    async close() {
      const over = [...open].map((link) => link.over);
      for (const link of open) link.end();
      const closed = new Promise<void>((done) => server.close(() => done()));
      // A connection a browser is keeping for its next request has nothing in hand.
      server.closeIdleConnections();
      const waited = setTimeout(() => server.closeAllConnections(), CLOSE_WAIT_MS);
      await closed;
      clearTimeout(waited);
      await Promise.all(over);
    },
  };
}

/**
 * Take a request that asked to become a WebSocket. The socket is open by the time this returns, and its
 * `onopen` is called once whoever took it has had the chance to set one. The response is what the handler
 * returns so that it has returned something: the real answer has already been sent.
 */
export function upgrade(req: Request): { socket: Socket; response: Response } {
  const take = asking.get(req);
  if (!take) throw new TypeError("this request did not ask to become a WebSocket");
  asking.delete(req);
  return { socket: take(), response: new Response(null) };
}
