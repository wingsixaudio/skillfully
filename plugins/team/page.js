// The Team screen's page: the team on the left, whatever is selected in the middle, and who is on, on the
// right. What a profile is and how the tree is made are in profiles.js and tree.js, which have no page in them.
(() => {
  const T = globalThis.SkillfullyTeam;
  const KIND = "console";
  const TEAM = "team";
  const $ = (id) => document.getElementById(id);
  const toHub = (m) => parent.postMessage(m, "*");
  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids.filter((k) => k !== null && k !== undefined));
    return e;
  };
  const when = (text) => {
    const at = Date.parse(text);
    return Number.isNaN(at) ? "" : new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(at);
  };
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // With room, every group of a profile's settings is open to begin with.
  const desk = matchMedia("(min-width: 1100px)");
  const opened = new Map();
  let me = null, abilities = [], plugins = [], device = "";
  // What is selected: nothing, a part, a person, a profile, or a profile being made.
  let sel = { type: "none", id: "" };
  let arrange = "part";
  // Each watch is answered with one full state. `owed` is how many of those have not arrived yet.
  let watching = 0, owed = 0, awaiting = null;
  const docs = new Map(); // document id -> { doc, write }
  const state = new Map(); // value name -> value, for the board in use
  const waiting = new Map(); // ref -> what to do with the answer
  let ref = 0;

  const can = (ability) => abilities.includes(ability);
  const ask = (m) =>
    new Promise((answered) => {
      waiting.set(++ref, answered);
      toHub({ ...m, ref });
    });
  const boards = () => plugins.filter((p) => p.capabilities && p.capabilities[KIND]);
  const board = () => boards().find((p) => p.id === device);
  const inputs = () => (board() ? board().capabilities[KIND].inputs : 0);
  const nameOf = (n) => state.get(`${KIND}/input/${n}/name`);
  const inputName = (n) => (nameOf(n) ? `${n}  ${nameOf(n)}` : String(n));
  /** An input as a sentence says it: "input 7 (Lead Vox)". */
  const inputSaid = (n) => (nameOf(n) ? `input ${n} (${nameOf(n)})` : `input ${n}`);
  const team = () => docs.get(TEAM)?.doc || T.emptyTeam();
  /** The profiles read from the board in use. */
  const profiles = () => T.profilesOf(docs).filter((p) => p.doc.device === device);

  /**
   * Keep a document. The page has the change at once and the hub is told behind it, so that adding
   * something and typing its name straight away names the new thing and not the one selected before.
   * One save of a document is on its way at a time: a change made meanwhile waits and goes next, and only
   * the newest of those is sent. If the hub refuses, what it holds is asked for again.
   */
  const sending = new Map(); // document id -> { latest, done }
  function saveDoc(id, doc) {
    docs.set(id, { doc, write: true });
    const busy = sending.get(id);
    if (busy) {
      busy.latest = doc;
      return busy.done;
    }
    const entry = { latest: undefined, done: null };
    entry.done = (async () => {
      let now = doc, last;
      for (;;) {
        last = await ask({ type: "doc-put", id, doc: now });
        if (!last.ok || entry.latest === undefined) break;
        now = entry.latest;
        entry.latest = undefined;
      }
      sending.delete(id);
      if (!last.ok) toHub({ type: "docs", ref: ++ref });
      return last;
    })();
    sending.set(id, entry);
    return entry.done;
  }
  /** Keep the team, and draw what depends on it again. */
  function saveTeam(next) {
    const kept = saveDoc(TEAM, next);
    draw();
    return kept;
  }

  /** Say which values this screen is showing: every input's name, and everything about one input. */
  function watch(input) {
    watching = input;
    if (!device) return;
    const one = input
      ? ["*", "bus/*/*", "preamp/*", "own/*/*"].map((rest) => `${KIND}/input/${input}/${rest}`)
      : [];
    owed++;
    toHub({ type: "watch", keys: { [device]: [`${KIND}/input/*/name`, ...one] } });
  }
  /** Wait until the board's values for an input have arrived, then carry on. */
  function withInput(input, then) {
    if (watching === input && owed === 0) return then();
    awaiting = then;
    watch(input);
  }

  function fill(select, chosen) {
    select.replaceChildren(
      ...Array.from(
        { length: inputs() },
        (_, i) =>
          el("option", { value: String(i + 1), textContent: inputName(i + 1), selected: i + 1 === chosen }),
      ),
    );
  }
  /** Inputs are listed by number and name. The names arrive after the page does. */
  function relabel() {
    for (const s of document.querySelectorAll("select.inputs")) {
      for (const o of s.options) o.textContent = inputName(Number(o.value));
    }
  }
  function fillPeople(select, chosen) {
    select.replaceChildren(
      el("option", { value: "", textContent: "Nobody yet", selected: !chosen }),
      ...[...team().people].sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => el("option", { value: p.id, textContent: p.name, selected: p.id === chosen })),
    );
  }
  function fillParts(select, chosen) {
    select.replaceChildren(
      el("option", { value: "", textContent: "No part yet", selected: !chosen }),
      ...T.parts(team()).map((p) =>
        el("option", { value: p.id, textContent: "  ".repeat(p.depth) + p.name, selected: p.id === chosen })
      ),
    );
  }

  function select(type, id = "") {
    sel = { type, id };
    opened.clear();
    draw();
    if (!desk.matches && type !== "none") $("middle").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // --- Everything, drawn from what is kept ---
  function draw() {
    const has = boards().length > 0;
    $("noBoard").hidden = has;
    for (const id of ["treeCard", "middle", "lineupCard"]) $(id).hidden = !has;
    if (!has) return;
    drawTree();
    drawLineup();
    if (sel.type === "profile" && !docs.get(sel.id)) sel = { type: "none", id: "" };
    for (
      const [view, type] of [["empty", "none"], ["partView", "part"], ["personView", "person"], [
        "make",
        "make",
      ], ["one", "profile"]]
    ) {
      $(view).hidden = sel.type !== type;
    }
    if (sel.type === "part") drawPart();
    if (sel.type === "person") drawPerson();
    if (sel.type === "profile") drawProfile();
  }

  // --- The tree ---
  function drawTree() {
    const all = boards();
    $("boardField").hidden = all.length < 2;
    $("board").replaceChildren(
      ...all.map((p) => el("option", { value: p.id, textContent: p.name, selected: p.id === device })),
    );
    $("addRow").hidden = !can("keep");
    $("byPart").ariaPressed = String(arrange === "part");
    $("byPerson").ariaPressed = String(arrange === "person");
    const t = team(), mine = profiles();
    const editable = can("keep");
    const rows = [];
    const walk = (node, depth) => {
      const current = (node.type === sel.type && node.id === sel.id) ? "true" : "false";
      const box = node.type === "part" ? el("span", { className: "spacer" }) : el("input", {
        type: "checkbox",
        checked: node.on,
        disabled: !editable,
        title: node.type === "person" ? `${node.name} is on` : `${node.name} is on`,
        onchange: (e) =>
          saveTeam(
            node.type === "person"
              ? T.personOn(t, mine, node.id, node.part || null, e.target.checked)
              : T.queued(t, mine, node.id, e.target.checked),
          ),
      });
      const row = el(
        "div",
        { className: `node ${node.type}`, ariaCurrent: current },
        box,
        el("button", { textContent: node.name, onclick: () => select(node.type, node.id) }),
        node.type === "profile"
          ? el("span", {
            className: "tag",
            textContent: [arrange === "person" ? node.part : "", node.usual ? "usual" : ""].filter(Boolean)
              .join(" · "),
          })
          : null,
      );
      row.style.paddingLeft = `${depth * 16}px`;
      row.dataset.type = node.type;
      rows.push(row);
      for (const child of node.children || []) walk(child, depth + 1);
    };
    for (const node of arrange === "part" ? T.byPart(t, mine) : T.byPerson(t, mine)) walk(node, 0);
    $("tree").replaceChildren(...rows);
    $("treeNone").hidden = rows.length > 0;
    const loose = T.unplaced(t, mine);
    $("unplacedBox").hidden = !loose.length;
    $("unplaced").replaceChildren(...loose.map((p) =>
      el(
        "div",
        { className: "node profile", ariaCurrent: String(sel.type === "profile" && sel.id === p.id) },
        el("span", { className: "spacer" }),
        el("button", { textContent: p.doc.name, onclick: () => select("profile", p.id) }),
      )
    ));
  }
  $("byPart").onclick = () => ((arrange = "part"), drawTree());
  $("byPerson").onclick = () => ((arrange = "person"), drawTree());
  $("board").onchange = () => {
    device = $("board").value;
    state.clear();
    watch(0);
    select("none");
  };
  $("addPart").onclick = () => {
    const made = T.withPart(team(), "New part");
    saveTeam(made.team);
    select("part", made.id);
    $("partName").select();
  };
  $("addPerson").onclick = () => {
    const made = T.withPerson(team(), "New person");
    saveTeam(made.team);
    select("person", made.id);
    $("personName").select();
  };

  // --- A part ---
  function drawPart() {
    const part = T.parts(team()).find((p) => p.id === sel.id);
    if (!part) return select("none");
    const editable = can("keep");
    if (document.activeElement !== $("partName")) $("partName").value = part.name;
    $("partName").disabled = !editable;
    $("partPath").textContent = part.path.length > 1 ? part.path.join(" / ") : "";
    for (const id of ["partAdd", "partProfile", "partRemove"]) $(id).hidden = !editable;
    $("partSaid").textContent = "";
  }
  $("partName").onchange = () => saveTeam(T.renamed(team(), sel.id, $("partName").value));
  $("partAdd").onclick = () => {
    const made = T.withPart(team(), "New part", sel.id);
    saveTeam(made.team);
    select("part", made.id);
    $("partName").select();
  };
  $("partProfile").onclick = () => startProfile("", sel.id);
  $("partRemove").onclick = () => {
    const why = T.inUse(team(), sel.id, T.profilesOf(docs));
    if (why) return void ($("partSaid").textContent = `Not removed: ${why}`);
    const id = sel.id;
    sel = { type: "none", id: "" };
    saveTeam(T.without(team(), id));
  };

  // --- A person ---
  function drawPerson() {
    const person = team().people.find((p) => p.id === sel.id);
    if (!person) return select("none");
    const editable = can("keep");
    if (document.activeElement !== $("personName")) $("personName").value = person.name;
    $("personName").disabled = !editable;
    const mine = profiles().filter((p) => p.doc.person === person.id).sort((a, b) =>
      a.doc.name.localeCompare(b.doc.name)
    );
    $("personProfiles").replaceChildren(
      ...(mine.length
        ? []
        : [el("div", { className: "dim", textContent: "None yet. A profile is read from the board." })]),
      ...mine.map((p) =>
        el(
          "button",
          { onclick: () => select("profile", p.id) },
          el("b", { textContent: p.doc.name }),
          el("span", {
            className: "dim",
            textContent: [
              T.partName(team(), p.doc.part),
              T.usual(team(), profiles(), person.id, p.doc.part) === p.id ? "usual" : "",
              `read ${when(p.doc.versions[0].at)}`,
            ].filter(Boolean).join(" · "),
          }),
        )
      ),
    );
    for (const id of ["personProfile", "personRemove"]) $(id).hidden = !editable;
    $("personSaid").textContent = "";
  }
  $("personName").onchange = () => saveTeam(T.renamed(team(), sel.id, $("personName").value));
  $("personProfile").onclick = () => startProfile(sel.id, "");
  $("personRemove").onclick = () => {
    const why = T.inUse(team(), sel.id, T.profilesOf(docs));
    if (why) return void ($("personSaid").textContent = `Not removed: ${why}`);
    const id = sel.id;
    sel = { type: "none", id: "" };
    saveTeam(T.without(team(), id));
  };

  // --- A new profile ---
  function startProfile(person, part) {
    sel = { type: "make", id: "" };
    draw();
    fillPeople($("makePerson"), person);
    fillParts($("makePart"), part);
    $("makeName").value = "";
    $("makeSaid").textContent = "";
    fill($("makeInput"), 1);
    drawMakeGroups();
    $("makeName").focus();
  }
  $("makeBack").onclick = () => select("none");
  $("makeInput").onchange = drawMakeGroups;
  function drawMakeGroups() {
    const input = Number($("makeInput").value);
    $("makeRead").disabled = true;
    $("makeRead").textContent = `Read input ${input}`;
    $("makeGroups").replaceChildren(
      el("div", { className: "dim", textContent: "Reading what this input has…" }),
    );
    withInput(input, () => {
      if (sel.type !== "make" || Number($("makeInput").value) !== input) return;
      const groups = T.settingsOf(state, KIND, input);
      $("makeGroups").replaceChildren(
        ...groups.map((g) =>
          el(
            "label",
            { className: "check" },
            // How a channel sounds is kept unless unchecked. How loud it is, and its preamp, only when asked for.
            el("input", { type: "checkbox", value: g.id, checked: g.own }),
            el("span", { textContent: `${g.title} (${g.settings.length})` }),
          )
        ),
      );
      if (!groups.length) {
        $("makeGroups").replaceChildren(
          el("div", { className: "dim", textContent: "The board reports no settings for this input yet." }),
        );
      }
      $("makeRead").disabled = !groups.length;
    });
  }
  $("makeRead").onclick = async () => {
    const input = Number($("makeInput").value);
    const name = $("makeName").value.trim();
    const groups = [...$("makeGroups").querySelectorAll("input:checked")].map((b) => b.value);
    const say = (text) => ($("makeSaid").textContent = text);
    if (!name) return say("Name required.");
    if (!groups.length) return say("Check at least one group.");
    const doc = {
      kind: "profile",
      name,
      ...($("makePart").value ? { part: $("makePart").value } : {}),
      ...($("makePerson").value ? { person: $("makePerson").value } : {}),
      device,
      versions: [{
        at: new Date().toISOString(),
        ...(me ? { by: me.id } : {}),
        from: input,
        values: T.capture(state, KIND, input, groups),
      }],
    };
    const id = T.slug(name, [...docs.keys()]);
    const done = await saveDoc(id, doc);
    if (!done.ok) return say(`Save failed: ${done.message || "the hub refused it."}`);
    select("profile", id);
  };

  // --- One profile ---
  function drawProfile() {
    const held = docs.get(sel.id);
    const doc = held.doc, v = doc.versions[0], id = sel.id;
    const editable = can("keep") && held.write !== false;
    const out = new Set(v.left_out || []);
    const total = Object.keys(v.values).length;
    $("oneName").textContent = doc.name;
    $("oneWho").textContent = [T.personName(team(), doc.person), T.partName(team(), doc.part)].filter(Boolean)
      .join(" · ");
    $("oneWho").hidden = editable;
    $("oneWhose").hidden = !editable;
    fillPeople($("onePerson"), doc.person);
    fillParts($("onePart"), doc.part);
    const placed = !!T.personName(team(), doc.person) && !!T.partName(team(), doc.part);
    $("usualBox").hidden = !editable || !placed;
    $("usual").checked = placed && T.usual(team(), profiles(), doc.person, doc.part) === id;
    $("oneRead").textContent =
      `Read ${when(v.at)} from input ${v.from}. ${count(total, "setting", "settings")}` +
      (out.size ? `, ${out.size} not put back.` : ".");
    $("againCard").hidden = !editable;
    $("removeRow").hidden = !editable;
    $("settingsHelp").hidden = !editable;
    for (const s of [$("toInput"), $("againInput")]) {
      if (s.dataset.for !== id) (fill(s, v.from), (s.dataset.for = id));
    }
    if ($("previewOut").dataset.for !== id) $("previewOut").hidden = true;
    if ($("againOut").dataset.for !== id) $("againOut").hidden = true;
    if ($("remove").dataset.for !== id) {
      ($("remove").textContent = "Remove profile"), ($("remove").dataset.for = id);
    }

    // The same groups the settings came in, from their names alone.
    const full = Object.fromEntries(
      Object.entries(v.values).map(([n, value]) => [`${KIND}/input/1/${n}`, value]),
    );
    $("groups").replaceChildren(
      ...T.settingsOf(full, KIND, 1).map((g) => {
        const left = g.settings.filter((s) => out.has(s.name)).length;
        const all = el("input", {
          type: "checkbox",
          checked: left < g.settings.length,
          indeterminate: left > 0 && left < g.settings.length,
          disabled: !editable,
          title: "Put this group back",
          onclick: (e) => e.stopPropagation(),
          onchange: () => leave(g.settings.map((s) => s.name), !all.checked),
        });
        all.setAttribute("aria-label", `Put ${g.title} back`);
        const rows = g.settings.flatMap((s) => {
          const box = el("input", {
            type: "checkbox",
            id: `set-${s.name}`,
            checked: !out.has(s.name),
            disabled: !editable,
            onchange: () => leave([s.name], !box.checked),
          });
          return [
            box,
            el("label", { htmlFor: box.id, textContent: s.label }),
            el("span", { className: "value", textContent: T.shown(s.value) }),
          ];
        });
        const d = el(
          "details",
          {
            open: opened.has(g.id) ? opened.get(g.id) : desk.matches,
            ontoggle: () => opened.set(g.id, d.open),
          },
          el(
            "summary",
            {},
            all,
            el("span", { className: "grow", textContent: g.title }),
            el("span", {
              className: "dim",
              textContent: left
                ? `${g.settings.length - left} of ${g.settings.length}`
                : String(g.settings.length),
            }),
          ),
          el("div", { className: "settings" }, ...rows),
        );
        d.dataset.group = g.id;
        return d;
      }),
    );

    const older = doc.versions.slice(1);
    $("olderCard").hidden = !older.length;
    $("older").replaceChildren(...older.map((old, i) =>
      el(
        "div",
        { className: "row" },
        el("span", {
          className: "grow",
          textContent: `${when(old.at)}, input ${old.from}${old.label ? `, ${old.label}` : ""}`,
        }),
        editable
          ? el("button", {
            textContent: "Use this one",
            onclick: () =>
              saveProfile({ ...doc, versions: [old, ...doc.versions.filter((_, at) => at !== i + 1)] }),
          })
          : null,
      )
    ));
  }
  async function saveProfile(doc) {
    const kept = saveDoc(sel.id, doc);
    draw();
    const done = await kept;
    if (!done.ok) $("oneSaid").textContent = `Save failed: ${done.message || "the hub refused it."}`;
    return done.ok;
  }
  const retag = () => {
    const doc = { ...docs.get(sel.id).doc, person: $("onePerson").value, part: $("onePart").value };
    if (!doc.person) delete doc.person;
    if (!doc.part) delete doc.part;
    saveProfile(doc);
  };
  $("onePerson").onchange = retag;
  $("onePart").onchange = retag;
  $("usual").onchange = () => {
    const doc = docs.get(sel.id).doc;
    // Unchecking hands it back to whichever comes first by name.
    saveTeam(T.withUsual(team(), doc.person, doc.part, $("usual").checked ? sel.id : ""));
  };

  /** Leave settings out of what is put back, or put them in again. They stay in the profile either way. */
  function leave(names, out) {
    const doc = docs.get(sel.id).doc, v = doc.versions[0];
    const left = new Set(v.left_out || []);
    for (const n of names) out ? left.add(n) : left.delete(n);
    const next = { ...v, left_out: [...left].sort() };
    if (!next.left_out.length) delete next.left_out;
    $("previewOut").hidden = true;
    saveProfile({ ...doc, versions: [next, ...doc.versions.slice(1)] });
  }

  const grouped = (rows, cell) => {
    const out = [];
    let last = "";
    for (const r of rows) {
      if (r.group.id !== last) out.push(el("div", { className: "group", textContent: r.group.title }));
      last = r.group.id;
      out.push(
        el("span", { textContent: r.label }),
        el("span", { className: "value", textContent: cell(r) }),
      );
    }
    return el("div", { className: "changes" }, ...out);
  };

  // --- Asking the hub: what would change, setting it, and putting it back ---
  /** What putting a profile on an input would change. Nothing is sent. */
  async function tryOn(doc, input) {
    const wanted = T.changesFor(doc.versions[0], KIND, input);
    if (!Object.keys(wanted).length) return { nothing: true };
    const answer = await ask({ type: "set-many", plugin: device, values: wanted, try: true });
    return answer.ok
      ? { p: T.preview(answer, KIND, input) }
      : { failed: answer.error?.message || "the hub refused it." };
  }
  /** Send values in acts of at most a thousand, and gather what came back. */
  async function send(values) {
    const keys = Object.keys(values), all = { ok: true, values: {} };
    for (let at = 0; at < keys.length; at += 1000) {
      const part = Object.fromEntries(keys.slice(at, at + 1000).map((k) => [k, values[k]]));
      const answer = await ask({ type: "set-many", plugin: device, values: part });
      if (!answer.ok) return answer;
      Object.assign(all.values, answer.values);
    }
    return all;
  }
  /** Set what a preview showed, and keep what each value was before with the profile: the way back. */
  async function applyTo(id, input, changes) {
    const answer = await send(Object.fromEntries(changes.map((c) => [c.key, c.would])));
    if (!answer.ok) return { failed: answer.error?.message || "the hub refused it." };
    const done = T.outcome(answer, KIND, input);
    if (Object.keys(done.before).length) {
      const start = `${KIND}/input/${input}/`;
      done.undo = {
        input,
        at: new Date().toISOString(),
        before: Object.fromEntries(Object.entries(done.before).map(([k, v]) => [k.slice(start.length), v])),
      };
      await saveDoc(id, { ...docs.get(id).doc, undo: done.undo });
    }
    return { done };
  }
  async function undoOf(id) {
    const undo = docs.get(id)?.doc.undo;
    if (!undo) return { done: { set: 0, refused: [] }, input: 0 };
    const start = `${KIND}/input/${undo.input}/`;
    const answer = await send(
      Object.fromEntries(Object.entries(undo.before).map(([n, v]) => [start + n, v])),
    );
    if (!answer.ok) return { failed: answer.error?.message || "the hub refused it." };
    const doc = { ...docs.get(id).doc };
    delete doc.undo;
    await saveDoc(id, doc);
    return { done: T.outcome(answer, KIND, undo.input), input: undo.input };
  }
  const heldNote = (held, id) =>
    el("div", {
      className: "note",
      id,
      textContent: held.code === "listen_mode"
        ? "Read-only: nothing is sent to this board until control is enabled for it. This is what would change."
        : `Nothing can be sent now: ${held.message}`,
    });
  const stopNote = (text) => el("div", { className: "note stop", textContent: text });

  // --- Putting one profile on the board ---
  $("toInput").onchange = () => ($("previewOut").hidden = true);
  $("preview").onclick = async () => {
    const input = Number($("toInput").value), out = $("previewOut"), id = sel.id;
    const doc = docs.get(id).doc;
    out.dataset.for = id;
    $("preview").disabled = true;
    const tried = await tryOn(doc, input);
    $("preview").disabled = false;
    out.hidden = false;
    if (tried.nothing) {
      return out.replaceChildren(
        el("div", {
          className: "note",
          textContent: "Every setting is unchecked, so there is nothing to put back.",
        }),
      );
    }
    if (tried.failed) return out.replaceChildren(stopNote(`Preview failed: ${tried.failed}`));
    const p = tried.p, parts = [];
    parts.push(el("div", {
      id: "previewSummary",
      textContent: p.changes.length
        ? `${count(p.changes.length, "setting", "settings")} would change on ${
          inputSaid(input)
        }. ${p.same} already match.`
        : `Nothing would change: ${inputSaid(input)} already matches this profile.`,
    }));
    if (p.held) parts.push(heldNote(p.held, "previewHeld"));
    if (p.careful.length) {
      parts.push(el(
        "div",
        { className: "note warn", id: "previewCareful" },
        el("b", { textContent: "Needs care" }),
        ...p.careful.map((c) =>
          el("div", {
            textContent: `${c.group.title} ${c.label}: ${T.shown(c.now)} → ${T.shown(c.would)}. ${c.why}`,
          })
        ),
      ));
    }
    if (p.refused.length) {
      parts.push(el(
        "details",
        { id: "previewRefused" },
        el("summary", { textContent: `${count(p.refused.length, "setting", "settings")} cannot be set` }),
        grouped(p.refused, (r) => r.why),
      ));
    }
    if (p.changes.length) {
      parts.push(el(
        "details",
        { open: p.changes.length <= 40, id: "previewChanges" },
        el("summary", { textContent: "What would change" }),
        grouped(p.changes, (r) => `${T.shown(r.now)} → ${T.shown(r.would)}`),
      ));
      if (can("recall")) {
        parts.push(el(
          "div",
          { className: "row" },
          el("button", {
            className: "main",
            id: "apply",
            disabled: !!p.held,
            textContent: `Apply ${count(p.changes.length, "change", "changes")}`,
            onclick: () => applyOne(id, input, p.changes),
          }),
        ));
      }
    }
    if (doc.undo && can("recall")) parts.push(undoRow(id, doc.undo));
    out.replaceChildren(...parts);
  };
  const undoRow = (id, undo) =>
    el(
      "div",
      { className: "row" },
      el("button", { id: "undo", textContent: "Undo", onclick: () => undoOne(id) }),
      el("span", {
        className: "dim grow",
        textContent: `Puts back ${
          count(Object.keys(undo.before).length, "setting", "settings")
        } on input ${undo.input}, as they were ${when(undo.at)}.`,
      }),
    );
  async function applyOne(id, input, changes) {
    const out = $("previewOut");
    $("apply").disabled = true;
    $("apply").textContent = "Applying…";
    const r = await applyTo(id, input, changes);
    if (r.failed) return out.replaceChildren(stopNote(`Apply failed: ${r.failed}`));
    const done = r.done;
    const parts = [el("div", {
      id: "applied",
      textContent: `Set ${count(done.set, "setting", "settings")} on ${inputSaid(input)}.` +
        (done.adjusted.length ? ` The board adjusted ${done.adjusted.length}.` : "") +
        (done.refused.length ? ` ${done.refused.length} refused.` : ""),
    })];
    if (done.adjusted.length) {
      parts.push(el(
        "details",
        { id: "appliedAdjusted" },
        el("summary", { textContent: "What the board adjusted" }),
        grouped(done.adjusted, (x) => `asked ${T.shown(x.asked)}, holds ${T.shown(x.holds)}`),
      ));
    }
    if (done.refused.length) {
      parts.push(
        el(
          "details",
          { open: true, id: "appliedRefused" },
          el("summary", { textContent: "What was refused" }),
          grouped(done.refused, (x) => x.why),
        ),
      );
    }
    if (done.undo) parts.push(undoRow(id, done.undo));
    out.replaceChildren(...parts);
  }
  async function undoOne(id) {
    const out = $("previewOut");
    $("undo").disabled = true;
    const r = await undoOf(id);
    if (r.failed) return out.replaceChildren(stopNote(`Undo failed: ${r.failed}`));
    out.replaceChildren(el("div", {
      id: "undone",
      textContent: `Put back ${count(r.done.set, "setting", "settings")} on ${inputSaid(r.input)}.` +
        (r.done.refused.length ? ` ${r.done.refused.length} refused.` : ""),
    }));
  }

  // --- Reading again ---
  $("againInput").onchange = () => ($("againOut").hidden = true);
  $("again").onclick = () => {
    const input = Number($("againInput").value), out = $("againOut"), id = sel.id;
    out.dataset.for = id;
    out.replaceChildren(el("div", { className: "dim", textContent: "Reading…" }));
    out.hidden = false;
    withInput(input, () => {
      const doc = docs.get(id)?.doc;
      if (sel.type !== "profile" || sel.id !== id || !doc) return;
      const v = doc.versions[0];
      // The same groups as before, with whatever the board has in them now.
      const groups = [...new Set(Object.keys(v.values).map((n) => T.groupOf(n).id))];
      const now = T.capture(state, KIND, input, groups);
      const diff = T.differences(v.values, now);
      if (!diff.length) {
        return out.replaceChildren(
          el("div", { textContent: `Nothing differs: ${inputSaid(input)} holds what this profile holds.` }),
        );
      }
      const label = el("input", { maxLength: 80, placeholder: "Christmas set", id: "againLabel" });
      out.replaceChildren(
        el("div", {
          id: "againSummary",
          textContent: `${count(diff.length, "setting differs", "settings differ")} on ${inputSaid(input)}.`,
        }),
        el(
          "details",
          { open: diff.length <= 40 },
          el("summary", { textContent: "Saved → on the board now" }),
          grouped(diff, (r) => `${T.shown(r.was)} → ${T.shown(r.now)}`),
        ),
        el("label", { className: "field" }, "Label, to tell this version from the others", label),
        el(
          "div",
          { className: "row" },
          el("button", {
            className: "main",
            id: "againSave",
            textContent: "Save as new version",
            onclick: async () => {
              // A setting that was not being put back stays that way, if the board still has it.
              const left = (v.left_out || []).filter((n) => n in now);
              const next = {
                at: new Date().toISOString(),
                ...(me ? { by: me.id } : {}),
                from: input,
                ...(label.value.trim() ? { label: label.value.trim() } : {}),
                values: now,
                ...(left.length ? { left_out: left } : {}),
              };
              out.hidden = true;
              await saveProfile(T.withVersion(doc, next));
            },
          }),
        ),
      );
    });
  };

  // --- Removing a profile ---
  $("remove").onclick = async () => {
    if ($("remove").textContent !== "Confirm remove") {
      return void ($("remove").textContent = "Confirm remove");
    }
    const id = sel.id;
    const done = await ask({ type: "doc-remove", id });
    if (!done.ok) {
      return void ($("oneSaid").textContent = `Remove failed: ${done.message || "the hub refused it."}`);
    }
    docs.delete(id);
    sel = { type: "none", id: "" };
    // It is taken off the lineup with it.
    if (team().queue.some((q) => q.profile === id)) {
      return void saveTeam(T.queued(team(), profiles(), id, false));
    }
    draw();
  };

  // --- The lineup: who is on, and putting all of them on the board ---
  function drawLineup() {
    const { rows, clashes } = T.lineup(team(), profiles());
    const editable = can("keep");
    $("lineupNone").hidden = rows.length > 0;
    $("lineupActs").hidden = !rows.length;
    $("queue").replaceChildren(...rows.map((r) => {
      const input = el("select", {
        className: "inputs",
        disabled: !editable,
        onchange: () => saveTeam(T.headedFor(team(), r.profile, Number(input.value))),
      });
      input.setAttribute("aria-label", `Input for ${r.name}`);
      fill(input, r.input);
      const item = el(
        "div",
        { className: "item" },
        el(
          "div",
          { className: "row" },
          el("button", {
            className: "plain grow",
            style: "text-align:left;color:var(--text)",
            onclick: () => select("profile", r.profile),
          }, el("b", { textContent: r.name })),
          editable
            ? el("button", {
              textContent: "Remove",
              title: `Take ${r.name} off the lineup`,
              onclick: () => saveTeam(T.queued(team(), profiles(), r.profile, false)),
            })
            : null,
        ),
        el("div", { className: "dim", textContent: [r.person, r.part].filter(Boolean).join(" · ") }),
        el("label", { className: "field" }, "Input", input),
        el("div", { className: "dim result" }),
      );
      item.dataset.profile = r.profile;
      return item;
    }));
    $("clashes").replaceChildren(
      ...clashes.map((n) =>
        el("div", {
          className: "note warn",
          textContent: `Two profiles are headed for input ${n}. The later one would overwrite the first.`,
        })
      ),
    );
    if ($("lineupOut").dataset.for !== JSON.stringify(team().queue)) $("lineupOut").hidden = true;
  }
  const resultOf = (profile) => $("queue").querySelector(`.item[data-profile="${profile}"] .result`);

  $("previewAll").onclick = async () => {
    const { rows } = T.lineup(team(), profiles()), out = $("lineupOut");
    $("previewAll").disabled = true;
    const plan = [];
    let held = null, changes = 0, careful = 0, refused = 0;
    for (const r of rows) {
      const tried = await tryOn(r.doc, r.input);
      const said = resultOf(r.profile);
      if (tried.failed) {
        if (said) said.textContent = `Preview failed: ${tried.failed}`;
        continue;
      }
      const p = tried.p || { changes: [], careful: [], refused: [], same: 0, held: null };
      held ||= p.held;
      changes += p.changes.length;
      careful += p.careful.length;
      refused += p.refused.length;
      if (p.changes.length) plan.push({ ...r, changes: p.changes });
      if (said) {
        said.textContent = (p.changes.length
          ? `${count(p.changes.length, "setting", "settings")} would change`
          : "Already matches") +
          (p.careful.length ? `, ${p.careful.length} need care` : "") +
          (p.refused.length ? `, ${p.refused.length} cannot be set` : "") + ".";
      }
    }
    $("previewAll").disabled = false;
    const parts = [el("div", {
      id: "allSummary",
      textContent: changes
        ? `${count(changes, "setting", "settings")} would change for ${
          count(plan.length, "profile", "profiles")
        }.`
        : "Nothing would change: the board already matches everyone who is on.",
    })];
    if (held) parts.push(heldNote(held, "allHeld"));
    if (careful) {
      parts.push(el("div", {
        className: "note warn",
        id: "allCareful",
        textContent: `${
          count(careful, "setting needs", "settings need")
        } care. Open each profile's own preview to see which and why.`,
      }));
    }
    if (changes && can("recall")) {
      parts.push(el(
        "div",
        { className: "row" },
        el("button", {
          className: "main",
          id: "applyAll",
          disabled: !!held,
          textContent: `Apply ${count(changes, "change", "changes")}`,
          onclick: () => applyAll(plan),
        }),
      ));
    }
    out.replaceChildren(...parts);
    out.dataset.for = JSON.stringify(team().queue);
    out.hidden = false;
  };

  async function applyAll(plan) {
    const out = $("lineupOut");
    $("applyAll").disabled = true;
    let set = 0, refused = 0;
    const undoable = [];
    for (const [i, r] of plan.entries()) {
      $("applyAll").textContent = `Applying ${i + 1} of ${plan.length}…`;
      const done = await applyTo(r.profile, r.input, r.changes);
      const said = resultOf(r.profile);
      if (done.failed) {
        if (said) said.textContent = `Apply failed: ${done.failed}`;
        continue;
      }
      set += done.done.set;
      refused += done.done.refused.length;
      if (done.done.undo) undoable.push(r.profile);
      if (said) {
        said.textContent = `Set ${count(done.done.set, "setting", "settings")}` +
          (done.done.refused.length ? `, ${done.done.refused.length} refused.` : ".");
      }
    }
    out.replaceChildren(
      el("div", {
        id: "allApplied",
        textContent:
          `Set ${count(set, "setting", "settings")} for ${count(plan.length, "profile", "profiles")}.` +
          (refused ? ` ${refused} refused.` : ""),
      }),
      undoable.length
        ? el(
          "div",
          { className: "row" },
          el("button", {
            id: "undoAll",
            textContent: "Undo all",
            onclick: async () => {
              $("undoAll").disabled = true;
              let back = 0;
              for (const id of undoable) back += (await undoOf(id)).done?.set || 0;
              out.replaceChildren(
                el("div", {
                  id: "allUndone",
                  textContent: `Put back ${count(back, "setting", "settings")}.`,
                }),
              );
            },
          }),
        )
        : null,
    );
  }

  // --- From the hub ---
  addEventListener("message", (ev) => {
    if (ev.source !== parent) return;
    const m = ev.data;
    if (m.type === "link") {
      $("led").classList.toggle("on", m.up);
      $("linkText").textContent = m.up ? "Connected" : "Reconnecting";
    }
    if (m.type === "hello") {
      me = m.me || null;
      abilities = m.abilities || [];
      toHub({ type: "docs", ref: ++ref });
    }
    if (m.type === "hello" || m.type === "plugins") {
      plugins = m.plugins || [];
      const first = !device || !board();
      if (first) device = boards()[0]?.id || "";
      if (first && device) watch(watching);
      if (m.type === "hello" || first) draw();
    }
    if (m.type === "state" && m.plugin === device) {
      if (m.full) state.clear();
      for (const [k, v] of Object.entries(m.values)) state.set(k, v);
      if (m.full) {
        owed = Math.max(0, owed - 1);
        relabel();
        if (owed === 0 && awaiting) {
          const then = awaiting;
          awaiting = null;
          then();
        }
      }
    }
    if (m.type === "docs" && m.ok) {
      docs.clear();
      for (const d of m.docs || []) docs.set(d.id, { doc: d.doc, write: d.write });
      draw();
    }
    if (m.type === "doc") {
      // A document as this page last changed it is newer than an echo of an earlier save still on its way.
      if (sending.has(m.id)) return;
      if (m.gone) docs.delete(m.id);
      else docs.set(m.id, { doc: m.doc, write: m.write });
      // Someone else changed it. What this person is in the middle of typing is left alone.
      if (!["INPUT", "SELECT"].includes(document.activeElement?.tagName)) draw();
    }
    if (["doc-ack", "ack-many"].includes(m.type)) {
      const answered = waiting.get(m.ref);
      waiting.delete(m.ref);
      if (answered) answered(m);
    }
  });
  desk.addEventListener("change", draw);
  toHub({ type: "ready" });
})();
