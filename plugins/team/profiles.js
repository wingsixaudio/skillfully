// Profiles, with no page in them: what is read from the board, what is kept, and what putting it back asks for.
//
// A profile holds what is one person's on a board for one part: the settings of some inputs, the buses that
// person hears with the sends from every input into them, and any other sections of the board that are
// theirs, such as an effect. Each setting is kept under a name that says which of the profile's inputs,
// buses or sections it belongs to, by its place in the profile and not by its number on the board:
//
//   in/1/mute  in/1/own/eq/1g  in/1/bus/3/level   a setting of the profile's first input
//   in/1/ear/2/level                              the first input's send into the second bus they hear
//   ear/1/strip/fader  ear/1/own/eq/1g            a setting of the first bus they hear, the bus itself
//   sec/1/par/time                                a setting of the profile's first other section
//
// That is what lets a profile be read from input 12 and bus 5 and put on input 9 and bus 7.
//
// The send from any other input into a bus they hear is kept against who was on that input, when the lineup
// says who that was, so that a person's level in somebody's ears follows the person:
//
//   ear/1/of/<person>/<part>/1/level              that person's first input for that part, into the first bus
//   ear/1/part/<part>/1/level                     the same, as last kept for anyone on that part
//   ear/1/from/12/level                           input 12's, by its number, when nobody was on it
//
// This file does not know what any setting means. It groups them the way their names already do.
(() => {
  /** How many saved versions a profile keeps. */
  const MOST_VERSIONS = 5;
  /** How big a document this file writes can be. The hub takes 64 KB. */
  const DOCUMENT_ROOM = 60_000;
  /** How much of a version goes in one page, when the version is too big for its profile's document. */
  const PAGE_ROOM = 48_000;
  /** The groups with shared names, in the order they are shown. The board's own come after, by name. */
  const SHARED = ["strip", "bus", "ears", "preamp"];
  const TITLES = {
    strip: "Mute and fader",
    bus: "Sends",
    ears: "Sends into the ears",
    // Said as what it is. A board has a group of its own it calls "preamp", which is something else: trim and
    // low cut. The two sat one above the other under the same word.
    preamp: "Gain and phantom power",
    "bus-strip": "Mute and fader",
  };
  /** Where a setting can be, in the order they are shown: an input, a bus they hear, another section. */
  const WHERE = ["in", "ear", "sec"];
  /** The ways a send from another input is kept, in the order they are shown. */
  const BY = ["person", "part", "number"];
  const HEARD = { person: "From people", part: "For anyone on a part", number: "From the other inputs" };

  const plain = (value) => ["number", "string", "boolean"].includes(typeof value);
  const byNumber = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const size = (doc) => new TextEncoder().encode(JSON.stringify(doc)).length;

  /**
   * Where a version was read from: the inputs, the buses and the other sections, in the order its names
   * count them. A section is `{ sort, which }`, as the board names its sorts and says which one.
   */
  const places = (version) => ({
    inputs: [...(version?.inputs || [])],
    ears: [...(version?.ears || [])],
    sections: (version?.sections || []).map((s) => ({ sort: String(s.sort), which: String(s.which) })),
  });
  /** Which of some sections this one is, counted from 1, or 0. */
  const sectionAt = (list, sort, which) =>
    (list || []).findIndex((s) => String(s.sort) === sort && String(s.which) === which) + 1;

  /** A kept setting's name, taken apart: whose it is, which group it is in, and what is left of the name. */
  function parse(name) {
    const p = name.split("/");
    const at = Number(p[1]);
    if (p[0] === "sec") {
      return { where: "sec", at, kind: "sections", own: true, group: p[2], tail: p.slice(3).join("/") };
    }
    if (p[0] === "ear" && p[2] === "strip") {
      return { where: "ear", at, kind: "bus-strip", own: false, tail: p.slice(3).join("/") };
    }
    if (p[0] === "ear" && p[2] === "own") {
      return {
        where: "ear",
        at,
        kind: `bus-own/${p[3]}`,
        own: true,
        group: p[3],
        tail: p.slice(4).join("/"),
      };
    }
    if (p[0] === "ear") {
      const said = { where: "ear", at, kind: "ears", own: false };
      if (p[2] === "of") {
        return {
          ...said,
          by: "person",
          person: p[3],
          part: p[4],
          nth: Number(p[5]),
          tail: p.slice(6).join("/"),
        };
      }
      if (p[2] === "part") {
        return { ...said, by: "part", part: p[3], nth: Number(p[4]), tail: p.slice(5).join("/") };
      }
      return { ...said, by: "number", from: Number(p[3]), tail: p.slice(4).join("/") };
    }
    const rest = p.slice(2);
    const said = { where: "in", at, own: false, rest: rest.join("/") };
    if (rest[0] === "own") {
      return { ...said, kind: `own/${rest[1]}`, own: true, group: rest[1], tail: rest.slice(2).join("/") };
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
   * The order kept settings are shown in: the profile's inputs, then its buses, then its other sections.
   * On each, the shared groups in their fixed order, then the board's own by name. On a bus, what is the
   * bus's own comes before what is sent into it.
   */
  function inOrder(a, b) {
    const x = parse(a), y = parse(b);
    return WHERE.indexOf(x.where) - WHERE.indexOf(y.where) || x.at - y.at ||
      BY.indexOf(x.by) - BY.indexOf(y.by) ||
      (x.own === y.own ? 0 : x.own ? 1 : -1) ||
      (x.own ? byNumber(x.group, y.group) : SHARED.indexOf(x.kind) - SHARED.indexOf(y.kind)) ||
      byNumber(a, b);
  }

  /**
   * The group a setting is shown in, from its name alone. One of the board's own is in the group the board
   * put it in. `kind` is the group whichever input it is on, and `id` is the group on that one input or bus.
   */
  function groupOf(name) {
    const n = parse(name);
    const title = n.own ? n.group : n.by ? HEARD[n.by] : TITLES[n.kind];
    const id = n.where === "sec"
      ? `sec/${n.at}/${n.group}`
      : `${n.where}/${n.at}/${n.kind}${n.by ? `/${n.by}` : ""}`;
    return { id, kind: n.kind, title, own: n.own, where: n.where, at: n.at };
  }

  /**
   * What a setting is called inside its group: "3 level" for a send, the board's own name for its own.
   * A send into a bus they hear says which bus, when `at` says where the profile's buses are.
   */
  function labelOf(name, at = null) {
    const n = parse(name);
    if (n.by === "number") return `${n.from} ${n.tail}`;
    if (n.by === "person") return `${n.person}/${n.part}/${n.nth} ${n.tail}`;
    if (n.by === "part") return `${n.part}/${n.nth} ${n.tail}`;
    if (n.kind === "ears") return `bus ${at?.ears?.[n.ear - 1] ?? n.ear} ${n.tail}`;
    if (n.kind === "bus") return `${n.bus} ${n.tail}`;
    if (n.own) return n.tail;
    return n.tail.split("/").pop();
  }

  /**
   * Whose send a kept setting is, when it is a send from another input into a bus they hear: a person's
   * (`person`, `part`, and `nth`, which of their inputs for that part), anyone's on a part (`part`, `nth`),
   * or an input's by its number (`from`). Anything else has none.
   */
  function sourceOf(name) {
    const n = parse(name);
    if (!n.by) return null;
    const { by, tail } = n;
    return by === "number"
      ? { by, tail, from: n.from }
      : by === "part"
      ? { by, tail, part: n.part, nth: n.nth }
      : { by, tail, person: n.person, part: n.part, nth: n.nth };
  }

  /**
   * Everything that could be kept for some inputs and buses, from the values a board reports, under the
   * names a profile keeps them by. A value that is not a setting is left out: a list, and what says which
   * input or bus this is and not how it sounds, which is its name, the color and picture of its label, what
   * feeds it, and whether it is stereo or tied to another. A profile is put on other inputs, and none of those should go with it. `values` is
   * full name to value, as a Map or an object.
   *
   * `on` says who is on the other inputs, input number to `{ person, part, nth }`, as the lineup has it. A
   * send from an input somebody is on is kept against them, and once more for anyone on their part, which
   * is what a person new to that part starts from. With nobody on it, it is kept by the input's number.
   */
  const ABOUT = new Set(["name", "color", "icon", "source", "width", "linked"]);
  function read(values, kind, at, on = null) {
    const out = {};
    const entries = values instanceof Map ? values.entries() : Object.entries(values);
    for (const [key, value] of entries) {
      if (!key.startsWith(`${kind}/`) || !plain(value)) continue;
      const p = key.slice(kind.length + 1).split("/");
      const rest = p.slice(2).join("/");
      if (p[0] === "section") {
        // section/<sort>/<which>/<group>/<setting>
        const i = sectionAt(at.sections, p[1], p[2]);
        if (i && p.length > 4) out[`sec/${i}/${p.slice(3).join("/")}`] = value;
        continue;
      }
      if (p.length < 3 || ABOUT.has(rest)) continue;
      if (p[0] === "bus") {
        // The bus itself: its mute and fader, and its own settings.
        const k = at.ears.indexOf(Number(p[1])) + 1;
        if (k) out[p[2] === "own" ? `ear/${k}/${rest}` : `ear/${k}/strip/${rest}`] = value;
        continue;
      }
      if (p[0] !== "input") continue;
      const input = Number(p[1]);
      const i = at.inputs.indexOf(input) + 1;
      const send = /^bus\/(\d+)\/(.+)$/.exec(rest);
      const k = send ? at.ears.indexOf(Number(send[1])) + 1 : 0;
      if (i) out[k ? `in/${i}/ear/${k}/${send[2]}` : `in/${i}/${rest}`] = value;
      else if (k) {
        const who = on?.get(input);
        if (who?.part) {
          if (who.person) out[`ear/${k}/of/${who.person}/${who.part}/${who.nth}/${send[2]}`] = value;
          out[`ear/${k}/part/${who.part}/${who.nth}/${send[2]}`] = value;
        } else out[`ear/${k}/from/${input}/${send[2]}`] = value;
      }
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
        const from = { in: at.inputs, ear: at.ears, sec: at.sections || [] }[n.where][n.at - 1];
        found.set(id, { id, where: n.where, at: n.at, from, groups: new Map() });
      }
      const groups = found.get(id).groups;
      if (!groups.has(g.id)) groups.set(g.id, { ...g, settings: [] });
      groups.get(g.id).settings.push({
        name,
        label: labelOf(name, at),
        value,
        ...(n.by === "number" ? { from: n.from, tail: n.tail } : {}),
      });
    }
    return [...found.values()]
      .sort((a, b) => WHERE.indexOf(a.where) - WHERE.indexOf(b.where) || a.at - b.at)
      .map((place) => ({
        ...place,
        groups: [...place.groups.values()]
          .map((g) => ({ ...g, settings: g.settings.sort((a, b) => byNumber(a.name, b.name)) }))
          .sort((a, b) => inOrder(a.settings[0].name, b.settings[0].name)),
      }));
  }

  /**
   * The groups there are to choose from, whichever input or bus they are on, with how many settings each
   * has. What is the inputs' comes first, then the mix, then what is the buses' own, then other sections,
   * which are taken whole.
   */
  function offered(kept) {
    const kinds = new Map();
    for (const name of Object.keys(kept)) {
      const n = parse(name);
      if (!kinds.has(n.kind)) {
        const title = n.where === "sec"
          ? "Other sections"
          : n.where === "ear" && !n.by
          ? `Bus ${n.own ? n.group : "mute and fader"}`
          : n.own
          ? n.group
          : TITLES[n.kind];
        // Inputs' shared groups, then their own, are 0 and 1. A bus's are 2 and 3. Other sections are last.
        const rank = n.where === "sec" ? 4 : (n.where === "ear" && !n.by ? 2 : 0) + (n.own ? 1 : 0);
        kinds.set(n.kind, { kind: n.kind, title, own: n.own, count: 0, rank });
      }
      kinds.get(n.kind).count++;
    }
    return [...kinds.values()]
      .sort((a, b) =>
        a.rank - b.rank ||
        (a.own ? byNumber(a.title, b.title) : SHARED.indexOf(a.kind) - SHARED.indexOf(b.kind))
      )
      .map(({ rank: _, ...g }) => g);
  }

  /** The settings of the chosen groups, as a profile keeps them. */
  function capture(values, kind, at, kinds, on = null) {
    const want = new Set(kinds);
    return Object.fromEntries(
      Object.entries(read(values, kind, at, on)).filter(([name]) => want.has(parse(name).kind)),
    );
  }

  /**
   * What was just read, with what a mix still remembers from before: the sends kept for people and parts
   * who are not on this time, and for inputs that somebody is on this time. That is how a level set with
   * one person is still there when they are next on, whoever has been on since. `known` is the ids of the
   * people and parts there still are: what was kept for one that is gone is let go.
   */
  function withRemembered(now, was, at, known) {
    const out = { ...now };
    for (const [name, value] of Object.entries(was || {})) {
      if (name in out) continue;
      const n = parse(name);
      if (!n.by || n.at > at.ears.length) continue;
      if (n.by === "person" && !(known.has(n.person) && known.has(n.part))) continue;
      if (n.by === "part" && !known.has(n.part)) continue;
      if (n.by === "number" && at.inputs.includes(n.from)) continue;
      out[name] = value;
    }
    return out;
  }

  /**
   * What putting a version on the board asks for, when its inputs, buses and sections are the ones `to` names:
   * `values` is full name to value, without the settings left out, and `names` is each full name back to
   * the name it is kept under.
   *
   * `on` says who is on the other inputs now, as for `read`. A send kept against a person goes to the input
   * that person is on now. One kept for a part goes to every input somebody is on for that part. One kept
   * by number goes to that input only while nobody is on it: with somebody there, it was kept for something
   * else. `passed` lists the inputs where that left a send with nothing to go by.
   *
   * Two kept settings can land on one value. Then the one that is more this person's own stands: their
   * input's send into their ears, before that input's other settings, before what was kept for the person
   * on another input, before what was kept for that person's part, before what was kept by number. One that
   * is left out still stands in the way of the others: unchecking it means that value is not touched.
   */
  function changesFor(version, kind, to, on = null) {
    const skip = new Set(version.left_out || []);
    const whole = (n) => Number.isInteger(n) && n > 0;
    // Where each person is now, and everyone on each part. This profile's own inputs are its own.
    const person = new Map(), part = new Map(), taken = new Set();
    for (const [input, who] of on || []) {
      if (to.inputs.includes(input)) continue;
      taken.add(input);
      if (!who.part) continue;
      if (who.person) person.set(`${who.person}/${who.part}/${who.nth}`, input);
      const seat = `${who.part}/${who.nth}`;
      part.set(seat, [...(part.get(seat) || []), input]);
    }
    const stands = new Map(); // full name -> { name, value, weight }
    const passed = []; // [input, full name] of what was kept by number for an input somebody is on now
    const put = (key, weight, name, value) => {
      if ((stands.get(key)?.weight || 0) < weight) stands.set(key, { name, value, weight });
    };
    const stand = (input, rest, weight, name, value) => {
      if (whole(input)) put(`${kind}/input/${input}/${rest}`, weight, name, value);
    };
    for (const [name, value] of Object.entries(version.values || {})) {
      const n = parse(name);
      if (n.where === "sec") {
        // Another section goes to one of the same sort.
        const s = (to.sections || [])[n.at - 1];
        if (s) put(`${kind}/section/${s.sort}/${s.which}/${n.group}/${n.tail}`, 4, name, value);
      } else if (n.where === "ear" && !n.by) {
        // The bus itself.
        const bus = to.ears[n.at - 1];
        if (whole(bus)) put(`${kind}/bus/${bus}/${n.own ? `own/${n.group}/` : ""}${n.tail}`, 4, name, value);
      } else if (n.where === "ear") {
        const bus = to.ears[n.at - 1];
        if (!whole(bus)) continue;
        const rest = `bus/${bus}/${n.tail}`;
        if (n.by === "person") stand(person.get(`${n.person}/${n.part}/${n.nth}`), rest, 3, name, value);
        else if (n.by === "part") {
          for (const input of part.get(`${n.part}/${n.nth}`) || []) stand(input, rest, 2, name, value);
        } else if (taken.has(n.from)) passed.push([n.from, `${kind}/input/${n.from}/${rest}`]);
        else stand(n.from, rest, 1, name, value);
      } else if (n.kind === "ears") {
        const bus = to.ears[n.ear - 1];
        if (whole(bus)) stand(to.inputs[n.at - 1], `bus/${bus}/${n.tail}`, 5, name, value);
      } else stand(to.inputs[n.at - 1], n.rest, 4, name, value);
    }
    const values = {}, names = {};
    for (const [key, s] of stands) {
      if (skip.has(s.name)) continue;
      values[key] = s.value;
      names[key] = s.name;
    }
    const bare = new Set(passed.filter(([, key]) => !stands.has(key)).map(([input]) => input));
    return { values, names, passed: [...bare].sort((a, b) => a - b) };
  }

  // --- Changing what a profile holds by hand: a value typed in, or settings copied from somewhere else ---

  /**
   * What one input, bus or section of a profile holds, under names that leave out which one it is:
   * in/2/own/eq/1g is own/eq/1g. That is what can be put down on another of the same kind. `group` is the
   * one group to take, by its id, or nothing for all of them.
   */
  function lifted(kept, where, at, group = null) {
    const out = {};
    for (const [name, value] of Object.entries(kept)) {
      const n = parse(name);
      if (n.where !== where || n.at !== at || (group && groupOf(name).id !== group)) continue;
      out[name.split("/").slice(2).join("/")] = value;
    }
    return out;
  }

  /**
   * What was lifted, put down on an input, bus or section of a profile whose inputs, buses and sections are
   * `places`: the names it would be kept under there. A send into a bus that profile does not have has
   * nowhere to be kept, and is left behind.
   */
  function putDown(taken, where, at, places) {
    const out = {};
    for (const [rest, value] of Object.entries(taken)) {
      const name = `${where}/${at}/${rest}`;
      const n = parse(name);
      if (where === "in" && n.kind === "ears" && !(n.ear >= 1 && n.ear <= places.ears.length)) continue;
      out[name] = value;
    }
    return out;
  }

  /**
   * The changes that are changes: of some values wanted for a profile, the ones that differ from what it
   * holds. A value the same as what is held is no change, and one for a name it does not hold is new to it.
   */
  function changed(kept, wanted) {
    return Object.fromEntries(Object.entries(wanted).filter(([name, value]) => kept[name] !== value));
  }

  /**
   * A value as typed, as the kind of thing the setting holds: a number stays a number and a switch a
   * switch, and anything else is kept as the words typed. Undefined when it cannot be that kind of thing.
   */
  function typed(text, like) {
    if (typeof like === "boolean") return typeof text === "boolean" ? text : undefined;
    if (typeof like === "number") {
      const n = Number(String(text).trim());
      return String(text).trim() !== "" && Number.isFinite(n) ? n : undefined;
    }
    return String(text);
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

  /** Whether a document is small enough to be kept. */
  const fits = (doc) => size(doc) <= DOCUMENT_ROOM;

  /** A profile with one more version, newest first. The oldest go when there are too many. */
  function withVersion(profile, version) {
    return { ...profile, versions: [version, ...(profile.versions || [])].slice(0, MOST_VERSIONS) };
  }

  // --- Pages ---
  // A document can be 64 KB, and one channel of a large board is about 8. So a version that is too big to be
  // kept inside its profile's document has its values in documents of their own, its pages, and the profile
  // names them. The rest of this file, and the page, only ever see a profile with every value in it:
  // `unpacked` is how one is read, and `packed` is how one is kept.

  /** The names of the pages a profile, or the way back from a recall, keeps its values in. */
  function pageIds(doc) {
    if (!doc) return [];
    if (doc.kind === "undo") return [...(doc.pages || [])];
    return doc.kind === "profile" ? (doc.versions || []).flatMap((v) => v.pages || []) : [];
  }

  /**
   * A profile, or a way back, as it is worked with: every value in it. `page(name)` finds a page. What has
   * pages keeps their names, so that keeping it again does not write them again. If a page is not there,
   * what should have been in it is not, and `missing` says so.
   */
  function unpacked(doc, page) {
    const gather = (ids) => {
      const values = {};
      let missing = false;
      for (const id of ids) {
        const found = page(id);
        if (found && found.kind === "values" && found.values) Object.assign(values, found.values);
        else missing = true;
      }
      return [values, missing ? { missing: true } : {}];
    };
    if (doc && doc.kind === "undo" && doc.pages) {
      const [before, missing] = gather(doc.pages);
      return { ...doc, before, ...missing };
    }
    if (!doc || doc.kind !== "profile") return doc;
    return {
      ...doc,
      versions: (doc.versions || []).map((v) => {
        if (!v.pages) return v;
        const [values, missing] = gather(v.pages);
        return { ...v, values, ...missing };
      }),
    };
  }

  /**
   * A profile, or a way back, as it is kept. While it is too big for one document, its biggest version
   * that still has its values inside is moved out into pages. A version that already has pages is left in
   * them. `fresh()` gives a name for a new page.
   *
   * `kept` is the document to keep. `pages` is the new pages, `{ id, doc }` each, which are to be kept
   * before it, so that nothing ever names a page that is not there. `whole` is the same document with
   * every value in it and its pages named, for the page to go on working with.
   */
  function packed(id, doc, fresh) {
    const pages = [];
    const split = (values) => {
      const ids = [];
      let part = {}, used = 0;
      const turn = () => {
        if (!used) return;
        const name = fresh();
        pages.push({ id: name, doc: { kind: "values", profile: id, values: part } });
        ids.push(name);
        [part, used] = [{}, 0];
      };
      for (const [name, value] of Object.entries(values)) {
        const cost = size({ [name]: value });
        if (used + cost > PAGE_ROOM) turn();
        part[name] = value;
        used += cost;
      }
      turn();
      return ids;
    };
    if (doc && doc.kind === "undo") {
      const { missing: _, ...whole } = doc;
      const { before, ...rest } = whole;
      if (whole.pages) return { kept: rest, whole, pages };
      if (fits(whole)) return { kept: whole, whole, pages };
      const ids = split(before);
      return { kept: { ...rest, pages: ids }, whole: { ...whole, pages: ids }, pages };
    }
    if (!doc || doc.kind !== "profile") return { kept: doc, whole: doc, pages };
    const all = (doc.versions || []).map(({ missing: _, ...v }) => v);
    const bare = ({ values: _, ...v }) => v;
    const out = all.map((v) => (v.pages ? bare(v) : v));
    while (!fits({ ...doc, versions: out })) {
      let at = -1, most = -1;
      out.forEach((v, i) => {
        if (v.values && size(v.values) > most) [at, most] = [i, size(v.values)];
      });
      if (at < 0) break;
      const ids = split(out[at].values);
      all[at] = { ...all[at], pages: ids };
      out[at] = { ...bare(out[at]), pages: ids };
    }
    return { kept: { ...doc, versions: out }, whole: { ...doc, versions: all }, pages };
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
        sections: [],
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
    sectionAt,
    groupOf,
    labelOf,
    read,
    sections,
    offered,
    capture,
    withRemembered,
    lifted,
    putDown,
    changed,
    typed,
    sourceOf,
    changesFor,
    differences,
    slug,
    withVersion,
    pageIds,
    unpacked,
    packed,
    current,
    preview,
    outcome,
    shown,
  };
})();
