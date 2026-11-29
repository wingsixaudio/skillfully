// The QR code on an invite is made by the hub's own page, with no library and nothing fetched. These tests
// hold it to codes that were read back, when they were made, by a reader this project did not write
// (OpenCV's), at every size from 1 to 10. A change that alters a code fails here and has to be read back
// again before the expected codes are replaced.

import { assert, assertEquals } from "./assert.ts";
import { ROOT } from "./helpers.ts";

const script = await Deno.readTextFile(`${ROOT}/core/web/qr.js`);
// The page loads it as a plain script, so it is run as one here.
const { qrMatrix, qrOnlyHere } = new Function(`${script}; return { qrMatrix, qrOnlyHere };`)() as {
  qrMatrix: (text: string) => boolean[][] | undefined;
  qrOnlyHere: (hostname: string) => boolean;
};
const READ: { text: string; rows: string[] }[] = JSON.parse(
  await Deno.readTextFile(`${ROOT}/tests/fixtures/qr.json`),
);
const drawn = (text: string) => qrMatrix(text)?.map((row) => row.map((on) => (on ? "1" : "0")).join(""));

Deno.test("a code is the one that was read back when it was made", () => {
  assert(READ.length >= 5);
  for (const { text, rows } of READ) assertEquals(drawn(text), rows, text.slice(0, 40));
  // Between them: the smallest size, one with a version written in it, the largest, and letters outside ASCII.
  assertEquals(READ.map((r) => (r.rows.length - 17) / 4).sort((a, b) => a - b), [1, 3, 3, 7, 10]);
});

Deno.test("a code has the three corner squares a reader finds it by, and grows with the text", () => {
  const corner = ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"];
  let before = 0;
  for (const length of [1, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213]) {
    const rows = drawn("a".repeat(length))!;
    const size = rows.length;
    assert(size >= before && (size - 17) % 4 === 0 && rows.every((r) => r.length === size), String(length));
    before = size;
    assertEquals(rows.slice(0, 7).map((r) => r.slice(0, 7)), corner, `top left at ${length}`);
    assertEquals(rows.slice(0, 7).map((r) => r.slice(size - 7)), corner, `top right at ${length}`);
    assertEquals(rows.slice(size - 7).map((r) => r.slice(0, 7)), corner, `bottom left at ${length}`);
    // The dotted lines between the corners, and the one module that is always dark.
    assertEquals(
      rows[6].slice(7, size - 7),
      [...rows[6].slice(7, size - 7)].map((_, i) => (i % 2 ? "1" : "0")).join(""),
    );
    assertEquals(rows[size - 8][8], "1");
  }
  // Each size is used to the last byte it holds before the next is taken.
  assertEquals([14, 15, 26, 27, 213].map((n) => (drawn("a".repeat(n))!.length - 17) / 4), [1, 2, 2, 3, 10]);
});

Deno.test("text too long for a code gets none, and the page shows the link as words", () => {
  assertEquals(qrMatrix("a".repeat(214)), undefined);
  // Length is counted in bytes, as the code holds them.
  assertEquals(qrMatrix("é".repeat(107)), undefined);
  assert(qrMatrix("é".repeat(106)));
  assert(qrMatrix(""));
});

Deno.test("no code is offered for an address that only means this computer", () => {
  for (const name of ["localhost", "LOCALHOST", "127.0.0.1", "127.1.2.3", "[::1]", "hub.localhost"]) {
    assert(qrOnlyHere(name), name);
  }
  for (
    const name of [
      "192.168.1.20",
      "10.0.0.5",
      "hub.local",
      "skillfully.live",
      "localhost.example.com",
      "1127.0.0.1",
    ]
  ) {
    assert(!qrOnlyHere(name), name);
  }
});

Deno.test("the code is made on the page: the script asks nothing of the network", () => {
  assert(!/fetch\(|XMLHttpRequest|import\(|https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(script));
});
