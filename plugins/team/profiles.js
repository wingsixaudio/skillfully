// Profiles, with no page in them: what is read from an input, what is kept, and what putting it back asks for.
//
// A profile holds the settings of one input, each under its name without the input in it: "mute",
// "bus/3/level", "own/eq/1g". That is what lets it be read from input 12 and put on input 9. This file does
// not know what any setting means. It groups them the way their names already do.
(() => {
  /** How many saved versions a profile keeps. A document can be 64 KB, and a whole channel is about 7. */
  const MOST_VERSIONS = 5;
  /** Room left for the rest of a document after its versions. */
  const DOCUMENT_ROOM = 60_000;

  const prefix = (kind, input) => `${kind}/input/${input}/`;

  /**
   * The group a setting is shown in, from its name alone. One of the board's own is in the group the board
   * put it in. One with a shared name is in the group its first part names, and the few with one part
   * share a group.
   */
  function groupOf(name) {
    const parts = name.split("/");
    if (parts[0] === "own") return { id: `own/${parts[1]}`, title: parts[1], own: true };
    if (parts[0] === "bus") return { id: "bus", title: "Sends", own: false };
    if (parts[0] === "preamp") return { id: "preamp", title: "Preamp", own: false };
    return { id: "strip", title: "Mute and fader", own: false };
  }

  /** What a setting is called inside its group: "3 level" for a send, the board's own name for its own. */
  function labelOf(name) {
    const parts = name.split("/");
    if (parts[0] === "own") return parts.slice(2).join("/");
    if (parts[0] === "bus") return `${parts[1]} ${parts.slice(2).join(" ")}`;
    return parts[parts.length - 1];
  }

  /**
   * Every setting of one input that could be kept, from the values a board reports, in groups. A value that
   * is not a setting is left out: a list, and the input's name, which a board does not let anyone set.
   * `values` is full name to value, as a Map or an object.
   */
  function settingsOf(values, kind, input) {
    const start = prefix(kind, input);
    const groups = new Map();
    const entries = values instanceof Map ? values.entries() : Object.entries(values);
    for (const [key, value] of entries) {
      if (!key.startsWith(start) || !["number", "string", "boolean"].includes(typeof value)) continue;
      const name = key.slice(start.length);
      if (name === "name") continue;
      const g = groupOf(name);
      if (!groups.has(g.id)) groups.set(g.id, { ...g, settings: [] });
      groups.get(g.id).settings.push({ name, label: labelOf(name), value });
    }
    const byNumber = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    for (const g of groups.values()) g.settings.sort((a, b) => byNumber(a.name, b.name));
    // The shared ones first, in a fixed order, then the board's own by name.
    const order = ["strip", "bus", "preamp"];
    return [...groups.values()].sort((a, b) =>
      a.own !== b.own
        ? (a.own ? 1 : -1)
        : a.own
        ? byNumber(a.title, b.title)
        : order.indexOf(a.id) - order.indexOf(b.id)
    );
  }

  /** The settings of the chosen groups, as a profile keeps them: name without the input, to value. */
  function capture(values, kind, input, groupIds) {
    const want = new Set(groupIds);
    const kept = {};
    for (const g of settingsOf(values, kind, input)) {
      if (want.has(g.id)) { for (const s of g.settings) kept[s.name] = s.value; }
    }
    return kept;
  }

  /** What putting a version on an input asks for: full name to value, without the settings left out. */
  function changesFor(version, kind, input) {
    const skip = new Set(version.left_out || []);
    const out = {};
    for (const [name, value] of Object.entries(version.values || {})) {
      if (!skip.has(name)) out[prefix(kind, input) + name] = value;
    }
    return out;
  }

  /** Where two sets of settings differ: in one and not the other, or holding something else. */
  function differences(was, now) {
    const out = [];
    for (const name of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (was[name] !== now[name]) {
        out.push({ name, label: labelOf(name), group: groupOf(name), was: was[name], now: now[name] });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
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

  const size = (doc) => new TextEncoder().encode(JSON.stringify(doc)).length;

  /** A profile with one more version, newest first. The oldest go when there are too many or it is too big. */
  function withVersion(profile, version) {
    const next = { ...profile, versions: [version, ...(profile.versions || [])].slice(0, MOST_VERSIONS) };
    while (next.versions.length > 1 && size(next) > DOCUMENT_ROOM) next.versions = next.versions.slice(0, -1);
    return next;
  }

  /**
   * What asking first came back with, sorted for a person: what would change, what is already so, what
   * cannot be set and why, and what needs care. `answer` is the hub's answer to a set-many with try.
   */
  function preview(answer, kind, input) {
    const start = prefix(kind, input);
    const out = { changes: [], same: 0, refused: [], careful: [], held: answer.held || null };
    for (const [key, v] of Object.entries(answer.values || {})) {
      const name = key.startsWith(start) ? key.slice(start.length) : key;
      const row = { key, name, label: labelOf(name), group: groupOf(name) };
      if (!v.ok) out.refused.push({ ...row, why: (v.error && v.error.message) || "Refused." });
      else if (v.changes === false) out.same++;
      else {
        out.changes.push({ ...row, now: v.now, would: v.would });
        if (v.caution) out.careful.push({ ...row, now: v.now, would: v.would, why: v.caution });
      }
    }
    return out;
  }

  /**
   * What happened when the values were set: how many took, how many the board changed on the way, which were
   * refused, and what each was before, which is what undoing it sets.
   */
  function outcome(answer, kind, input) {
    const start = prefix(kind, input);
    const out = { set: 0, adjusted: [], refused: [], before: {} };
    for (const [key, v] of Object.entries(answer.values || {})) {
      const name = key.startsWith(start) ? key.slice(start.length) : key;
      if (!v.ok) {
        out.refused.push({
          name,
          label: labelOf(name),
          group: groupOf(name),
          why: (v.error && v.error.message) || "Refused.",
        });
        continue;
      }
      if (v.superseded) continue;
      out.set++;
      if (v.adjusted) {
        out.adjusted.push({
          name,
          label: labelOf(name),
          group: groupOf(name),
          asked: v.requested,
          holds: v.value,
        });
      }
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
    groupOf,
    labelOf,
    settingsOf,
    capture,
    changesFor,
    differences,
    slug,
    withVersion,
    preview,
    outcome,
    shown,
  };
})();
