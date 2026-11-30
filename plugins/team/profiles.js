// Profiles, with no page in them: what is read from the board, what is kept, and what putting it back asks for.
//
// A profile holds what is one person's on a board for one part: the settings of some inputs, and the sends
// from every input into the buses that person hears. Each setting is kept under a name that says which of
// the profile's inputs or buses it belongs to, by its place in the profile and not by its number on the board:
//
//   in/1/mute  in/1/own/eq/1g  in/1/bus/3/level   a setting of the profile's first input
//   in/1/ear/2/level                              the first input's send into the second bus they hear
//   ear/1/from/12/level                           input 12's send into the first bus they hear
//
// That is what lets a profile be read from input 12 and bus 5 and put on input 9 and bus 7. This file does
// not know what any setting means. It groups them the way their names already do.
(() => {
  /** How many saved versions a profile keeps. A document can be 64 KB, and a whole channel is about 7. */
  const MOST_VERSIONS = 5;
  /** Room left for the rest of a document after its versions. */
  const DOCUMENT_ROOM = 60_000;
  /** The groups with shared names, in the order they are shown. The board's own come after, by name. */
  const SHARED = ["strip", "bus", "ears", "preamp"];
  const TITLES = { strip: "Mute and fader", bus: "Sends", ears: "Sends into the ears", preamp: "Preamp" };

  const plain = (value) => ["number", "string", "boolean"].includes(typeof value);
  const byNumber = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const size = (doc) => new TextEncoder().encode(JSON.stringify(doc)).length;

  /** Where a version was read from: the inputs and the buses, in the order its names count them. */
  const places = (version) => ({ inputs: [...(version?.inputs || [])], ears: [...(version?.ears || [])] });

  /** A kept setting's name, taken apart: whose it is, which group it is in, and what is left of the name. */
  function parse(name) {
    const p = name.split("/");
    const at = Number(p[1]);
    if (p[0] === "ear") {
      return { where: "ear", at, kind: "ears", own: false, from: Number(p[3]), tail: p.slice(4).join("/") };
    }
    const rest = p.slice(2);
    const said = { where: "in", at, own: false, rest: rest.join("/") };
    if (rest[0] === "own") {
      return { ...said, kind: `own/${rest[1]}`, own: true, tail: rest.slice(2).join("/") };
    }
    if (rest[0] === "ear") {
      return { ...said, kind: "ears", ear: Number(rest[1]), tail: rest.slice(2).join("/") };
    }
    if (rest[0] === "bus") {
      return { ...said, kind: "bus", bus: Number(rest[1]), tail: rest.slice(2).join(" ") };
    }
    if (rest[0] === "preamp") return { ...said, kind: "preamp", tail: rest.slice(1).join("/") };
    return { ...said, kind: "strip", tail: rest.join("/") };
  }

  /**
   * The order kept settings are shown in: the profile's inputs, then its buses, and on each the shared
   * groups in their fixed order, then the board's own by name.
   */
  function inOrder(a, b) {
    const x = parse(a), y = parse(b);
    return (x.where === y.where ? 0 : x.where === "in" ? -1 : 1) || x.at - y.at ||
      (x.own === y.own ? 0 : x.own ? 1 : -1) ||
      (x.own ? byNumber(x.kind, y.kind) : SHARED.indexOf(x.kind) - SHARED.indexOf(y.kind)) || byNumber(a, b);
  }

  /**
   * The group a setting is shown in, from its name alone. One of the board's own is in the group the board
   * put it in. `kind` is the group whichever input it is on, and `id` is the group on that one input or bus.
   */
  function groupOf(name) {
    const n = parse(name);
    const title = n.own ? n.kind.slice(4) : n.where === "ear" ? "From the other inputs" : TITLES[n.kind];
    return { id: `${n.where}/${n.at}/${n.kind}`, kind: n.kind, title, own: n.own, where: n.where, at: n.at };
  }

  /**
   * What a setting is called inside its group: "3 level" for a send, the board's own name for its own.
   * A send into a bus they hear says which bus, when `at` says where the profile's buses are.
   */
  function labelOf(name, at = null) {
    const n = parse(name);
    if (n.where === "ear") return `${n.from} ${n.tail}`;
    if (n.kind === "ears") return `bus ${at?.ears?.[n.ear - 1] ?? n.ear} ${n.tail}`;
    if (n.kind === "bus") return `${n.bus} ${n.tail}`;
    if (n.own) return n.tail;
    return n.tail.split("/").pop();
  }

  /**
   * Everything that could be kept for some inputs and buses, from the values a board reports, under the
   * names a profile keeps them by. A value that is not a setting is left out: a list, and an input's name,
   * which a board does not let anyone set. `values` is full name to value, as a Map or an object.
   */
  function read(values, kind, at) {
    const start = `${kind}/input/`;
    const out = {};
    const entries = values instanceof Map ? values.entries() : Object.entries(values);
    for (const [key, value] of entries) {
      if (!key.startsWith(start) || !plain(value)) continue;
      const cut = key.indexOf("/", start.length);
      if (cut < 0) continue;
      const input = Number(key.slice(start.length, cut)), rest = key.slice(cut + 1);
      if (rest === "name") continue;
      const i = at.inputs.indexOf(input) + 1;
      const send = /^bus\/(\d+)\/(.+)$/.exec(rest);
      const k = send ? at.ears.indexOf(Number(send[1])) + 1 : 0;
      if (i) out[k ? `in/${i}/ear/${k}/${send[2]}` : `in/${i}/${rest}`] = value;
      else if (k) out[`ear/${k}/from/${input}/${send[2]}`] = value;
    }
    return out;
  }

  /**
   * Kept settings as they are shown: each input, then each bus, and inside each its groups. The shared
   * groups come first, in a fixed order, then the board's own by name. `at` says where each was read from.
   */
  function sections(kept, at) {
    const found = new Map();
    for (const [name, value] of Object.entries(kept)) {
      const n = parse(name), g = groupOf(name);
      const id = `${n.where}/${n.at}`;
      if (!found.has(id)) {
        const from = (n.where === "in" ? at.inputs : at.ears)[n.at - 1];
        found.set(id, { id, where: n.where, at: n.at, from, groups: new Map() });
      }
      const groups = found.get(id).groups;
      if (!groups.has(g.id)) groups.set(g.id, { ...g, settings: [] });
      groups.get(g.id).settings.push({
        name,
        label: labelOf(name, at),
        value,
        ...(n.where === "ear" ? { from: n.from, tail: n.tail } : {}),
      });
    }
    return [...found.values()]
      .sort((a, b) => a.where !== b.where ? (a.where === "in" ? -1 : 1) : a.at - b.at)
      .map((place) => ({
        ...place,
        groups: [...place.groups.values()]
          .map((g) => ({ ...g, settings: g.settings.sort((a, b) => byNumber(a.name, b.name)) }))
          .sort((a, b) =>
            a.own !== b.own
              ? (a.own ? 1 : -1)
              : a.own
              ? byNumber(a.title, b.title)
              : SHARED.indexOf(a.kind) - SHARED.indexOf(b.kind)
          ),
      }));
  }

  /** The groups there are to choose from, whichever input or bus they are on, with how many settings each has. */
  function offered(kept) {
    const kinds = new Map();
    for (const name of Object.keys(kept)) {
      const g = groupOf(name);
      if (!kinds.has(g.kind)) {
        kinds.set(g.kind, { kind: g.kind, title: g.own ? g.title : TITLES[g.kind], own: g.own, count: 0 });
      }
      kinds.get(g.kind).count++;
    }
    return [...kinds.values()].sort((a, b) =>
      a.own !== b.own
        ? (a.own ? 1 : -1)
        : a.own
        ? byNumber(a.title, b.title)
        : SHARED.indexOf(a.kind) - SHARED.indexOf(b.kind)
    );
  }

  /** The settings of the chosen groups, as a profile keeps them. */
  function capture(values, kind, at, kinds) {
    const want = new Set(kinds);
    return Object.fromEntries(
      Object.entries(read(values, kind, at)).filter(([name]) => want.has(parse(name).kind)),
    );
  }

  /**
   * What putting a version on the board asks for, when its inputs and buses are the ones `to` names:
   * `values` is full name to value, without the settings left out, and `names` is each full name back to
   * the name it is kept under.
   *
   * Two kept settings can land on one value when a profile is put somewhere else. Then the one that is
   * more this person's own stands: their input's send into their ears, before that input's other
   * settings, before another input's send into their ears. One that is left out still stands in the way
   * of the others: unchecking it means that value is not touched.
   */
  function changesFor(version, kind, to) {
    const skip = new Set(version.left_out || []);
    const whole = (n) => Number.isInteger(n) && n > 0;
    const stands = new Map(); // full name -> { name, value, weight }
    for (const [name, value] of Object.entries(version.values || {})) {
      const n = parse(name);
      let input, rest, weight;
      if (n.where === "ear") {
        [input, rest, weight] = [n.from, `bus/${to.ears[n.at - 1]}/${n.tail}`, 1];
        if (!whole(to.ears[n.at - 1])) continue;
      } else if (n.kind === "ears") {
        [input, rest, weight] = [to.inputs[n.at - 1], `bus/${to.ears[n.ear - 1]}/${n.tail}`, 3];
        if (!whole(to.ears[n.ear - 1])) continue;
      } else {
        [input, rest, weight] = [to.inputs[n.at - 1], n.rest, 2];
      }
      if (!whole(input)) continue;
      const key = `${kind}/input/${input}/${rest}`;
      if ((stands.get(key)?.weight || 0) < weight) stands.set(key, { name, value, weight });
    }
    const values = {}, names = {};
    for (const [key, s] of stands) {
      if (skip.has(s.name)) continue;
      values[key] = s.value;
      names[key] = s.name;
    }
    return { values, names };
  }

  /** Where two sets of kept settings differ: in one and not the other, or holding something else. */
  function differences(was, now, at = null) {
    const out = [];
    for (const name of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (was[name] !== now[name]) {
        out.push({ name, label: labelOf(name, at), group: groupOf(name), was: was[name], now: now[name] });
      }
    }
    return out.sort((a, b) => inOrder(a.name, b.name));
  }

  /** A document's name from a profile's: lower-case letters, digits and dashes. */
  function slug(name, taken = []) {
    const base = "profile-" +
      (String(name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(
        0,
        40,
      ) || "unnamed");
    let id = base;
    for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
    return id;
  }

  /** Whether a profile is small enough to be kept as one document. */
  const fits = (doc) => size(doc) <= DOCUMENT_ROOM;

  /** A profile with one more version, newest first. The oldest go when there are too many or it is too big. */
  function withVersion(profile, version) {
    const next = { ...profile, versions: [version, ...(profile.versions || [])].slice(0, MOST_VERSIONS) };
    while (next.versions.length > 1 && !fits(next)) next.versions = next.versions.slice(0, -1);
    return next;
  }

  /**
   * A profile as this file expects it, whenever it was written. One written when a profile held a single
   * input has `from` and names with no place in them: that is a profile of one input and no buses. The way
   * back from a recall was once kept inside the profile. It is a document of its own now, and is not carried.
   */
  function current(doc) {
    if (!doc || doc.kind !== "profile") return doc;
    const placed = (name) => `in/1/${name}`;
    const versions = (doc.versions || []).map((v) => {
      if (Array.isArray(v.inputs) || !("from" in v)) return { ...v, ...places(v) };
      const { from, ...rest } = v;
      return {
        ...rest,
        inputs: [from],
        ears: [],
        values: Object.fromEntries(Object.entries(v.values || {}).map(([n, value]) => [placed(n), value])),
        ...(v.left_out ? { left_out: v.left_out.map(placed) } : {}),
      };
    });
    const { undo: _, ...rest } = doc;
    return { ...rest, versions };
  }

  /**
   * What asking first came back with, sorted for a person: what would change, what is already so, what
   * cannot be set and why, and what needs care. `answer` is the hub's answer to a set-many with try, and
   * `names` and `at` say which kept setting each value is and where the profile is headed.
   */
  function preview(answer, names, at) {
    const out = { changes: [], same: 0, refused: [], careful: [], held: answer.held || null };
    for (const [key, v] of Object.entries(answer.values || {})) {
      const name = names[key];
      if (!name) continue;
      const row = { key, name, label: labelOf(name, at), group: groupOf(name) };
      if (!v.ok) out.refused.push({ ...row, why: (v.error && v.error.message) || "Refused." });
      else if (v.changes === false) out.same++;
      else {
        out.changes.push({ ...row, now: v.now, would: v.would });
        if (v.caution) out.careful.push({ ...row, now: v.now, would: v.would, why: v.caution });
      }
    }
    for (const rows of [out.changes, out.refused, out.careful]) rows.sort((a, b) => inOrder(a.name, b.name));
    return out;
  }

  /**
   * What happened when the values were set: how many took, how many the board changed on the way, which were
   * refused, and what each was before, by its full name, which is what undoing it sets.
   */
  function outcome(answer, names = {}, at = null) {
    const out = { set: 0, adjusted: [], refused: [], before: {} };
    for (const [key, v] of Object.entries(answer.values || {})) {
      const name = names[key];
      const row = name ? { name, label: labelOf(name, at), group: groupOf(name) } : { name: key, label: key };
      if (!v.ok) {
        out.refused.push({ ...row, why: (v.error && v.error.message) || "Refused." });
        continue;
      }
      if (v.superseded) continue;
      out.set++;
      if (v.adjusted) out.adjusted.push({ ...row, asked: v.requested, holds: v.value });
      if (v.before !== undefined && v.before !== null && v.before !== v.value) out.before[key] = v.before;
    }
    return out;
  }

  /** How a value is shown: on and off for a switch, the value itself for anything else. */
  const shown = (
    v,
  ) => (v === true
    ? "On"
    : v === false
    ? "Off"
    : v === undefined || v === null || v === ""
    ? "–"
    : String(v));

  globalThis.SkillfullyTeam = {
    MOST_VERSIONS,
    places,
    groupOf,
    labelOf,
    read,
    sections,
    offered,
    capture,
    changesFor,
    differences,
    slug,
    fits,
    withVersion,
    current,
    preview,
    outcome,
    shown,
  };
})();
