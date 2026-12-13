// What a canvas is, worked out without a screen to draw on.
//
// A canvas is a JSON document: pages of pieces on a grid, each piece tied to a value or an action of a
// device. A person can write one by hand, an agent can write one, and the Canvas screen draws it. This file
// is the part with no page in it, so it can be run anywhere and tested on its own:
//
//   check     is this document a canvas, and if not, why not, in words
//   face      one of its two layouts, mobile or desktop, as a canvas of its own; unface puts it back
//   layout    where every piece of one page goes, with groups unfolded and {names} filled in
//   may       whether a key is inside what a person may read or change
//   describe  what kind of thing a key is, from the definitions the hub hands a screen
//   meters    the name of every meter a device says it has
//   toPlace, fromPlace   how far along a slider a value sits
//
// To this file a canvas is data. Nothing in one is ever run.
(() => {
  const TYPES = [
    "label",
    "readout",
    "button",
    "toggle",
    "slider",
    "meter",
    "light",
    "choice",
    "stepper",
    "countdown",
    "goto",
    "clock",
    "list",
    "group",
  ];
  const COLORS = ["orange", "red", "green", "blue", "yellow", "white"];
  const LIMITS = {
    steps: 16,
    wait: 30,
    pages: 20,
    pieces: 200,
    drawn: 600,
    columns: 24,
    rows: 200,
    depth: 4,
    repeat: 64,
    fields: 12,
    desktop: { columns: [12, 96], rows: [6, 64] },
  };
  /** A desktop layout's grid when it does not say: fine enough for a monitor, 16 by 9 like one. */
  const DESKTOP_COLUMNS = 48;
  const desktopRows = (columns) => Math.round(columns * 9 / 16);

  /** The words each kind of piece understands, besides the ones every piece has. */
  const WORDS = {
    label: ["text", "size"],
    readout: ["key", "device", "title"],
    button: ["key", "device", "title", "value", "lit", "color", "steps"],
    toggle: ["key", "device", "title", "on", "off", "color"],
    slider: ["key", "device", "title", "min", "max", "step", "sends", "shows", "tint", "icon", "meter"],
    meter: ["key", "device", "title", "min", "max", "color", "tint", "icon"],
    light: ["key", "device", "title", "is", "color"],
    choice: ["key", "device", "title", "options", "sends", "shows", "color"],
    stepper: ["key", "device", "title", "min", "max", "step", "sends", "shows"],
    countdown: ["title", "until"],
    goto: ["title", "page", "color"],
    clock: ["title", "seconds"],
    list: ["key", "device", "title", "show", "mark"],
    group: ["title", "pieces", "repeat"],
  };
  const EVERY = ["type", "at"];

  const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const isScalar = (v) => ["string", "number", "boolean"].includes(typeof v);
  const whole = (v, least = 1) => Number.isInteger(v) && v >= least;
  const KEY = /^[a-z][a-z0-9-]*\/\S+$/;
  const NAME = /^[a-z][A-Za-z0-9_-]*$/;
  /** The name of one field of a list's rows, as a capability definition writes it. */
  const FIELD = /^[a-z][a-z0-9_]{0,23}$/;

  // --- Is this a canvas ---

  /** A piece of text: the words themselves, or a value of a device to show as words. */
  function textProblem(v, what) {
    if (typeof v === "string") return v.length <= 200 ? null : `${what} is longer than 200 characters`;
    if (isObject(v) && typeof v.key === "string") {
      const extra = Object.keys(v).find((k) => k !== "key" && k !== "device");
      if (extra) return `${what} has "${extra}", which is not something a value to show can have`;
      if (v.device !== undefined && typeof v.device !== "string") {
        return `${what} names a device that is not text`;
      }
      return keyProblem(v.key, what);
    }
    return `${what} is either words, or { "key": ... } to show a value`;
  }
  function keyProblem(v, what) {
    if (typeof v !== "string" || v.length > 300 || !KEY.test(v)) {
      return `${what} needs a key such as "console/input/1/name": a kind of device, a slash, then the value`;
    }
    for (const [, name] of v.matchAll(/\{([^}]*)\}/g)) {
      if (!NAME.test(name)) return `${what} has {${name}}, which is not a name that can be filled in`;
    }
    return null;
  }

  function pieceProblems(p, where, columns, depth, out, count, rows = LIMITS.rows) {
    if (!isObject(p)) return out.push(`${where} is not a piece`);
    if (!TYPES.includes(p.type)) {
      return out.push(`${where} has the type "${p.type}". A piece is one of: ${TYPES.join(", ")}`);
    }
    where = `${where} (${p.type})`;
    count.n++;
    for (const k of Object.keys(p)) {
      if (!EVERY.includes(k) && !WORDS[p.type].includes(k)) {
        out.push(`${where} has "${k}", which a ${p.type} does not have`);
      }
    }
    const at = p.at;
    if (!Array.isArray(at) || at.length < 2 || at.length > 4 || !at.every((n) => whole(n))) {
      out.push(`${where} needs "at": [column, row] or [column, row, wide, tall], counted from 1`);
    } else {
      if (at[0] + (at[2] ?? 1) - 1 > columns) {
        out.push(`${where} reaches past column ${columns}, the last one it has room in`);
      }
      if (at[1] + (at[3] ?? 1) - 1 > rows) out.push(`${where} reaches below row ${rows}, the last one`);
    }
    const text = (v, what) => {
      const problem = v === undefined ? null : textProblem(v, `${where}: its ${what}`);
      if (problem) out.push(problem);
    };
    const key = (v, what = "it") => {
      const problem = keyProblem(v, `${where}: ${what}`);
      if (problem) out.push(problem);
    };
    if (p.device !== undefined && (typeof p.device !== "string" || !p.device)) {
      out.push(`${where}: "device" is the id of a device, as text`);
    }
    if (p.color !== undefined && !COLORS.includes(p.color)) {
      out.push(`${where}: "color" is one of ${COLORS.join(", ")}`);
    }
    text(p.title, "title");

    if (p.type === "label") {
      if (p.text === undefined) out.push(`${where} needs "text"`);
      text(p.text, "text");
      if (p.size !== undefined && !["small", "normal", "large"].includes(p.size)) {
        out.push(`${where}: "size" is small, normal or large`);
      }
    }
    if (["readout", "toggle", "slider", "meter", "light", "choice", "stepper", "list"].includes(p.type)) {
      key(p.key);
    }
    if (p.type === "list") {
      // Which of a row's fields to show, in order. Left out, all of them, as the definition has them.
      if (p.show !== undefined) {
        const names = Array.isArray(p.show) ? p.show : [];
        if (
          !names.length || names.length > LIMITS.fields || new Set(names).size !== names.length ||
          names.some((n) => typeof n !== "string" || !FIELD.test(n))
        ) {
          out.push(`${where}: "show" is 1 to ${LIMITS.fields} names of the list's fields, each once`);
        }
      }
      // The row to mark: the one whose field is the same as a value held somewhere, such as the item now.
      if (p.mark !== undefined) {
        const m = p.mark;
        if (
          !isObject(m) || Object.keys(m).some((k) => !["field", "key", "device"].includes(k)) ||
          typeof m.field !== "string" || !FIELD.test(m.field) ||
          (m.device !== undefined && (typeof m.device !== "string" || !m.device))
        ) {
          out.push(
            `${where}: "mark" is { "field": ..., "key": ... }: the row whose field is the same as that value is marked`,
          );
        } else key(m.key, "its mark");
      }
    }
    if (p.type === "button" && p.steps === undefined) key(p.key);
    if (p.type === "button" && p.steps !== undefined) {
      // One press, several things in turn: each step sets a value or runs an action, or waits.
      if (p.key !== undefined || p.value !== undefined || p.device !== undefined) {
        out.push(
          `${where}: a button with "steps" has no "key", "device" or "value" of its own: each step has one`,
        );
      }
      if (p.title === undefined) out.push(`${where}: a button with "steps" needs a "title"`);
      if (!Array.isArray(p.steps) || !p.steps.length || p.steps.length > LIMITS.steps) {
        out.push(`${where}: "steps" is a list of 1 to ${LIMITS.steps} steps`);
      } else {
        p.steps.forEach((st, i) => {
          const at = `${where}, step ${i + 1}`;
          if (!isObject(st)) return out.push(`${at} is { "key": ..., "value": ... } or { "wait": seconds }`);
          if (st.wait !== undefined) {
            if (Object.keys(st).length > 1) out.push(`${at}: a wait has nothing but "wait"`);
            if (!Number.isFinite(st.wait) || st.wait <= 0 || st.wait > LIMITS.wait) {
              out.push(`${at}: "wait" is a number of seconds, more than 0 and ${LIMITS.wait} at most`);
            }
            return;
          }
          const extra = Object.keys(st).find((k) => !["key", "device", "value"].includes(k));
          if (extra) out.push(`${at} has "${extra}", which a step does not have`);
          const problem = keyProblem(st.key, at);
          if (problem) out.push(problem);
          if (st.device !== undefined && (typeof st.device !== "string" || !st.device)) {
            out.push(`${at}: "device" is the id of a device, as text`);
          }
          if (st.value !== undefined && !isScalar(st.value) && !isObject(st.value)) {
            out.push(`${at}: "value" is text, a number, true or false, or an action's options`);
          }
        });
      }
    }
    if (p.type === "button") {
      if (p.value !== undefined && !isScalar(p.value) && !isObject(p.value)) {
        out.push(
          `${where}: "value" is what the button sends: text, a number, true or false, or an action's options`,
        );
      }
      if (p.lit !== undefined) {
        if (!isObject(p.lit) || Object.keys(p.lit).some((k) => !["key", "device", "is"].includes(k))) {
          out.push(
            `${where}: "lit" is { "key": ..., "is": ... }: the value that lights the button, and what it must be`,
          );
        } else {
          key(p.lit.key, "its lit");
          if (p.lit.is !== undefined && !isScalar(p.lit.is)) {
            out.push(`${where}: "lit.is" is text, a number, true or false`);
          }
        }
      }
    }
    if (p.type === "toggle") {
      for (const k of ["on", "off"]) {
        if (p[k] !== undefined && !isScalar(p[k])) {
          out.push(`${where}: "${k}" is text, a number, true or false`);
        }
      }
    }
    if (["slider", "meter", "stepper"].includes(p.type)) {
      for (const k of ["min", "max", "step"]) {
        if (p[k] !== undefined && !Number.isFinite(p[k])) out.push(`${where}: "${k}" is a number`);
      }
      if (Number.isFinite(p.min) && Number.isFinite(p.max) && p.min >= p.max) {
        out.push(`${where}: "min" has to be less than "max"`);
      }
      if (p.step !== undefined && !(p.step > 0)) out.push(`${where}: "step" has to be more than nothing`);
    }
    // Tied to an action: which of its options the piece's value goes in, and what says where it stands.
    if (["slider", "choice", "stepper"].includes(p.type)) {
      if (p.sends !== undefined) {
        if (typeof p.sends !== "string" || !p.sends || p.sends.length > 64) {
          out.push(`${where}: "sends" is the id of the action's option the ${p.type}'s value goes in`);
        }
        if (p.type !== "choice" && (!Number.isFinite(p.min) || !Number.isFinite(p.max))) {
          out.push(
            `${where}: a ${p.type} that "sends" needs "min" and "max": an action has no range of its own`,
          );
        }
      }
      if (p.shows !== undefined) {
        if (p.sends === undefined) out.push(`${where}: "shows" goes with "sends"`);
        if (!isObject(p.shows) || Object.keys(p.shows).some((k) => !["key", "device"].includes(k))) {
          out.push(`${where}: "shows" is { "key": ... }: the value that says what it is now`);
        } else key(p.shows.key, "its shows");
      }
    }
    // What a strip shows beside its name, each a value of a device: the color of its label, the picture on
    // it, and for a slider the meter that stands beside it.
    for (
      const [k, means] of [
        ["tint", "the value that holds the color of its label, such as console/input/1/color"],
        ["icon", "the value that holds the picture on its label, such as console/input/1/icon"],
        ["meter", "the meter shown beside it, such as console/input/1/meter"],
      ]
    ) {
      if (p[k] === undefined || !WORDS[p.type].includes(k)) continue;
      if (!isObject(p[k]) || Object.keys(p[k]).some((w) => !["key", "device"].includes(w))) {
        out.push(`${where}: "${k}" is { "key": ... }: ${means}`);
        continue;
      }
      key(p[k].key, `its ${k}`);
      if (p[k].device !== undefined && (typeof p[k].device !== "string" || !p[k].device)) {
        out.push(`${where}: "${k}" names a device that is not text`);
      }
    }
    if (p.type === "light" && p.is !== undefined && !isScalar(p.is)) {
      out.push(`${where}: "is" is the value that lights it: text, a number, true or false`);
    }
    if (p.type === "choice") {
      const o = p.options;
      if (!Array.isArray(o) || o.length < 2 || o.length > 12) {
        out.push(`${where} needs "options": 2 to 12 of { "value": ..., "title": "..." }`);
      } else {
        const seen = new Set();
        o.forEach((x, n) => {
          const bad = !isObject(x) || !isScalar(x.value) ||
            Object.keys(x).some((k) => !["value", "title"].includes(k)) ||
            (x.title !== undefined && (typeof x.title !== "string" || x.title.length > 40));
          if (bad) {
            out.push(
              `${where}: option ${
                n + 1
              } is { "value": ..., "title": "..." }: what it sends, and up to 40 characters of words`,
            );
          } else if (seen.has(String(x.value))) out.push(`${where}: two of its options send ${x.value}`);
          else seen.add(String(x.value));
        });
      }
    }
    if (p.type === "countdown") {
      // A time of day, or a value that holds a date and time: when the next thing on a plan starts, say.
      if (isObject(p.until)) {
        const bad = textProblem(p.until, `${where}: "until"`);
        if (bad) out.push(bad);
      } else if (typeof p.until !== "string" || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(p.until)) {
        out.push(
          `${where} needs "until": the time of day it counts down to, such as "10:30", or { "key": ... } for a value that holds a date and time`,
        );
      }
    }
    if (p.type === "goto") {
      if (typeof p.page !== "string" || !p.page) {
        out.push(`${where} needs "page": the name of a page of this canvas`);
      } else if (count.pages && !count.pages.includes(p.page)) {
        out.push(`${where} goes to the page "${p.page}", which this canvas does not have`);
      }
    }
    if (p.type === "clock" && p.seconds !== undefined && typeof p.seconds !== "boolean") {
      out.push(`${where}: "seconds" is true or false`);
    }
    if (p.type === "group") {
      if (depth >= LIMITS.depth) return out.push(`${where} is a group inside too many groups`);
      const r = p.repeat;
      if (r !== undefined) {
        const list = isObject(r) && Array.isArray(r.each);
        const range = isObject(r) && Number.isInteger(r.from) && Number.isInteger(r.to);
        if (!isObject(r) || typeof r.as !== "string" || !NAME.test(r.as) || list === range) {
          out.push(
            `${where}: "repeat" is { "as": "n", "from": 1, "to": 8 } or { "as": "n", "each": [1, 2, 5] }`,
          );
        } else if (range && (r.to < r.from || r.to - r.from >= LIMITS.repeat)) {
          out.push(`${where}: "repeat" runs from a number up to a larger one, ${LIMITS.repeat} at most`);
        } else if (
          list && (!r.each.length || r.each.length > LIMITS.repeat ||
            !r.each.every((v) => typeof v === "string" || Number.isFinite(v)))
        ) {
          out.push(`${where}: "repeat.each" is a list of names or numbers, ${LIMITS.repeat} at most`);
        } else if (Object.keys(r).some((k) => !["as", "from", "to", "each"].includes(k))) {
          out.push(`${where}: "repeat" has a word it does not know`);
        }
      }
      if (!Array.isArray(p.pieces) || !p.pieces.length) return out.push(`${where} needs "pieces"`);
      const inner = Array.isArray(at) && whole(at[2]) ? at[2] : 1;
      p.pieces.forEach((c, i) =>
        pieceProblems(c, `${where}, piece ${i + 1}`, inner, depth + 1, out, count, rows)
      );
    }
  }

  /** Why this document cannot be drawn as a canvas, each reason in words. Nothing in the list means it can. */
  function check(doc) {
    const out = [];
    if (!isObject(doc) || doc.kind !== "canvas") {
      return ['It is not a canvas: it does not say "kind": "canvas"'];
    }
    for (const k of Object.keys(doc)) {
      if (!["$schema", "kind", "name", "columns", "pages", "desktop"].includes(k)) {
        out.push(`It has "${k}", which a canvas does not have`);
      }
    }
    if (typeof doc.name !== "string" || !doc.name.trim() || doc.name.length > 60) {
      out.push('It needs a "name" of 60 characters at most');
    }
    const columns = doc.columns ?? 4;
    if (!whole(columns) || columns > LIMITS.columns) {
      out.push(`"columns" is how many columns its grid has: 1 to ${LIMITS.columns}`);
    }
    pagesProblems(doc.pages, whole(columns) ? columns : 4, LIMITS.rows, "", out);
    if (doc.desktop !== undefined) {
      const d = doc.desktop;
      const [fewest, most] = LIMITS.desktop.columns, [lowest, highest] = LIMITS.desktop.rows;
      if (!isObject(d)) {
        out.push('"desktop" is the layout for a computer: { "columns": 48, "rows": 27, "pages": [...] }');
      } else {
        for (const k of Object.keys(d)) {
          if (!["columns", "rows", "pages"].includes(k)) {
            out.push(`"desktop" has "${k}", which it does not have`);
          }
        }
        const across = d.columns ?? DESKTOP_COLUMNS;
        const down = d.rows ?? desktopRows(whole(across) ? across : DESKTOP_COLUMNS);
        if (!whole(across) || across < fewest || across > most) {
          out.push(`"desktop.columns" is how many columns the desktop grid has: ${fewest} to ${most}`);
        }
        if (!whole(down) || down < lowest || down > highest) {
          out.push(`"desktop.rows" is how many rows the desktop grid has: ${lowest} to ${highest}`);
        }
        pagesProblems(
          d.pages,
          whole(across) ? across : DESKTOP_COLUMNS,
          whole(down) ? down : desktopRows(DESKTOP_COLUMNS),
          "Desktop ",
          out,
        );
      }
    }
    return out.slice(0, 20);
  }

  /** What is wrong with one layout's pages. `prefix` says which layout, for a desktop one. */
  function pagesProblems(pages, columns, rows, prefix, out) {
    if (!Array.isArray(pages) || !pages.length || pages.length > LIMITS.pages) {
      out.push(`${prefix ? `"desktop" needs` : "It needs"} "pages": a list of 1 to ${LIMITS.pages}`);
      return;
    }
    pages.forEach((page, i) => {
      const where = `${prefix}Page ${i + 1}`.replace(/^Desktop P/, "Desktop p");
      if (!isObject(page)) return out.push(`${where} is not a page`);
      for (const k of Object.keys(page)) {
        if (!["name", "pieces"].includes(k)) out.push(`${where} has "${k}", which a page does not have`);
      }
      if (typeof page.name !== "string" || !page.name.trim() || page.name.length > 40) {
        out.push(`${where} needs a "name" of 40 characters at most`);
      }
      if (!Array.isArray(page.pieces)) return out.push(`${where} needs "pieces": a list`);
      const count = { n: 0, pages: pages.map((pg) => isObject(pg) ? pg.name : undefined) };
      page.pieces.forEach((p, j) =>
        pieceProblems(p, `${where}, piece ${j + 1}`, columns, 0, out, count, rows)
      );
      if (count.n > LIMITS.pieces) out.push(`${where} has more than ${LIMITS.pieces} pieces`);
    });
  }

  // --- Its two layouts ---

  /**
   * One layout of a canvas as a canvas of its own, so everything that draws, checks or changes a canvas
   * works on either. "mobile" is the canvas itself. "desktop" is its desktop layout, with its grid's size
   * written out and `fixed` set: a desktop grid is a whole screen, every row of it there, drawn to fit.
   * A canvas with no desktop layout gives null for "desktop".
   */
  function face(doc, which) {
    if (which !== "desktop") return doc;
    const d = doc.desktop;
    if (!isObject(d)) return null;
    const columns = d.columns ?? DESKTOP_COLUMNS;
    return {
      kind: "canvas",
      name: doc.name,
      columns,
      rows: d.rows ?? desktopRows(columns),
      fixed: true,
      pages: d.pages,
    };
  }

  /** The canvas with one of its layouts replaced by a face of it, changed. The other layout is kept. */
  function unface(doc, changed, which) {
    if (which !== "desktop") {
      const { fixed: _f, rows: _r, ...mobile } = changed;
      return doc.desktop === undefined ? mobile : { ...mobile, desktop: doc.desktop };
    }
    return {
      ...doc,
      name: changed.name,
      desktop: { columns: changed.columns, rows: changed.rows, pages: changed.pages },
    };
  }

  /** An empty desktop layout for a canvas, with a page for each of its pages, by the same names. */
  function emptyDesktop(doc) {
    return {
      columns: DESKTOP_COLUMNS,
      rows: desktopRows(DESKTOP_COLUMNS),
      pages: doc.pages.map((pg) => ({ name: pg.name, pieces: [] })),
    };
  }

  // --- Where every piece goes ---

  /** Put what the names stand for into a text. A name nobody has a value for is left, and reported. */
  function fill(text, scope, missing) {
    return String(text).replace(/\{([^}]*)\}/g, (all, name) => {
      const v = scope[name];
      if (v === undefined || v === "") {
        if (missing && !missing.includes(name)) missing.push(name);
        return all;
      }
      return String(v);
    });
  }
  const items = (r) => r.each ? r.each : Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i);
  const span = (p) => ({ wide: p.at[2] ?? 1, tall: p.at[3] });

  /** How many rows a piece takes. A group with no height of its own is as tall as what is in it. */
  function tallOf(p) {
    if (p.at[3] !== undefined || p.type !== "group") return p.at[3] ?? 1;
    const one = Math.max(...p.pieces.map((c) => c.at[1] + tallOf(c) - 1));
    const head = p.title === undefined ? 0 : 1;
    if (!p.repeat) return head + one;
    const wide = Math.max(...p.pieces.map((c) => c.at[0] + (c.at[2] ?? 1) - 1));
    const across = Math.max(1, Math.floor((p.at[2] ?? 1) / wide));
    return head + Math.ceil(items(p.repeat).length / across) * one;
  }

  /**
   * One page as a flat list of pieces, each with its place on the canvas's own grid. Groups are unfolded:
   * what is inside one is placed from the group's corner, and a group that repeats lays its pieces out once
   * for each item, left to right, starting a new row when it runs out of room. A group leaves a backdrop
   * behind for the screen to draw. Names in braces are filled from the scope: the repeat a piece is inside,
   * then the person's own slots.
   */
  function layout(canvas, pageIndex, slots = {}) {
    const page = canvas.pages[pageIndex] ?? canvas.pages[0];
    const out = [];
    const text = (v, scope, missing) =>
      v === undefined ? undefined : typeof v === "string" ? fill(v, scope, missing) : {
        key: fill(v.key, scope, missing),
        ...(v.device === undefined ? {} : { device: fill(v.device, scope, missing) }),
      };
    const place = (p, col, row, scope, path) => {
      if (out.length >= LIMITS.drawn) return;
      const { wide } = span(p);
      const tall = tallOf(p);
      // What a piece cannot work without, when nobody has a value for it: a name in its key or its device.
      const missing = [];
      const made = { type: p.type, col, row, wide, tall, path, missing };
      if (p.title !== undefined) made.title = text(p.title, scope);
      if (p.type === "group") {
        out.push(made);
        const head = p.title === undefined ? 0 : 1;
        if (!p.repeat) {
          p.pieces.forEach((c, i) =>
            place(c, col + c.at[0] - 1, row + head + c.at[1] - 1, scope, `${path}/${i + 1}`)
          );
          return;
        }
        const itemWide = Math.max(...p.pieces.map((c) => c.at[0] + (c.at[2] ?? 1) - 1));
        const itemTall = Math.max(...p.pieces.map((c) => c.at[1] + tallOf(c) - 1));
        const across = Math.max(1, Math.floor(wide / itemWide));
        items(p.repeat).forEach((value, n) => {
          const inner = { ...scope, [p.repeat.as]: value };
          const x = col + (n % across) * itemWide, y = row + head + Math.floor(n / across) * itemTall;
          p.pieces.forEach((c, i) =>
            place(c, x + c.at[0] - 1, y + c.at[1] - 1, inner, `${path}/${i + 1}@${value}`)
          );
        });
        return;
      }
      for (const k of WORDS[p.type]) {
        if (p[k] === undefined || k === "title") continue;
        if (k === "key" || k === "device") made[k] = fill(p[k], scope, missing);
        else if (k === "text") made.text = text(p.text, scope);
        else if (k === "lit") {
          made.lit = {
            key: fill(p.lit.key, scope, missing),
            ...(p.lit.device === undefined ? {} : { device: fill(p.lit.device, scope, missing) }),
            is: p.lit.is ?? true,
          };
        } else if (k === "steps") {
          made.steps = p.steps.map((st) =>
            st.wait !== undefined ? { wait: st.wait } : {
              key: fill(st.key, scope, missing),
              ...(st.device === undefined ? {} : { device: fill(st.device, scope, missing) }),
              ...(st.value === undefined ? {} : { value: st.value }),
            }
          );
        } else if (k === "mark") {
          made.mark = {
            field: p.mark.field,
            key: fill(p.mark.key, scope, missing),
            ...(p.mark.device === undefined ? {} : { device: fill(p.mark.device, scope, missing) }),
          };
        } else if (k === "shows" || k === "tint" || k === "icon" || k === "meter") {
          made[k] = {
            key: fill(p[k].key, scope, missing),
            ...(p[k].device === undefined ? {} : { device: fill(p[k].device, scope, missing) }),
          };
        } else made[k] = p[k];
      }
      out.push(made);
    };
    page.pieces.forEach((p, i) => place(p, p.at[0], p.at[1], { ...slots }, String(i + 1)));
    return {
      columns: canvas.columns ?? 4,
      rows: canvas.fixed ? canvas.rows : out.reduce((most, p) => Math.max(most, p.row + p.tall - 1), 1),
      fixed: !!canvas.fixed,
      pieces: out,
      cut: out.length >= LIMITS.drawn,
    };
  }

  // --- What a person may reach, and what a key is ---

  const capabilityOf = (key) => key.slice(0, key.indexOf("/"));

  /**
   * Whether a key is inside one side of a person's reach, as the hub's hello gives it: capability name to
   * key patterns. This is for showing what is not theirs to touch. The hub decides again, whatever a
   * screen sends.
   */
  function may(side, key) {
    const capability = capabilityOf(key);
    const parts = key.slice(capability.length + 1).split("/");
    return Object.entries(side || {}).some(([name, patterns]) =>
      (name === capability || (name === "any" && capability !== "log" && capability !== "documents")) &&
      patterns.some((pattern) => {
        if (pattern === "**") return true;
        const want = pattern.split("/");
        return want.length === parts.length && want.every((w, i) => w === "*" || w === parts[i]);
      })
    );
  }

  /** The device a piece is about: the one it names, or the first one that has that kind of value. */
  function deviceFor(plugins, key, named) {
    if (named !== undefined) return plugins.find((p) => p.id === named) ?? null;
    return plugins.find((p) => p.capabilities && capabilityOf(key) in p.capabilities) ?? null;
  }

  /** What a device says of itself under one capability, by the dotted name of the option. */
  function optionOf(plugin, capability, name) {
    let at = ((plugin && plugin.capabilities) || {})[capability];
    for (const part of name.split(".")) at = at == null ? undefined : at[part];
    return at;
  }
  /** The parts of a key that a definition's name leaves open, when the key fits it. Null when it does not. */
  function fits(def, parts) {
    const want = def.key.split("/");
    if (want.length !== parts.length || !want.every((w, i) => w.startsWith("{") || w === parts[i])) {
      return null;
    }
    // Which one of its kind this is, in words: "input 3, bus 2". A part the device names itself already
    // says what it is, and such parts read together: "dca 3", not "sort dca, which 3".
    const named = def.names || [];
    const out = [];
    let together = false;
    want.forEach((w, i) => {
      // A fixed word between two things the device names keeps them apart: "main st, mtx 1".
      if (!w.startsWith("{")) return void (together = false);
      const own = named.includes(w.slice(1, -1));
      if (own && together) out[out.length - 1] += ` ${parts[i]}`;
      else out.push(own ? parts[i] : `${w.slice(1, -1)} ${parts[i]}`);
      together = own;
    });
    return out.join(", ");
  }

  /**
   * What a key is: its kind, whether it can be changed, its range and unit. Null when nothing defines it.
   * A meter is described as a number that cannot be changed, marked `meter`: it is not among a device's
   * values, and arrives in messages of its own. It is marked `absent` when the device does not say it has it.
   */
  function describe(key, definitions, plugin) {
    const capability = capabilityOf(key);
    const generic = /^generic\/(reading|action|ready)\/[^/]+$/.exec(key);
    if (generic) {
      return generic[1] === "reading"
        ? { kind: "text", writable: false, titleKey: key + "/title" }
        : { kind: "trigger", writable: true, titleKey: key + "/title" };
    }
    const parts = key.slice(capability.length + 1).split("/");
    const bound = (v) => {
      if (typeof v === "number") return v;
      if (typeof v !== "string" || !plugin) return undefined;
      const at = optionOf(plugin, capability, v);
      return typeof at === "number" ? at : undefined;
    };
    const defined = definitions[capability] || {};
    for (const def of defined.values || []) {
      const which = fits(def, parts);
      if (which === null) continue;
      return {
        kind: def.kind,
        // Some values can be set only on a device that says it can set them.
        writable: !!def.writable ||
          !!(def.writableWhen && plugin && optionOf(plugin, capability, def.writableWhen)),
        title: def.title,
        which,
        unit: def.unit,
        // Set only for text that holds something more than words, such as a date and time.
        ...(def.format ? { format: def.format } : {}),
        // One of a few fixed words: each one this device has, with what a person is shown for it.
        ...(def.choices
          ? {
            choices: def.choices
              .filter((c) => {
                const has = def.offered && plugin ? optionOf(plugin, capability, def.offered) : undefined;
                return !Array.isArray(has) || has.includes(c.value);
              })
              .map((c) => ({ value: c.value, title: c.title })),
          }
          : {}),
        // Set only for a list: what every row holds.
        ...(def.fields ? { fields: def.fields } : {}),
        // Set only for a list about people: which field is the person, and which their name.
        ...(def.people ? { people: def.people } : {}),
        min: bound(def.min),
        max: bound(def.max),
      };
    }
    for (const def of defined.meters || []) {
      const which = fits(def, parts);
      if (which === null) continue;
      return {
        kind: "number",
        meter: true,
        writable: false,
        title: def.title,
        which,
        unit: def.unit,
        ...(plugin && def.when && !optionOf(plugin, capability, def.when) ? { absent: true } : {}),
        min: bound(def.min),
        max: bound(def.max),
        // Where its kind says a reading is high, and where it is too much. Either may be missing.
        ...(bound(def.high) === undefined ? {} : { high: bound(def.high) }),
        ...(bound(def.over) === undefined ? {} : { over: bound(def.over) }),
      };
    }
    return null;
  }

  /** The most meters of one device that are listed. A board has a few hundred at most. */
  const MOST_METERS = 2000;
  /**
   * The name of every meter a device has: the ones it says it has, worked out from the definitions the hub
   * hands a screen, and the ones the hub has heard from it under names the device chose.
   */
  function meters(definitions, plugin) {
    const out = [];
    for (const capability of Object.keys((plugin && plugin.capabilities) || {})) {
      for (const def of (definitions[capability] || {}).meters || []) {
        if (def.when && !optionOf(plugin, capability, def.when)) continue;
        // One under a name the device chose cannot be counted out. The hub says which it has heard.
        if (def.names && def.names.length) continue;
        let paths = [capability];
        for (const part of def.key.split("/")) {
          if (!part.startsWith("{")) {
            paths = paths.map((p) => `${p}/${part}`);
            continue;
          }
          // A part in braces is counted from 1, up to what the device says it has of them.
          const named = (def.bounds || {})[part.slice(1, -1)];
          const most = named ? optionOf(plugin, capability, named) : 1;
          const n = Number.isInteger(most) && most > 0 ? Math.min(most, MOST_METERS) : 0;
          paths = paths.flatMap((p) => Array.from({ length: n }, (_, i) => `${p}/${i + 1}`)).slice(
            0,
            MOST_METERS,
          );
        }
        out.push(...paths);
        if (out.length >= MOST_METERS) return out.slice(0, MOST_METERS);
      }
    }
    // And the ones the hub says the device has sent under names of its own, where they are meters.
    for (const key of (plugin && plugin.meters) || []) {
      if (out.length >= MOST_METERS) break;
      if (typeof key !== "string" || out.includes(key)) continue;
      const found = describe(key, definitions, plugin);
      if (found && found.meter && !found.absent) out.push(key);
    }
    return out;
  }

  // --- A time, as the person looking would say it ---

  const DAY = 24 * 60 * 60 * 1000;
  /**
   * A date and time in the words and the time zone of whoever is looking: "Sun 9:00 AM" when it is within six
   * days either way, "Nov 29, 9:00 AM" when it is further off, with the year when that differs. What is shown
   * never depends on which day today is, so it stays true while it sits on a screen. Text that is not a time
   * is given back as it came.
   */
  function timeWords(text, now = Date.now(), where = {}) {
    const at = Date.parse(text);
    if (Number.isNaN(at)) return String(text);
    const parts = Math.abs(at - now) < 6 * DAY
      ? { weekday: "short" }
      : { month: "short", day: "numeric", ...(sameYear(at, now, where) ? {} : { year: "numeric" }) };
    return new Intl.DateTimeFormat(where.locale, {
      ...parts,
      hour: "numeric",
      minute: "2-digit",
      timeZone: where.timeZone,
    })
      .format(at);
  }
  const yearOf = (ms, where) =>
    new Intl.DateTimeFormat("en", { year: "numeric", timeZone: where.timeZone }).format(ms);
  const sameYear = (a, b, where) => yearOf(a, where) === yearOf(b, where);
  /** A length of time in seconds, as a person reads one: "45 s" under a minute, then 3:30, then 1:05:00. */
  function lengthWords(seconds) {
    const s = Math.round(seconds);
    if (!Number.isFinite(s) || s < 60) return `${Number.isFinite(s) ? s : seconds} s`;
    const two = (n) => String(n).padStart(2, "0");
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
  }
  /** The same time in full, for when someone asks: the whole date, the seconds and the time zone. */
  function timeInFull(text, where = {}) {
    const at = Date.parse(text);
    if (Number.isNaN(at)) return "";
    return new Intl.DateTimeFormat(where.locale, {
      dateStyle: "full",
      timeStyle: "long",
      timeZone: where.timeZone,
    })
      .format(at);
  }

  // --- A canvas from what a device already has ---

  /**
   * A canvas of a device's ready-made buttons: a page for each group its author put them in, in the order
   * of their names. The buttons take their words from the device, so they stay right when it changes.
   */
  function fromReady(plugin, values) {
    const groups = new Map();
    for (const key of Object.keys(values)) {
      const made = /^generic\/ready\/([^/]+)\/title$/.exec(key);
      if (!made) continue;
      const group = String(values[`generic/ready/${made[1]}/group`] || "Buttons").trim().slice(0, 40) ||
        "Buttons";
      groups.set(group, [...(groups.get(group) ?? []), { id: made[1], title: String(values[key]) }]);
    }
    const pages = [...groups].sort(([a], [b]) => a.localeCompare(b)).slice(0, LIMITS.pages).map((
      [name, all],
    ) => ({
      name,
      pieces: all.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))
        .slice(0, LIMITS.pieces).map((b, i) => ({
          type: "button",
          at: [1 + (i % 2) * 2, 1 + Math.floor(i / 2), 2, 1],
          device: plugin.id,
          key: `generic/ready/${b.id}`,
        })),
    }));
    return pages.length
      ? { kind: "canvas", name: String(plugin.name).slice(0, 60), columns: 4, pages }
      : null;
  }

  // --- A slider's travel ---

  // A level in decibels is not spread evenly: the first tenth of travel covers off to -60 dB, so the part
  // a person mixes in gets the room.
  const KNEE = -60, KNEE_AT = 0.1;
  const tapered = (r) => r.unit === "dB" && r.min < KNEE && r.max > KNEE;

  /** How far along its travel a value sits, from 0 to 1. */
  function toPlace(value, r) {
    const v = Math.min(r.max, Math.max(r.min, Number(value)));
    if (!Number.isFinite(v)) return 0;
    if (!tapered(r)) return (v - r.min) / (r.max - r.min);
    return v <= KNEE
      ? (v - r.min) / (KNEE - r.min) * KNEE_AT
      : KNEE_AT + (v - KNEE) / (r.max - KNEE) * (1 - KNEE_AT);
  }
  /** The value at a place along the travel, rounded to the slider's step. */
  function fromPlace(place, r) {
    const p = Math.min(1, Math.max(0, place));
    const raw = !tapered(r)
      ? r.min + p * (r.max - r.min)
      : p <= KNEE_AT
      ? r.min + p / KNEE_AT * (KNEE - r.min)
      : KNEE + (p - KNEE_AT) / (1 - KNEE_AT) * (r.max - KNEE);
    const step = r.step > 0 ? r.step : 1;
    const stepped = Math.round((raw - r.min) / step) * step + r.min;
    return Math.min(r.max, Math.max(r.min, Number(stepped.toFixed(6))));
  }
  /** The step a slider moves in when its canvas does not say. */
  const stepFor = (r) => r.unit === "dB" ? 0.5 : r.max - r.min <= 2 ? 0.01 : 1;

  // --- What a word a value holds looks like, as the device's driver says ---

  const NOTE_TESTS = new WeakMap();
  /** The driver's note for a value: the first whose name fits, a star being any run within one part. */
  function noteFor(plugin, key) {
    const notes = (plugin && plugin.notes) || [];
    if (!notes.length) return undefined;
    let tests = NOTE_TESTS.get(notes);
    if (!tests) {
      tests = notes.map((n) =>
        new RegExp(
          "^" + String(n.key).replace(/[.$+?^{}()|[\]\\-]/g, "\\$&").replaceAll("*", "[^/]*") + "$",
        )
      );
      NOTE_TESTS.set(notes, tests);
    }
    const at = tests.findIndex((t) => t.test(key));
    return at < 0 ? undefined : notes[at];
  }
  /**
   * What the word a value holds is called and looks like, where its device's driver says: its title, its
   * color as #rrggbb, and the path of a picture of it. Null when the driver says nothing of that word.
   */
  function look(plugin, key, value) {
    const note = noteFor(plugin, key);
    const choice = note && Array.isArray(note.choices) && typeof value === "string"
      ? note.choices.find((c) => c && c.value === value)
      : undefined;
    if (!choice) return null;
    return {
      ...(typeof choice.title === "string" ? { title: choice.title } : {}),
      ...(typeof choice.color === "string" && /^#[0-9a-f]{6}$/.test(choice.color)
        ? { color: choice.color }
        : {}),
      ...(typeof choice.image === "string" ? { image: choice.image } : {}),
    };
  }
  /** Whether the words a value can hold have colors, and whether they have pictures. */
  function looks(plugin, key) {
    const choices = (noteFor(plugin, key) || {}).choices || [];
    return { color: choices.some((c) => c && c.color), image: choices.some((c) => c && c.image) };
  }
  /** What to write in on a color so that it reads: "dark" on a light color, "light" on a dark one. */
  function inkOn(color) {
    const n = parseInt(color.slice(1), 16);
    const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    // Where black and white stand out equally from it.
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "dark" : "light";
  }
  /**
   * What a piece tied to a value can show with it. The thing a value belongs to is the nearest part of its
   * name that has a name of its own: console/input/3 for console/input/3/bus/2/level. That thing's name, the
   * color and picture of its label and its meter are each given where `has` says the device has one. Null
   * when nothing above the value has a name.
   */
  function beside(key, has) {
    const parts = key.split("/");
    for (let n = parts.length - 1; n >= 2; n--) {
      const base = parts.slice(0, n).join("/");
      if (!has(base + "/name")) continue;
      const out = { name: base + "/name" };
      for (const k of ["color", "icon", "meter"]) {
        if (base + "/" + k !== key && has(base + "/" + k)) out[k] = base + "/" + k;
      }
      return out;
    }
    return null;
  }

  globalThis.SkillfullyCanvas = {
    TYPES,
    COLORS,
    LIMITS,
    check,
    face,
    unface,
    emptyDesktop,
    DESKTOP_COLUMNS,
    desktopRows,
    layout,
    tallOf,
    fill,
    may,
    deviceFor,
    describe,
    meters,
    look,
    looks,
    inkOn,
    beside,
    timeWords,
    timeInFull,
    lengthWords,
    fromReady,
    toPlace,
    fromPlace,
    stepFor,
  };
})();
