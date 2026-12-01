// The team, with no page in it: parts in a tree, people, whose profile is whose, and who is on.
//
// A profile is a save slot under a person and carries a part as a tag. Those two facts are all there is.
// The tree is drawn from them two ways: by part, with each person under every part they have a profile for,
// or by person, with each person's profiles together. Who is on is a list of queued profiles, at most one
// for a person and a part, each with the inputs and buses it is headed for.
(() => {
  const T = globalThis.SkillfullyTeam;
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const newId = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

  const empty = () => ({ kind: "team", parts: [], people: [], queue: [] });
  /** A queued profile as this file expects it. One written when a profile held a single input has `input`. */
  const entry = (q) => ({
    profile: q.profile,
    inputs: Array.isArray(q.inputs) ? q.inputs : Number.isInteger(q.input) ? [q.input] : [],
    ears: Array.isArray(q.ears) ? q.ears : [],
    sections: Array.isArray(q.sections) ? q.sections : [],
  });
  /** A team document as this file expects it, whatever was kept: every list there, nothing else assumed. */
  function whole(team) {
    const t = { ...empty(), ...(team || {}), kind: "team" };
    return { ...t, queue: (t.queue || []).map(entry) };
  }

  /** Every part, parents before children, each with how deep it is and the names down to it. */
  function parts(team) {
    const out = [];
    const walk = (list, depth, path) => {
      for (const p of list || []) {
        out.push({ id: p.id, name: p.name, depth, path: [...path, p.name] });
        walk(p.parts, depth + 1, [...path, p.name]);
      }
    };
    walk(whole(team).parts, 0, []);
    return out;
  }
  function findPart(list, id, parent = null) {
    for (const p of list || []) {
      if (p.id === id) return { part: p, siblings: list, parent };
      const deeper = findPart(p.parts, id, p);
      if (deeper) return deeper;
    }
    return null;
  }
  const partName = (team, id) => parts(team).find((p) => p.id === id)?.name || "";
  const personName = (team, id) => whole(team).people.find((p) => p.id === id)?.name || "";

  function withPart(team, name, under = null) {
    const next = copy(whole(team));
    const into = under ? findPart(next.parts, under)?.part : null;
    const part = { id: newId("part"), name: String(name).trim().slice(0, 80), parts: [] };
    (into ? (into.parts ||= []) : next.parts).push(part);
    return { team: next, id: part.id };
  }
  function withPerson(team, name) {
    const next = copy(whole(team));
    const person = { id: newId("person"), name: String(name).trim().slice(0, 80) };
    next.people.push(person);
    return { team: next, id: person.id };
  }
  function renamed(team, id, name) {
    const next = copy(whole(team));
    const it = findPart(next.parts, id)?.part || next.people.find((p) => p.id === id);
    if (it && String(name).trim()) it.name = String(name).trim().slice(0, 80);
    return next;
  }

  /** The profiles as a list: [{ id, doc }], from the Map the page keeps of its documents. */
  const profilesOf = (docs) =>
    [...docs].filter(([, d]) => d.doc && d.doc.kind === "profile").map(([id, d]) => ({ id, doc: d.doc }));

  /** Why a part or a person cannot be removed yet, or nothing when they can. */
  function inUse(team, id, profiles) {
    const part = findPart(whole(team).parts, id)?.part;
    if (part && (part.parts || []).length) return "It has parts inside it. Remove those first.";
    if (profiles.some((p) => p.doc.part === id || p.doc.person === id)) {
      return part
        ? "Profiles are tagged with it. Give them another part first."
        : "They have profiles. Remove those first.";
    }
    return "";
  }
  function without(team, id) {
    const next = copy(whole(team));
    const found = findPart(next.parts, id);
    if (found) found.siblings.splice(found.siblings.indexOf(found.part), 1);
    next.people = next.people.filter((p) => p.id !== id);
    for (const person of next.people) if (person.usual) delete person.usual[id];
    return next;
  }

  /** A person's profiles tagged with one part, by name. */
  const slots = (profiles, person, part) =>
    profiles.filter((p) => p.doc.person === person && p.doc.part === part).sort((a, b) =>
      byName(a.doc, b.doc)
    );

  /** The profile a person usually uses for a part: the one marked, or the first by name. */
  function usual(team, profiles, person, part) {
    const mine = slots(profiles, person, part);
    const marked = whole(team).people.find((p) => p.id === person)?.usual?.[part];
    return (mine.find((p) => p.id === marked) || mine[0])?.id || "";
  }
  function withUsual(team, person, part, profile) {
    const next = copy(whole(team));
    const p = next.people.find((x) => x.id === person);
    if (p) (p.usual ||= {})[part] = profile;
    return next;
  }

  const leaf = (team, p, queue) => ({
    type: "profile",
    id: p.id,
    name: p.doc.name,
    part: partName(team, p.doc.part),
    usual: usual(team, queue.all, p.doc.person, p.doc.part) === p.id,
    on: queue.ids.has(p.id),
  });

  /**
   * The tree by part: each part, the parts inside it, then every person with a profile tagged with it, and
   * under them those profiles. A part nobody has a profile for is still there: that is where one is made.
   */
  function byPart(team, profiles) {
    const t = whole(team);
    const queue = { ids: new Set(t.queue.map((q) => q.profile)), all: profiles };
    const node = (p) => ({
      type: "part",
      id: p.id,
      name: p.name,
      children: [
        ...(p.parts || []).map(node),
        ...t.people.filter((person) => slots(profiles, person.id, p.id).length).sort(byName).map((person) => {
          const mine = slots(profiles, person.id, p.id).map((s) => leaf(t, s, queue));
          return {
            type: "person",
            id: person.id,
            name: person.name,
            part: p.id,
            on: mine.some((m) => m.on),
            children: mine,
          };
        }),
      ],
    });
    return t.parts.map(node);
  }

  /** The tree by person: each person and all of their profiles, each saying its part. */
  function byPerson(team, profiles) {
    const t = whole(team);
    const queue = { ids: new Set(t.queue.map((q) => q.profile)), all: profiles };
    return [...t.people].sort(byName).map((person) => {
      const mine = profiles.filter((p) => p.doc.person === person.id).sort((a, b) => byName(a.doc, b.doc))
        .map((s) => leaf(t, s, queue));
      return {
        type: "person",
        id: person.id,
        name: person.name,
        part: "",
        on: mine.some((m) => m.on),
        children: mine,
      };
    });
  }

  /** Profiles that are nobody's yet, or tagged with no part: made before there was a tree, or left behind. */
  function unplaced(team, profiles) {
    const t = whole(team);
    const known = new Set([...t.people.map((p) => p.id), ...parts(t).map((p) => p.id)]);
    return profiles.filter((p) => !known.has(p.doc.person) || !known.has(p.doc.part)).sort((a, b) =>
      byName(a.doc, b.doc)
    );
  }

  /**
   * Queue a profile, or take it off. One person has at most one profile on for a part, so queuing another
   * of theirs for the same part takes the place of the first. It keeps where the first was headed when the
   * two hold as many inputs and buses as each other, and is otherwise headed for where it was read from.
   */
  function queued(team, profiles, id, on) {
    const next = copy(whole(team));
    const it = profiles.find((p) => p.id === id);
    if (!on || !it) {
      next.queue = next.queue.filter((q) => q.profile !== id);
      return next;
    }
    if (next.queue.some((q) => q.profile === id)) return next;
    const rival = next.queue.find((q) => {
      const other = profiles.find((p) => p.id === q.profile);
      return other && other.doc.person === it.doc.person && other.doc.part === it.doc.part;
    });
    const from = T.places(it.doc.versions[0]);
    const alike = rival && rival.inputs.length === from.inputs.length &&
      rival.ears.length === from.ears.length && rival.sections.length === from.sections.length &&
      from.sections.every((s, i) => s.sort === rival.sections[i].sort);
    next.queue = next.queue.filter((q) => q !== rival);
    const { profile: _, ...where } = rival || {};
    next.queue.push({ profile: id, ...(alike ? where : from) });
    return next;
  }

  /**
   * Mark a person on or off. Under a part, that is their usual profile for that part. With no part, it is
   * their usual profile for every part they have one for, and off is all of theirs.
   */
  function personOn(team, profiles, person, part, on) {
    let next = whole(team);
    const theirs = profiles.filter((p) => p.doc.person === person && (!part || p.doc.part === part));
    if (!on) {
      for (const p of theirs) next = queued(next, profiles, p.id, false);
      return next;
    }
    for (const tag of new Set(theirs.map((p) => p.doc.part))) {
      const already = next.queue.some((q) => theirs.some((p) => p.id === q.profile && p.doc.part === tag));
      if (!already) next = queued(next, profiles, usual(next, profiles, person, tag), true);
    }
    return next;
  }

  /**
   * Who is on each input, as the lineup has it: input number to the person and part of the profile headed
   * for it, and which of that profile's inputs it is. `but` is a profile to leave out: its inputs are its own.
   */
  function seats(team, profiles, but = "") {
    const on = new Map();
    for (const r of lineup(team, profiles).rows) {
      if (r.profile === but) continue;
      r.inputs.forEach((n, i) => {
        if (!on.has(n)) on.set(n, { person: r.doc.person || "", part: r.doc.part || "", nth: i + 1 });
      });
    }
    return on;
  }

  /** The ids of the people and the parts there are. */
  const known = (team) => new Set([...whole(team).people.map((p) => p.id), ...parts(team).map((p) => p.id)]);

  /** Say where a queued profile is headed: `at` is its inputs, its buses and its other sections. */
  function headedFor(team, id, at) {
    const next = copy(whole(team));
    const q = next.queue.find((x) => x.profile === id);
    if (q) {
      Object.assign(q, { inputs: [...at.inputs], ears: [...at.ears], sections: [...(at.sections || [])] });
    }
    return next;
  }

  /**
   * The queue as rows to show, in the order of the board, with profiles that are gone left out. `clashes`
   * is the inputs, the buses and the other sections that more than one thing is headed for.
   */
  function lineup(team, profiles) {
    const t = whole(team);
    const first = (r) => r.inputs[0] ?? 100_000 + (r.ears[0] ?? 0);
    const rows = t.queue.flatMap((q) => {
      const p = profiles.find((x) => x.id === q.profile);
      if (!p) return [];
      // Where it was read from stands in for anything the queue does not say.
      const from = T.places(p.doc.versions[0]);
      return [{
        profile: p.id,
        name: p.doc.name,
        person: personName(t, p.doc.person),
        part: partName(t, p.doc.part),
        inputs: from.inputs.map((n, i) => q.inputs[i] ?? n),
        ears: from.ears.map((n, k) => q.ears[k] ?? n),
        // A section goes only to one of its own sort.
        sections: from.sections.map((s, i) => (q.sections[i]?.sort === s.sort ? q.sections[i] : s)),
        doc: p.doc,
      }];
    }).sort((a, b) => first(a) - first(b) || a.name.localeCompare(b.name));
    const twice = (lists) => {
      const count = new Map();
      for (const n of lists.flat()) count.set(n, (count.get(n) || 0) + 1);
      return [...count].filter(([, n]) => n > 1).map(([n]) => n);
    };
    const numbers = (lists) => twice(lists).sort((a, b) => a - b);
    return {
      rows,
      clashes: {
        inputs: numbers(rows.map((r) => r.inputs)),
        ears: numbers(rows.map((r) => r.ears)),
        sections: twice(rows.map((r) => r.sections.map((s) => `${s.sort} ${s.which}`))).sort(),
      },
    };
  }

  Object.assign(T, {
    emptyTeam: empty,
    parts,
    partName,
    personName,
    withPart,
    withPerson,
    renamed,
    profilesOf,
    inUse,
    without,
    slots,
    usual,
    withUsual,
    byPart,
    byPerson,
    unplaced,
    queued,
    personOn,
    headedFor,
    lineup,
    seats,
    known,
  });
})();
