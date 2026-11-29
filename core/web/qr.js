// A QR code, made here: nothing is fetched and no library is used, so an invite is never sent anywhere to
// be drawn. Loaded by the admin page before its own script.
//
// It makes the smallest code that holds the text, up to version 10, with error correction level M, which
// still reads with about a seventh of it hidden. That is room for 213 bytes: an address and an invite code
// with plenty to spare. Longer text gets no code, and the page shows the link as words as it always did.
//
// The steps are the standard's (ISO/IEC 18004): the bytes, their error correction, the fixed patterns, the
// data laid in a zigzag, and whichever of the eight masks leaves the fewest patterns a camera could mistake.
// deno-lint-ignore-file no-unused-vars

/** For each version 1 to 10 at level M: [error correction bytes per block, blocks]. */
const QR_BLOCKS = [[10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4], [22, 5], [26, 5]];
/** Where the small alignment squares are centered, by version. */
const QR_ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [
  6,
  28,
  50,
]];

/** How many bytes of any kind a version holds: every module that is not part of a fixed pattern, in eights. */
function qrRoom(version) {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const n = Math.floor(version / 7) + 2;
    bits -= (25 * n - 10) * n - 55;
    if (version >= 7) bits -= 36;
  }
  return Math.floor(bits / 8);
}

/** Multiply in the field the error correction works in (GF(256), reduced by 0x11D). */
function qrTimes(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11D);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

/** The error correction bytes for one block of data. */
function qrCorrection(data, count) {
  // The divisor: (x - 2^0)(x - 2^1)...(x - 2^(count-1)), without its leading 1.
  const divisor = new Array(count).fill(0);
  divisor[count - 1] = 1;
  let root = 1;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      divisor[j] = qrTimes(divisor[j], root);
      if (j + 1 < count) divisor[j] ^= divisor[j + 1];
    }
    root = qrTimes(root, 2);
  }
  const rest = new Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    for (let i = 0; i < count; i++) rest[i] ^= qrTimes(divisor[i], factor);
  }
  return rest;
}

/**
 * The code for a text, as rows of true (dark) and false (light), without the quiet border a reader needs
 * around it. Undefined when the text is too long for the sizes made here.
 */
function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  // The smallest version with room for: 4 bits saying "bytes", how many, and the bytes.
  let version = 0, room = 0;
  for (let v = 1; v <= 10 && !version; v++) {
    const [ec, blocks] = QR_BLOCKS[v - 1];
    room = qrRoom(v) - ec * blocks;
    if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= room * 8) version = v;
  }
  if (!version) return undefined;
  const [ecLength, blockCount] = QR_BLOCKS[version - 1];

  // --- The data: mode, length, bytes, an end mark, then padding to fill the room ---
  const bits = [];
  const put = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  put(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xEC; bits.length < room * 8; pad ^= 0xEC ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));

  // --- Split into blocks, correct each, and deal them out a byte at a time ---
  const short = Math.floor(room / blockCount), longFrom = blockCount - room % blockCount;
  const blocks = [];
  for (let i = 0, at = 0; i < blockCount; i++) {
    const part = data.slice(at, at + short + (i >= longFrom ? 1 : 0));
    at += part.length;
    blocks.push({ part, ec: qrCorrection(part, ecLength) });
  }
  const all = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.part.length) all.push(b.part[i]);
  for (let i = 0; i < ecLength; i++) for (const b of blocks) all.push(b.ec[i]);

  // --- The square, and which of its modules are fixed patterns ---
  const size = version * 4 + 17;
  const dark = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, on) => {
    dark[y][x] = !!on;
    fixed[y][x] = true;
  };
  // Timing: the dotted lines between the corners.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Finders: the three big corner squares, each with a light border.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, far = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, far !== 2 && far !== 4);
      }
    }
  }
  // Alignment: the small squares, wherever one would not sit on a finder.
  const at = QR_ALIGN[version - 1], last = at.length - 1;
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(at[i] + dx, at[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // The format: which mask, and that this is level M, written twice with its own error correction.
  const format = (mask) => {
    const value = (0 << 3) | mask; // level M is 0
    let rest = value;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const word = ((value << 10) | rest) ^ 0x5412;
    const bit = (i) => ((word >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0); // holds the places; written for real once the mask is chosen
  // The version, written twice, from version 7 up.
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1F25);
    const word = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3, b = Math.floor(i / 3), on = ((word >>> i) & 1) !== 0;
      set(a, b, on);
      set(b, a, on);
    }
  }

  // --- The data, in a zigzag up and down two columns at a time, from the bottom right ---
  let n = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - step : step;
        if (fixed[y][x] || n >= all.length * 8) continue;
        dark[y][x] = ((all[n >>> 3] >>> (7 - (n & 7))) & 1) !== 0;
        n++;
      }
    }
  }

  // --- The mask: flip the data by one of eight patterns, and keep the one a reader will find easiest ---
  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
    (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
  ];
  const flip = (mask) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) dark[y][x] = !dark[y][x];
    }
  };
  // How hard a code is to read, as the standard counts it: long runs, blocks, finder look-alikes, imbalance.
  const penalty = () => {
    let total = 0;
    const line = (get) => {
      let run = 0, color = false;
      const history = [0, 0, 0, 0, 0, 0, 0];
      const look = (length) => {
        history.pop();
        history.unshift(length);
      };
      // A finder look-alike: dark, light, three dark, light, dark, with four light on one side or the other.
      const alike = () => {
        const u = history[1];
        const core = u > 0 && history[2] === u && history[3] === u * 3 && history[4] === u &&
          history[5] === u;
        return (core && history[0] >= u * 4 && history[6] >= u ? 1 : 0) +
          (core && history[6] >= u * 4 && history[0] >= u ? 1 : 0);
      };
      for (let i = 0; i < size; i++) {
        if (get(i) === color) {
          run++;
          if (run === 5) total += 3;
          else if (run > 5) total++;
        } else {
          look(history[0] === 0 ? run + size : run); // the first run has the quiet border beside it
          if (!color) total += alike() * 40;
          color = get(i);
          run = 1;
        }
      }
      // The end of the line, with the quiet border after it.
      if (color) {
        look(history[0] === 0 ? run + size : run);
        run = 0;
      }
      look(history[0] === 0 ? run + size + size : run + size);
      total += alike() * 40;
    };
    for (let y = 0; y < size; y++) line((x) => dark[y][x]);
    for (let x = 0; x < size; x++) line((y) => dark[y][x]);
    let count = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (dark[y][x]) count++;
        if (
          x + 1 < size && y + 1 < size && dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] &&
          dark[y][x] === dark[y + 1][x + 1]
        ) total += 3;
      }
    }
    const cells = size * size;
    total += (Math.ceil(Math.abs(count * 20 - cells * 10) / cells) - 1) * 10;
    return total;
  };
  let best = 0, least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    format(mask);
    const p = penalty();
    if (p < least) [best, least] = [mask, p];
    flip(mask); // flipping twice puts it back
  }
  flip(best);
  format(best);
  return dark;
}

/**
 * Whether an address only means "this computer", which no phone can open. A code is not offered for one.
 */
function qrOnlyHere(hostname) {
  const name = String(hostname).toLowerCase();
  return name === "localhost" || name.endsWith(".localhost") || name === "[::1]" || name === "::1" ||
    /^127(\.\d{1,3}){3}$/.test(name);
}

/**
 * The code as a picture: one square for each dark module, with the four modules of quiet border a reader
 * needs. Its two colors come from the page's styles (.qr), which keep it dark on light in any theme.
 * Undefined when the text is too long for a code.
 */
function qrPicture(text, label) {
  const rows = qrMatrix(text);
  if (!rows) return undefined;
  const NS = "http://www.w3.org/2000/svg", quiet = 4, size = rows.length + quiet * 2;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("class", "qr");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  // Crisp edges, so a module is a square at any size.
  svg.setAttribute("shape-rendering", "crispEdges");
  let d = "";
  rows.forEach((row, y) =>
    row.forEach((on, x) => {
      if (on) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    })
  );
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}
