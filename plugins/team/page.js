// The Team screen's page: the team on the left, whatever is selected in the middle, and who is on, on the
// right. What a profile is and how the tree is made are in profiles.js and tree.js, which have no page in them.
(() => {
  const T = globalThis.SkillfullyTeam;
  const KIND = "console";
  const TEAM = "team";
  // How many documents are asked for in one message: pages when a profile is opened, and the rest at the start.
  const PAGES_AT_ONCE = 16, DOCS_AT_ONCE = 25;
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
  /** A list as a sentence says it: "a", "a and b", "a, b and c". */
  const listed = (items) =>
    items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  const dim = (text) => el("div", { className: "dim", textContent: text });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // With room, every group of a profile's settings is open to begin with.
  const desk = matchMedia("(min-width: 1100px)");
  const opened = new Map();
  // What has been changed by hand in a profile and not kept yet: profile -> setting's name -> its new value.
  const edits = new Map();
  // Settings copied from one input, bus or section, to be put down on another of the same kind.
  let clip = null;
  let me = null, abilities = [], plugins = [], device = "";
  // What is selected: nothing, a part, a person, a profile, or a profile being made.
  let sel = { type: "none", id: "" };
  let arrange = "part";
  // Each watch is answered with one full state. `owed` is how many of those have not arrived yet.
  const nowhere = () => ({ inputs: [], ears: [], sections: [] });
  let watching = nowhere(), owed = 0, awaiting = null;
  // The other sections the board has, such as effects: `{ sort, which }` each, as the board names them.
  // Learned once, by asking for all of them, because nothing else says what there are.
  let boardSections = [], wide = false, learned = false;
  // A profile being made: the inputs and buses picked so far, and the groups checked or unchecked by hand.
  let making = nowhere();
  const choice = new Map();
  // `docs` is each document as this page works with it: a profile has every version's values in it. As the
  // hub keeps them, a version too big for its profile's document has its values in pages, documents of
  // their own. `stored` is every document as kept, pages among them, and `held` is the pages the hub's
  // copy of each document names.
  //
  // Pages are not asked for when the screen opens. They are most of what is kept and are wanted for one
  // profile at a time, so each is asked for when what names it is about to be used. `asked` is every page
  // name the hub has answered about, found or not, and `fetching` is the asks still out.
  const docs = new Map(); // document id -> { doc, write }
  const stored = new Map(); // document id -> { doc, write }
  const held = new Map(); // document id -> names of its pages
  const unsent = new Map(); // page name -> a page not yet kept by the hub
  const asked = new Set(); // page names the hub has answered about
  const fetching = new Map(); // page name -> the ask that will bring it
  const loads = new Map(); // ref -> what to do with documents asked for by name
  const isPage = (doc) => doc?.kind === "values";
  /** Pages are told from everything else by name before any of them has been read. */
  const namedPage = (id) => id.startsWith("page-");
  const freshPage = () => {
    const some = () => Math.random().toString(36).slice(2, 10);
    return `page-${some()}${some()}`;
  };
  /** Work out again how a document looks to this page, from how it is kept. */
  function show(id) {
    const k = stored.get(id);
    if (!k) return void docs.delete(id);
    if (isPage(k.doc)) return;
    docs.set(id, { doc: T.unpacked(T.current(k.doc), (name) => stored.get(name)?.doc), write: k.write });
  }
  /** Take in what the hub says a document is now, or that it is gone. */
  function heard(id, doc, write) {
    if (!doc) {
      stored.delete(id);
      held.delete(id);
      return show(id);
    }
    stored.set(id, { doc, write });
    // A page that arrives completes whatever names it, unless a newer change of that is on its way.
    if (isPage(doc)) return void (sending.has(doc.profile) || show(doc.profile));
    held.set(id, T.pageIds(doc));
    show(id);
  }
  /** Whether every page a document names is here, or is known not to be anywhere. */
  const ready = (id) => T.pageIds(stored.get(id)?.doc).every((name) => stored.has(name) || asked.has(name));
  /** Ask the hub for documents by name. Answered with `{ ok, docs }`, or `{ ok: false }` if the link drops. */
  const byName = (ids) =>
    new Promise((answered) => {
      loads.set(++ref, answered);
      toHub({ type: "docs", ids, ref });
    });
  /**
   * Have every page these documents name, asking the hub for the ones not here yet. True once they are all
   * here or known to be missing, and false when the hub could not be asked. A page is written once under
   * a name of its own and never changed, so one that is here is never asked for again.
   */
  async function ensure(ids) {
    const want = [...new Set(ids.flatMap((id) => T.pageIds(stored.get(id)?.doc)))].filter((name) =>
      !stored.has(name) && !asked.has(name)
    );
    const fresh = want.filter((name) => !fetching.has(name));
    for (let i = 0; i < fresh.length; i += PAGES_AT_ONCE) {
      const some = fresh.slice(i, i + PAGES_AT_ONCE);
      const going = byName(some).then((answer) => {
        for (const name of some) if (fetching.get(name) === going) fetching.delete(name);
        if (!answer.ok) return false;
        for (const d of answer.docs || []) {
          if (!stored.has(d.id)) stored.set(d.id, { doc: d.doc, write: d.write });
        }
        for (const name of some) asked.add(name);
        return true;
      });
      for (const name of some) fetching.set(name, going);
    }
    const all = await Promise.all([...new Set(want.map((name) => fetching.get(name)).filter(Boolean))]);
    for (const id of ids) show(id);
    return all.every(Boolean);
  }
  /**
   * Ask for what is kept, from the top: the names, then every document but the pages. What arrives while
   * that is going on is newer than the answer, and so is what this page is in the middle of keeping, so
   * both stay as they are here.
   */
  let loadings = 0;
  const since = new Set(); // documents heard about while the last reload was going on
  function reload() {
    toHub({ type: "docs", names: true, ref: ++ref });
  }
  async function loadNamed(names) {
    const mine = ++loadings;
    since.clear();
    const first = names.filter((id) => !namedPage(id)), all = [];
    for (let i = 0; i < first.length; i += DOCS_AT_ONCE) {
      const answer = await byName(first.slice(i, i + DOCS_AT_ONCE));
      // A newer reload has begun, or the link dropped: the next hello starts over.
      if (mine !== loadings || !answer.ok) return;
      all.push(...(answer.docs || []));
    }
    const keep = [...new Set([...sending.keys(), ...since])].map((id) => [id, stored.get(id), docs.get(id)]);
    docs.clear();
    stored.clear();
    held.clear();
    asked.clear();
    fetching.clear();
    for (const [name, doc] of unsent) stored.set(name, { doc, write: true });
    for (const d of all) heard(d.id, d.doc, d.write);
    for (const [id, kept, shown] of keep) {
      if (!kept) {
        stored.delete(id);
        held.delete(id);
        docs.delete(id);
        continue;
      }
      stored.set(id, kept);
      if (isPage(kept.doc)) continue;
      if (!sending.has(id)) held.set(id, T.pageIds(kept.doc));
      if (shown) docs.set(id, shown);
    }
    // A page that arrived meanwhile completes whatever names it.
    for (const [, kept] of keep) {
      if (kept && isPage(kept.doc) && !sending.has(kept.doc.profile)) show(kept.doc.profile);
    }
    draw();
  }
  /** Stop keeping a page. */
  function dropPage(name) {
    stored.delete(name);
    unsent.delete(name);
    toHub({ type: "doc-remove", id: name, ref: ++ref });
  }
  /** Remove a document, and the pages it names with it. */
  async function removeDoc(id) {
    const done = await ask({ type: "doc-remove", id });
    if (!done.ok) return done;
    for (const name of held.get(id) || []) dropPage(name);
    heard(id, null);
    return done;
  }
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
  // A plan, if this screen has been given one: who is scheduled for the next occasion, and for what.
  const planDevice = () => plugins.find((p) => p.capabilities && p.capabilities.plan)?.id || "";
  const plan = new Map();
  const planned = () => (Array.isArray(plan.get("plan/people")) ? plan.get("plan/people") : []);
  const PLAN_KEYS = ["plan/people", "plan/next/title", "plan/next/starts"];
  let planAsked = "";
  const board = () => boards().find((p) => p.id === device);
  const inputs = () => (board() ? board().capabilities[KIND].inputs : 0);
  const buses = () => (board() ? board().capabilities[KIND].buses || 0 : 0);
  const nameOf = (n) => state.get(`${KIND}/input/${n}/name`);
  const inputName = (n) => (nameOf(n) ? `${n}  ${nameOf(n)}` : String(n));
  /** An input as a sentence says it: "input 7 (Lead Vox)". */
  const inputSaid = (n) => (nameOf(n) ? `input ${n} (${nameOf(n)})` : `input ${n}`);
  const busNameOf = (n) => state.get(`${KIND}/bus/${n}/name`);
  const busName = (n) => (busNameOf(n) ? `${n}  ${busNameOf(n)}` : `Bus ${n}`);
  /** Another section of the board, as the board names it: "fx 3". */
  const sectionSaid = (s) => `${s.sort} ${s.which}`;
  const sectionId = (s) => `${s.sort}/${s.which}`;
  const sectionOf = (id) => ({ sort: id.slice(0, id.indexOf("/")), which: id.slice(id.indexOf("/") + 1) });
  /** How many inputs, buses and other sections a profile is on. */
  const howMany = (at) => at.inputs.length + at.ears.length + (at.sections || []).length;
  /** Where a profile is headed, as a sentence says it: "input 7 (Lead Vox), input 8, bus 5 and fx 3". */
  const placesSaid = (at) =>
    listed([
      ...at.inputs.map(inputSaid),
      ...at.ears.map((b) => `bus ${b}`),
      ...(at.sections || []).map(sectionSaid),
    ]);
  /** Where a profile was read from, by number alone: "inputs 7 and 8 and bus 5 and fx 3". */
  const numbersSaid = (at) =>
    [
      at.inputs.length ? `${at.inputs.length > 1 ? "inputs" : "input"} ${listed(at.inputs)}` : "",
      at.ears.length ? `${at.ears.length > 1 ? "buses" : "bus"} ${listed(at.ears)}` : "",
      (at.sections || []).length ? listed(at.sections.map(sectionSaid)) : "",
    ].filter(Boolean).join(" and ");
  /** One input, bus or other section of a profile, as a heading: "Input 7  Lead Vox", "Bus 5", "fx 3". */
  const placeTitle = (where, n) =>
    where === "in"
      ? `Input ${inputName(n)}`
      : where === "ear"
      ? `Bus ${busNameOf(n) ? `${n}  ${busNameOf(n)}` : n}`
      : sectionSaid(n);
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
    const packed = T.packed(id, doc, freshPage);
    docs.set(id, { doc: packed.whole, write: true });
    stored.set(id, { doc: packed.kept, write: true });
    for (const p of packed.pages) {
      stored.set(p.id, { doc: p.doc, write: true });
      unsent.set(p.id, p.doc);
    }
    const busy = sending.get(id);
    if (busy) {
      busy.latest = packed.kept;
      return busy.done;
    }
    const entry = { latest: undefined, done: null };
    entry.done = (async () => {
      let now = packed.kept, last;
      for (;;) {
        last = await put(id, now);
        if (!last.ok || entry.latest === undefined) break;
        now = entry.latest;
        entry.latest = undefined;
      }
      sending.delete(id);
      if (!last.ok) reload();
      return last;
    })();
    sending.set(id, entry);
    return entry.done;
  }
  /**
   * Send one document to be kept. Its new pages go first, so that the hub never holds a document that names
   * a page it does not have, and the pages it no longer names are let go after.
   */
  async function put(id, doc) {
    const names = T.pageIds(doc);
    for (const name of names) {
      if (!unsent.has(name)) continue;
      const done = await ask({ type: "doc-put", id: name, doc: unsent.get(name) });
      if (!done.ok) return done;
      unsent.delete(name);
    }
    const last = await ask({ type: "doc-put", id, doc });
    if (last.ok) {
      for (const name of held.get(id) || []) if (!names.includes(name)) dropPage(name);
      held.set(id, names);
    }
    return last;
  }
  /** Keep the team, and draw what depends on it again. */
  function saveTeam(next) {
    const kept = saveDoc(TEAM, next);
    draw();
    return kept;
  }

  /**
   * Say which values this screen is showing: every input's and bus's name, everything about the inputs,
   * buses and other sections in `at`, and every input's send into those buses. `all` asks for every other
   * section the board has as well, which is how this page learns what there are.
   */
  function watch(at, all = false) {
    watching = { inputs: [...at.inputs], ears: [...at.ears], sections: [...(at.sections || [])] };
    // Until they have been learned, every watch asks for them, so that one arriving out of turn is no loss.
    wide = all || !learned;
    if (!device) return;
    const keys = [`${KIND}/input/*/name`, `${KIND}/bus/*/name`];
    for (const n of at.inputs) {
      for (const rest of ["*", "bus/*/*", "preamp/*", "own/*/*"]) keys.push(`${KIND}/input/${n}/${rest}`);
    }
    for (const b of at.ears) {
      keys.push(`${KIND}/input/*/bus/${b}/*`, `${KIND}/bus/${b}/*`, `${KIND}/bus/${b}/own/*/*`);
    }
    for (const s of watching.sections) keys.push(`${KIND}/section/${s.sort}/${s.which}/*/*`);
    if (wide) keys.push(`${KIND}/section/*/*/*/*`);
    owed++;
    const from = planDevice();
    toHub({ type: "watch", keys: { [device]: keys, ...(from ? { [from]: PLAN_KEYS } : {}) } });
  }
  /** Wait until the board's values for some inputs, buses and sections have arrived, then carry on. */
  function withPlaces(at, then) {
    const want = { inputs: at.inputs, ears: at.ears, sections: at.sections || [] };
    if (same(watching, want) && owed === 0) return then();
    awaiting = then;
    watch(want);
  }
  /** Every other section in what the board has just reported, in order: by sort, then by which. */
  function sectionsIn(values) {
    const found = new Map();
    const start = `${KIND}/section/`;
    for (const key of values.keys()) {
      if (!key.startsWith(start)) continue;
      const [sort, which] = key.slice(start.length).split("/");
      found.set(`${sort}/${which}`, { sort, which });
    }
    const order = (a, b) => a.localeCompare(b, undefined, { numeric: true });
    return [...found.values()].sort((a, b) => order(a.sort, b.sort) || order(a.which, b.which));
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
  function fillBuses(select, chosen) {
    select.replaceChildren(
      ...Array.from(
        { length: buses() },
        (_, i) =>
          el("option", { value: String(i + 1), textContent: busName(i + 1), selected: i + 1 === chosen }),
      ),
    );
  }
  /** Inputs are listed by number and name. The names arrive after the page does. */
  function relabel() {
    for (const s of document.querySelectorAll("select.inputs")) {
      for (const o of s.options) o.textContent = inputName(Number(o.value));
    }
    for (const b of document.querySelectorAll("#makeInputs button")) {
      b.lastChild.textContent = nameOf(Number(b.dataset.n)) || "";
    }
    for (const h of document.querySelectorAll("[data-input-title]")) {
      h.textContent = placeTitle("in", Number(h.dataset.inputTitle));
    }
    for (const s of document.querySelectorAll("select.buses")) {
      for (const o of s.options) o.textContent = busName(Number(o.value));
    }
    for (const b of document.querySelectorAll("#makeEars button")) {
      b.lastChild.textContent = busNameOf(Number(b.dataset.n)) || "";
    }
    for (const h of document.querySelectorAll("[data-bus-title]")) {
      h.textContent = placeTitle("ear", Number(h.dataset.busTitle));
    }
  }
  /**
   * One select for each input, bus and other section a version holds, to say where each of them is on the
   * board. `chosen` is where they are to begin with. With more than one, each says which it was when the
   * profile was read. A section can go to any other of its own sort.
   */
  function pickers(box, version, chosen, changed, enabled = true) {
    const from = T.places(version);
    const made = [];
    from.inputs.forEach((n, i) => {
      const s = el("select", { className: "inputs", disabled: !enabled, onchange: changed });
      s.dataset.in = String(i + 1);
      fill(s, chosen.inputs[i] ?? n);
      made.push(el("label", { className: "field" }, from.inputs.length > 1 ? `Input, was ${n}` : "Input", s));
    });
    from.ears.forEach((n, k) => {
      const s = el("select", { className: "buses", disabled: !enabled, onchange: changed });
      s.dataset.ear = String(k + 1);
      fillBuses(s, chosen.ears[k] ?? n);
      made.push(el("label", { className: "field" }, from.ears.length > 1 ? `Ears, was bus ${n}` : "Ears", s));
    });
    from.sections.forEach((was, i) => {
      const now = (chosen.sections || [])[i]?.sort === was.sort ? chosen.sections[i] : was;
      // The others of its sort that the board has, and the two that are known whatever the board says.
      const ids = new Set([...boardSections.filter((x) => x.sort === was.sort), was, now].map(sectionId));
      const s = el(
        "select",
        { disabled: !enabled, onchange: changed },
        ...[...ids].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((id) =>
          el("option", {
            value: id,
            textContent: sectionSaid(sectionOf(id)),
            selected: id === sectionId(now),
          })
        ),
      );
      s.dataset.sec = String(i + 1);
      const alike = from.sections.filter((x) => x.sort === was.sort).length > 1;
      made.push(el("label", { className: "field" }, alike ? `${was.sort}, was ${was.which}` : was.sort, s));
    });
    box.replaceChildren(...made);
  }
  const picked = (box) => ({
    inputs: [...box.querySelectorAll("select[data-in]")].map((s) => Number(s.value)),
    ears: [...box.querySelectorAll("select[data-ear]")].map((s) => Number(s.value)),
    sections: [...box.querySelectorAll("select[data-sec]")].map((s) => sectionOf(s.value)),
  });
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
    // Where a profile goes is chosen afresh each time it is opened: where the lineup has it headed.
    $("places").dataset.for = "";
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
    // A profile is shown once every setting it keeps is here. Until then nothing on it can be pressed.
    const waits = sel.type === "profile" && !ready(sel.id);
    for (
      const [view, type] of [["empty", "none"], ["partView", "part"], ["personView", "person"], [
        "make",
        "make",
      ], ["one", "profile"]]
    ) {
      $(view).hidden = sel.type !== type || waits;
    }
    $("loading").hidden = !waits;
    if (sel.type === "part") drawPart();
    if (sel.type === "person") drawPerson();
    if (waits) drawLoading();
    else if (sel.type === "profile") drawProfile();
  }
  /** A profile whose settings are still on their way from the hub. */
  let opening = "";
  function drawLoading(again = false) {
    const id = sel.id;
    $("loadingName").textContent = docs.get(id).doc.name;
    if (opening === id && !again) return;
    opening = id;
    $("loadingSaid").textContent = "Loading its settings…";
    $("loadingRetry").hidden = true;
    ensure([id]).then((ok) => {
      if (opening === id) opening = "";
      if (sel.type !== "profile" || sel.id !== id) return;
      if (ok) return draw();
      $("loadingSaid").textContent =
        "Load failed: the hub did not send this profile's settings. Check the connection, then try again.";
      $("loadingRetry").hidden = false;
    });
  }
  $("loadAgain").onclick = () => sel.type === "profile" && !ready(sel.id) ? drawLoading(true) : draw();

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
    boardSections = [];
    learned = false;
    watch(nowhere(), true);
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
    // Which of the plan's positions this part stands for. Shown once there is a plan, or something was said.
    const stands = T.positionsOf(team(), part.id);
    const seen = [...new Set(planned().map((r) => String(r.position || "").trim()).filter(Boolean))].sort();
    $("partPlan").hidden = !stands.length && !seen.length;
    $("partPositions").replaceChildren(...stands.map((position) =>
      el(
        "span",
        { className: "chip" },
        el("span", { textContent: position }),
        editable
          ? el("button", {
            textContent: "Remove",
            title: `${part.name} no longer stands for ${position}`,
            onclick: () => saveTeam(T.withPositions(team(), part.id, stands.filter((x) => x !== position))),
          })
          : null,
      )
    ));
    const more = seen.filter((x) => !stands.some((y) => y.toLowerCase() === x.toLowerCase()));
    $("partPosition").parentElement.hidden = !editable || !more.length;
    $("partPosition").replaceChildren(
      el("option", { value: "", textContent: "Choose…" }),
      ...more.map((x) => el("option", { value: x, textContent: x })),
    );
  }
  $("partPosition").onchange = () => {
    const position = $("partPosition").value;
    if (position) saveTeam(T.withPositions(team(), sel.id, [...T.positionsOf(team(), sel.id), position]));
  };
  $("partName").onchange = () => saveTeam(T.renamed(team(), sel.id, $("partName").value));
  $("partAdd").onclick = () => {
    const made = T.withPart(team(), "New part", sel.id);
    saveTeam(made.team);
    select("part", made.id);
    $("partName").select();
  };
  $("partProfile").onclick = () => startProfile("", sel.id);
  $("personPlan").onchange = () => saveTeam(T.withPlanPerson(team(), sel.id, $("personPlan").value));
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
    // Who on the plan this is. The plan's keeper knows each person by something that is not a name, and that
    // is what is kept. Someone the plan gives no such thing for can only be matched by name.
    const known = new Map();
    for (const r of planned()) if (r.person && r.name) known.set(String(r.person), r.name);
    if (person.plan && !known.has(person.plan)) known.set(person.plan, "Someone not on this plan");
    $("personPlanBox").hidden = !known.size;
    $("personPlan").disabled = !editable;
    $("personPlan").replaceChildren(
      el("option", { value: "", textContent: "Whoever has this name", selected: !person.plan }),
      ...[...known].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) =>
        el("option", { value: id, textContent: name, selected: id === person.plan })
      ),
    );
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
    making = nowhere();
    choice.clear();
    draw();
    fillPeople($("makePerson"), person);
    fillParts($("makePart"), part);
    $("makeName").value = "";
    $("makeSaid").textContent = "";
    drawMakePicks();
    drawMakeGroups();
    $("makeName").focus();
  }
  $("makeBack").onclick = () => select("none");
  /**
   * The inputs, the buses and the other sections of the board, each a button that is pressed when it is to
   * be read.
   */
  function drawMakePicks() {
    const grid = (box, all, list, same, order) =>
      box.replaceChildren(...all.map(({ item, id, title, name }) => {
        const b = el(
          "button",
          {
            className: "pick",
            ariaPressed: String(list.some((x) => same(x, item))),
            onclick: () => {
              const at = list.findIndex((x) => same(x, item));
              at < 0 ? list.push(item) : list.splice(at, 1);
              list.sort(order);
              b.ariaPressed = String(at < 0);
              $("makeSaid").textContent = "";
              drawMakeGroups();
            },
          },
          el("b", { textContent: title }),
          el("span", { textContent: name }),
        );
        b.dataset.n = id;
        return b;
      }));
    const numbered = (most, name) =>
      Array.from(
        { length: most },
        (_, i) => ({ item: i + 1, id: String(i + 1), title: String(i + 1), name: name(i + 1) }),
      );
    const is = (a, b) => a === b, up = (a, b) => a - b;
    grid($("makeInputs"), numbered(inputs(), (n) => nameOf(n) || ""), making.inputs, is, up);
    grid($("makeEars"), numbered(buses(), (n) => busNameOf(n) || ""), making.ears, is, up);
    $("makeEarsBox").hidden = !buses();
    // In the order the board has them, whatever order they are picked in.
    const place = (s) => boardSections.findIndex((x) => sectionId(x) === sectionId(s));
    grid(
      $("makeSections"),
      boardSections.map((s) => ({ item: s, id: sectionId(s), title: sectionSaid(s), name: "" })),
      making.sections,
      (a, b) => sectionId(a) === sectionId(b),
      (a, b) => place(a) - place(b),
    );
    $("makeSectionsBox").hidden = !boardSections.length;
    $("makeSections").dataset.for = JSON.stringify(boardSections);
  }
  /** What reading would take, said shortly: "input 3", "2 inputs and bus 5", "bus 5 and fx 3". */
  const readSaid = (at) =>
    [
      at.inputs.length === 1 ? `input ${at.inputs[0]}` : at.inputs.length ? `${at.inputs.length} inputs` : "",
      at.ears.length === 1 ? `bus ${at.ears[0]}` : at.ears.length ? `${at.ears.length} buses` : "",
      at.sections.length === 1
        ? sectionSaid(at.sections[0])
        : at.sections.length
        ? `${at.sections.length} other sections`
        : "",
    ].filter(Boolean).join(" and ");
  const makingAt = () => ({
    inputs: [...making.inputs],
    ears: [...making.ears],
    sections: [...making.sections],
  });
  function drawMakeGroups() {
    const at = makingAt();
    const any = howMany(at) > 0;
    $("makeRead").disabled = true;
    $("makeRead").textContent = any ? `Read ${readSaid(at)}` : "Read";
    if (!any) return $("makeGroups").replaceChildren(dim("Choose what to read above."));
    if (!$("makeGroups").querySelector("label")) {
      $("makeGroups").replaceChildren(dim("Reading what the board has there…"));
    }
    withPlaces(at, () => {
      if (sel.type !== "make" || !same(at, makingAt())) return;
      const groups = T.offered(T.read(state, KIND, at, seats()));
      $("makeGroups").replaceChildren(
        ...groups.map((g) =>
          el(
            "label",
            { className: "check" },
            // How a channel sounds, and the mix in the ears, are kept unless unchecked. How loud a channel
            // is, where else it is sent, and its preamp, only when asked for.
            el("input", {
              type: "checkbox",
              value: g.kind,
              checked: choice.has(g.kind) ? choice.get(g.kind) : g.own || g.kind === "ears",
              onchange: (e) => choice.set(g.kind, e.target.checked),
            }),
            el("span", { textContent: `${g.title} (${g.count})` }),
          )
        ),
      );
      if (!groups.length) {
        $("makeGroups").replaceChildren(dim("The board reports no settings there yet."));
      }
      $("makeRead").disabled = !groups.length;
    });
  }
  for (const [button, on] of [["makeAll", true], ["makeNone", false]]) {
    $(button).onclick = () => {
      for (const box of $("makeGroups").querySelectorAll("input")) {
        box.checked = on;
        choice.set(box.value, on);
      }
    };
  }
  $("makeRead").onclick = async () => {
    const at = makingAt();
    const name = $("makeName").value.trim();
    const kinds = [...$("makeGroups").querySelectorAll("input:checked")].map((b) => b.value);
    const say = (text) => ($("makeSaid").textContent = text);
    if (!name) return say("Name required.");
    if (!kinds.length) return say("Check at least one group.");
    const doc = {
      kind: "profile",
      name,
      ...($("makePart").value ? { part: $("makePart").value } : {}),
      ...($("makePerson").value ? { person: $("makePerson").value } : {}),
      device,
      versions: [{
        at: new Date().toISOString(),
        ...(me ? { by: me.id } : {}),
        ...at,
        values: T.capture(state, KIND, at, kinds, seats()),
      }],
    };
    const id = T.slug(name, [...stored.keys()]);
    const done = await saveDoc(id, doc);
    if (!done.ok) return say(`Save failed: ${done.message || "the hub refused it."}`);
    select("profile", id);
  };

  // --- One profile ---
  /** What the last recall of a profile changed is kept beside it, in a document of its own. */
  const undoId = (id) => `undo-${id}`;
  const undoFor = (id) => docs.get(undoId(id))?.doc;
  /** Where a profile is headed: where the lineup says, if it is on, and otherwise where it was read from. */
  function headed(id, doc) {
    const row = T.lineup(team(), profiles()).rows.find((r) => r.profile === id);
    return row ? { inputs: row.inputs, ears: row.ears, sections: row.sections } : T.places(doc.versions[0]);
  }
  function drawProfile() {
    const held = docs.get(sel.id);
    const doc = held.doc, v = doc.versions[0], id = sel.id;
    const from = T.places(v);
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
      `${v.edited ? "Changed by hand" : "Read"} ${when(v.at)}${v.edited ? ", after being read" : ""} from ${
        numbersSaid(from)
      }${v.label ? `, ${v.label}` : ""}. ${count(total, "setting", "settings")}` +
      (out.size ? `, ${out.size} not put back.` : ".") +
      (v.missing ? " Part of what it kept could not be found, so this is not all of it." : "");
    $("againBox").hidden = !editable;
    $("removeRow").hidden = !editable;
    $("settingsHelp").hidden = !editable;
    // The pickers are built once for a profile, what it holds and where the lineup has it headed, so a
    // choice made in them is not lost when the page is drawn again.
    const to = headed(id, doc);
    const shape = JSON.stringify([id, from, to]);
    if ($("places").dataset.for !== shape) {
      pickers($("places"), v, to, () => {
        $("previewOut").hidden = true;
        $("againOut").hidden = true;
      });
      $("places").dataset.for = shape;
      $("previewOut").hidden = true;
      $("againOut").hidden = true;
    }
    if ($("remove").dataset.for !== id) {
      ($("remove").textContent = "Remove profile"), ($("remove").dataset.for = id);
    }

    // What it holds, with whatever has been changed by hand and not kept yet.
    const pending = editable ? T.changed(v.values, Object.fromEntries(edits.get(id) || [])) : {};
    const holds = { ...v.values, ...pending };
    const changes = Object.keys(pending).length;
    $("editsBar").hidden = !changes;
    $("editsSaid").textContent = `${
      count(changes, "value", "values")
    } changed here and not kept yet. Preview and Apply go by what was last saved.`;
    $("editsSave").onclick = async () => {
      const label = $("editsLabel").value.trim();
      edits.delete(id);
      $("editsLabel").value = "";
      await saveProfile(nextVersion(doc, from, holds, label, true));
    };
    $("editsDrop").onclick = () => (edits.delete(id), drawProfile());
    // Where each setting would go on the board, with the profile headed where the pickers say.
    const headedTo = picked($("places"));
    const keys = new Map();
    const there = T.changesFor({ ...v, values: holds, left_out: [] }, KIND, headedTo, seats(id)).names;
    for (const [key, name] of Object.entries(there)) keys.set(name, [...(keys.get(name) || []), key]);
    const change = (name, value) => {
      const mine = edits.get(id) || new Map();
      mine.set(name, value);
      edits.set(id, mine);
      drawProfile();
    };
    /** A value, as something to press and change. A switch turns over. Anything else is typed. */
    const valueCell = (s) => {
      const cell = el("button", {
        className: `value${s.name in pending ? " edited" : ""}`,
        textContent: T.shown(s.value),
        title: s.name in pending
          ? `Changed here. Saved as ${T.shown(v.values[s.name])}.`
          : "Press to change what the profile holds",
        onclick: () => {
          if (typeof s.value === "boolean") return change(s.name, !s.value);
          const box = el("input", { className: "value", value: String(s.value) });
          if (typeof s.value === "number") box.inputMode = "decimal";
          box.setAttribute("aria-label", rowLabel(s));
          let done = false;
          const finish = (keep) => {
            if (done) return;
            done = true;
            const value = keep ? T.typed(box.value, s.value) : undefined;
            if (value === undefined || value === s.value) return void box.replaceWith(cell);
            change(s.name, value);
          };
          box.onkeydown = (e) => {
            if (e.key === "Enter") finish(true);
            if (e.key === "Escape") finish(false);
          };
          box.onblur = () => finish(true);
          cell.replaceWith(box);
          box.select();
        },
      });
      cell.dataset.name = s.name;
      return cell;
    };
    /** Copy one group of an input, bus or section, or all of it, to be put down on another of its kind. */
    const copy = (place, g = null) => {
      clip = {
        from: doc.name,
        where: place.where,
        sort: place.where === "sec" ? place.from.sort : "",
        what: `${g ? g.title : "everything"} of ${placeTitle(place.where, place.from)}`,
        values: T.lifted(holds, place.where, place.at, g ? g.id : null),
      };
      drawProfile();
    };
    const fits = (place) =>
      clip && clip.where === place.where && (place.where !== "sec" || clip.sort === place.from.sort);
    const paste = (place) => {
      const mine = edits.get(id) || new Map();
      for (const [name, value] of Object.entries(T.putDown(clip.values, place.where, place.at, from))) {
        mine.set(name, value);
      }
      edits.set(id, mine);
      drawProfile();
    };
    $("clipNote").hidden = !clip || !editable;
    if (clip) {
      const kind = clip.where === "in" ? "an input" : clip.where === "ear" ? "a bus" : `another ${clip.sort}`;
      $("clipSaid").textContent = `Copied ${clip.what}, from ${clip.from}: ${
        count(Object.keys(clip.values).length, "setting", "settings")
      }. Paste puts them on ${kind} of this profile or any other.`;
    }
    $("clipDrop").onclick = () => ((clip = null), drawProfile());

    // Each input and bus it holds, and inside each the groups its settings came in, from their names alone.
    const groupBox = (place) => (g) => {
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
          el("label", {
            htmlFor: box.id,
            textContent: rowLabel(s),
            // Where it lives on the board, by the hub's name for it.
            title: (keys.get(s.name) || []).join(", ") || "Headed nowhere on the board as things are",
          }),
          editable ? valueCell(s) : el("span", { className: "value", textContent: T.shown(s.value) }),
        ];
      });
      const d = el(
        "details",
        {
          // With room, a group is open to begin with, unless it is a long one.
          open: opened.has(g.id) ? opened.get(g.id) : desk.matches && g.settings.length <= 60,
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
          editable
            ? el("button", {
              className: "small",
              textContent: "Copy",
              title: `Copy ${g.title} to put on another of its kind`,
              onclick: (e) => (e.preventDefault(), copy(place, g)),
            })
            : null,
        ),
        el("div", { className: "settings" }, ...rows),
      );
      d.dataset.group = g.id;
      return d;
    };
    const shown = T.sections(holds, from);
    $("groups").replaceChildren(
      ...shown.flatMap((place) => {
        const title = el("h3", { className: "place grow", textContent: placeTitle(place.where, place.from) });
        if (place.where === "in") title.dataset.inputTitle = String(place.from);
        if (place.where === "ear") title.dataset.busTitle = String(place.from);
        const head = el(
          "div",
          { className: "row placeRow" },
          title,
          editable
            ? el("button", { className: "small", textContent: "Copy all", onclick: () => copy(place) })
            : null,
          editable && fits(place)
            ? el("button", { className: "small paste", textContent: "Paste", onclick: () => paste(place) })
            : null,
        );
        head.dataset.place = place.id;
        return [head, ...place.groups.map(groupBox(place))];
      }),
    );
    const every = shown.flatMap((place) => place.groups.map((g) => g.id));
    $("openAll").onclick = () => (every.forEach((g) => opened.set(g, true)), drawProfile());
    $("closeAll").onclick = () => (every.forEach((g) => opened.set(g, false)), drawProfile());

    const older = doc.versions.slice(1);
    $("olderCard").hidden = !older.length;
    $("older").replaceChildren(...older.map((old, i) =>
      el(
        "div",
        { className: "row" },
        el("span", {
          className: "grow",
          textContent: `${when(old.at)}, ${numbersSaid(T.places(old))}${old.edited ? ", by hand" : ""}${
            old.label ? `, ${old.label}` : ""
          }`,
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

  /** The input or bus a group of settings is on, when the profile's are the ones `at` names. */
  /**
   * What a row is called. A send from another input says whose it is: the person and the part, the part
   * alone, or the input by its number and its name on the board now. When the row is headed for an input,
   * a send kept for a person or a part says which input that turned out to be.
   */
  function rowLabel(r) {
    const src = T.sourceOf(r.name);
    if (!src) return r.label;
    if (src.by === "number") {
      return `${src.from}${nameOf(src.from) ? ` ${nameOf(src.from)}` : ""} ${src.tail}`;
    }
    const part = (T.partName(team(), src.part) || "A part that is gone") + (src.nth > 1 ? ` ${src.nth}` : "");
    const who = src.by === "person"
      ? `${T.personName(team(), src.person) || "Someone who is gone"}, ${part}`
      : part;
    const input = r.key ? new RegExp(`^${KIND}/input/(\\d+)/`).exec(r.key)?.[1] : "";
    return `${who}${input ? ` (input ${input})` : ""} ${src.tail}`;
  }
  /** Who is on each input, as the lineup has it, for a mix to be kept against. `but` is a profile left out. */
  const seats = (but = "") => T.seats(team(), profiles(), but);
  const placeOf = (g, at) =>
    placeTitle(g.where, { in: at.inputs, ear: at.ears, sec: at.sections || [] }[g.where][g.at - 1]);
  /** Rows under the input or bus they are on and the group they are in, each said once. `at` is where. */
  const grouped = (rows, cell, at) => {
    const out = [];
    let place = "", group = "";
    for (const r of rows) {
      const g = r.group;
      if (g && `${g.where}/${g.at}` !== place) {
        place = `${g.where}/${g.at}`;
        out.push(el("div", { className: "place", textContent: placeOf(g, at) }));
      }
      if (g && g.id !== group) out.push(el("div", { className: "group", textContent: g.title }));
      group = g ? g.id : group;
      out.push(
        el("span", { textContent: rowLabel(r) }),
        el("span", { className: "value", textContent: cell(r) }),
      );
    }
    return el("div", { className: "changes" }, ...out);
  };

  // --- Asking the hub: what would change, setting it, and putting it back ---
  const some = (values, keys) => Object.fromEntries(keys.map((k) => [k, values[k]]));
  const refusal = (answer) => answer.error?.message || answer.message || "the hub refused it.";
  /** What putting a profile on some inputs and buses would change. Nothing is sent. */
  async function tryOn(doc, at, id) {
    // Every setting it keeps has to be here first. Part of a profile is never put on the board as all of it.
    if (!ready(id)) {
      if (!(await ensure([id]))) return { failed: "the hub did not send this profile's settings." };
      doc = docs.get(id)?.doc || doc;
    }
    const wanted = T.changesFor(doc.versions[0], KIND, at, seats(id));
    const keys = Object.keys(wanted.values);
    if (!keys.length) return { nothing: true };
    const all = { values: {}, held: null };
    for (let i = 0; i < keys.length; i += 1000) {
      const answer = await ask({
        type: "set-many",
        plugin: device,
        values: some(wanted.values, keys.slice(i, i + 1000)),
        try: true,
      });
      if (!answer.ok) return { failed: refusal(answer) };
      Object.assign(all.values, answer.values);
      all.held ||= answer.held || null;
    }
    return { p: T.preview(all, wanted.names, at), passed: wanted.passed };
  }
  /** Send values in acts of at most a thousand, and gather what came back. */
  async function send(values) {
    const keys = Object.keys(values), all = { ok: true, values: {} };
    for (let i = 0; i < keys.length; i += 1000) {
      const answer = await ask({
        type: "set-many",
        plugin: device,
        values: some(values, keys.slice(i, i + 1000)),
      });
      if (!answer.ok) return answer;
      Object.assign(all.values, answer.values);
    }
    return all;
  }
  /**
   * Set what a preview showed, and keep what each value was before beside the profile: the way back.
   * `lost` says so when that was more than one document can keep.
   */
  async function applyTo(id, changes, at) {
    const answer = await send(Object.fromEntries(changes.map((c) => [c.key, c.would])));
    if (!answer.ok) return { failed: refusal(answer) };
    const done = T.outcome(answer, Object.fromEntries(changes.map((c) => [c.key, c.name])), at);
    if (Object.keys(done.before).length) {
      const undo = { kind: "undo", profile: id, at: new Date().toISOString(), before: done.before };
      if ((await saveDoc(undoId(id), undo)).ok) done.undo = undo;
      else {
        // An earlier way back would put the wrong things back now.
        done.lost = true;
        if (stored.has(undoId(id))) removeDoc(undoId(id));
      }
    }
    return { done };
  }
  async function undoOf(id) {
    if (!(await ensure([undoId(id)]))) return { failed: "the hub did not send what to put back." };
    const undo = undoFor(id);
    if (!undo) return { done: { set: 0, refused: [] } };
    const answer = await send(undo.before);
    if (!answer.ok) return { failed: refusal(answer) };
    await removeDoc(undoId(id));
    return { done: T.outcome(answer) };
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
  $("preview").onclick = async () => {
    const at = picked($("places")), out = $("previewOut"), id = sel.id;
    const doc = docs.get(id).doc;
    out.dataset.for = id;
    $("preview").disabled = true;
    const tried = await tryOn(doc, at, id);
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
          placesSaid(at)
        }. ${p.same} already match.`
        : `Nothing would change: ${placesSaid(at)} already ${
          howMany(at) > 1 ? "match" : "matches"
        } this profile.`,
    }));
    if (tried.passed.length) {
      const many = tried.passed.length > 1;
      parts.push(el("div", {
        className: "dim",
        id: "previewPassed",
        textContent:
          `What was kept by number for ${many ? "inputs" : "input"} ${listed(tried.passed)} is left alone: ` +
          `someone is on ${
            many ? "those inputs" : "that input"
          } now, and nothing has been kept for them yet.`,
      }));
    }
    if (p.held) parts.push(heldNote(p.held, "previewHeld"));
    if (p.careful.length) {
      parts.push(el(
        "div",
        { className: "note warn", id: "previewCareful" },
        el("b", { textContent: "Needs care" }),
        ...p.careful.map((c) =>
          el("div", {
            textContent: `${placeOf(c.group, at)}, ${c.group.title} ${rowLabel(c)}: ${T.shown(c.now)} → ${
              T.shown(c.would)
            }. ${c.why}`,
          })
        ),
      ));
    }
    if (p.refused.length) {
      parts.push(el(
        "details",
        { id: "previewRefused" },
        el("summary", { textContent: `${count(p.refused.length, "setting", "settings")} cannot be set` }),
        grouped(p.refused, (r) => r.why, at),
      ));
    }
    if (p.changes.length) {
      parts.push(el(
        "details",
        { open: p.changes.length <= 40, id: "previewChanges" },
        el("summary", { textContent: "What would change" }),
        grouped(p.changes, (r) => `${T.shown(r.now)} → ${T.shown(r.would)}`, at),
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
            onclick: () => applyOne(id, at, p.changes),
          }),
        ));
      }
    }
    if (undoFor(id) && can("recall")) parts.push(undoRow(id, undoFor(id)));
    out.replaceChildren(...parts);
  };
  const undoRow = (id, undo) =>
    el(
      "div",
      { className: "row" },
      el("button", { id: "undo", textContent: "Undo", onclick: () => undoOne(id) }),
      el("span", {
        className: "dim grow",
        textContent: `Puts back ${count(Object.keys(undo.before).length, "setting", "settings")}, as ${
          Object.keys(undo.before).length === 1 ? "it was" : "they were"
        } ${when(undo.at)}.`,
      }),
    );
  const lostNote = () =>
    el("div", {
      className: "note warn",
      id: "undoLost",
      textContent:
        "No undo for this one: the way back could not be kept. Earlier versions of the profile are still here.",
    });
  async function applyOne(id, at, changes) {
    const out = $("previewOut");
    $("apply").disabled = true;
    $("apply").textContent = "Applying…";
    const r = await applyTo(id, changes, at);
    if (r.failed) return out.replaceChildren(stopNote(`Apply failed: ${r.failed}`));
    const done = r.done;
    const parts = [el("div", {
      id: "applied",
      textContent: `Set ${count(done.set, "setting", "settings")} on ${placesSaid(at)}.` +
        (done.adjusted.length ? ` The board adjusted ${done.adjusted.length}.` : "") +
        (done.refused.length ? ` ${done.refused.length} refused.` : ""),
    })];
    if (done.adjusted.length) {
      parts.push(el(
        "details",
        { id: "appliedAdjusted" },
        el("summary", { textContent: "What the board adjusted" }),
        grouped(done.adjusted, (x) => `asked ${T.shown(x.asked)}, holds ${T.shown(x.holds)}`, at),
      ));
    }
    if (done.refused.length) {
      parts.push(
        el(
          "details",
          { open: true, id: "appliedRefused" },
          el("summary", { textContent: "What was refused" }),
          grouped(done.refused, (x) => x.why, at),
        ),
      );
    }
    if (done.undo) parts.push(undoRow(id, done.undo));
    if (done.lost) parts.push(lostNote());
    out.replaceChildren(...parts);
  }
  async function undoOne(id) {
    const out = $("previewOut");
    $("undo").disabled = true;
    const r = await undoOf(id);
    if (r.failed) return out.replaceChildren(stopNote(`Undo failed: ${r.failed}`));
    out.replaceChildren(el("div", {
      id: "undone",
      textContent: `Put back ${count(r.done.set, "setting", "settings")}.` +
        (r.done.refused.length ? ` ${r.done.refused.length} refused.` : ""),
    }));
  }

  // --- Reading again ---
  /**
   * What the board has now where a profile is, in the groups its newest version keeps. A mix is kept against
   * who is on each input now, and still remembers the people who are not on. Nothing at all read means the
   * board is not reporting, which is not the same as every setting being gone, so that is `null`.
   */
  function readAgain(id, v, at) {
    const kinds = [...new Set(Object.keys(v.values).map((n) => T.groupOf(n).kind))];
    const read = T.capture(state, KIND, at, kinds, seats(id));
    return Object.keys(read).length ? T.withRemembered(read, v.values, at, T.known(team())) : null;
  }
  /** A profile with what was read as its newest version. What was not being put back stays that way. */
  function nextVersion(doc, at, now, label, byHand = false) {
    const left = (doc.versions[0].left_out || []).filter((n) => n in now);
    return T.withVersion(doc, {
      at: new Date().toISOString(),
      ...(me ? { by: me.id } : {}),
      ...at,
      ...(label ? { label } : {}),
      // One made by changing values here says so: it is not what the board had.
      ...(byHand ? { edited: true } : {}),
      values: now,
      ...(left.length ? { left_out: left } : {}),
    });
  }
  $("again").onclick = () => {
    const at = picked($("places")), out = $("againOut"), id = sel.id;
    out.dataset.for = id;
    out.replaceChildren(dim("Reading…"));
    out.hidden = false;
    withPlaces(at, () => {
      const doc = docs.get(id)?.doc;
      // If what is kept was asked for again meanwhile, the profile is drawn afresh and this is not shown.
      if (sel.type !== "profile" || sel.id !== id || !doc || !ready(id)) return void (out.hidden = true);
      const v = doc.versions[0];
      const now = readAgain(id, v, at);
      if (!now) {
        return out.replaceChildren(
          stopNote(`Nothing read: the board reports nothing for ${placesSaid(at)} right now.`),
        );
      }
      const diff = T.differences(v.values, now, at);
      if (!diff.length) {
        return out.replaceChildren(
          el("div", {
            textContent: `Nothing differs: ${placesSaid(at)} ${
              howMany(at) > 1 ? "hold" : "holds"
            } what this profile holds.`,
          }),
        );
      }
      const label = el("input", { maxLength: 80, placeholder: "Christmas set", id: "againLabel" });
      out.replaceChildren(
        el("div", {
          id: "againSummary",
          textContent: `${count(diff.length, "setting differs", "settings differ")} on ${placesSaid(at)}.`,
        }),
        el(
          "details",
          { open: diff.length <= 40 },
          el("summary", { textContent: "Saved → on the board now" }),
          grouped(diff, (r) => `${T.shown(r.was)} → ${T.shown(r.now)}`, at),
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
              const next = nextVersion(doc, at, now, label.value.trim());
              out.hidden = true;
              await saveProfile(next);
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
    const done = await removeDoc(id);
    if (!done.ok) {
      return void ($("oneSaid").textContent = `Remove failed: ${done.message || "the hub refused it."}`);
    }
    // Its way back goes with it.
    if (docs.has(undoId(id))) removeDoc(undoId(id));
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
    drawPlan();
    // What was said about a lineup is about that lineup. Once it changes, it is gone.
    if ($("lineupOut").dataset.for !== JSON.stringify(team().queue)) {
      $("lineupOut").hidden = true;
      results.clear();
    }
    const editable = can("keep");
    $("lineupNone").hidden = rows.length > 0;
    $("lineupActs").hidden = !rows.length;
    $("compareAll").hidden = !editable;
    $("queue").replaceChildren(...rows.map((r) => {
      const where = el("div", { className: "wheres" });
      pickers(
        where,
        r.doc.versions[0],
        r,
        () => saveTeam(T.headedFor(team(), r.profile, picked(where))),
        editable,
      );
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
        where,
        el("div", { className: "dim result", textContent: results.get(r.profile) || "" }),
      );
      item.dataset.profile = r.profile;
      return item;
    }));
    const clash = (what) =>
      el("div", {
        className: "note warn",
        textContent: `More than one thing is headed for ${what}. The later one would overwrite the first.`,
      });
    $("clashes").replaceChildren(
      ...clashes.inputs.map((n) => clash(`input ${n}`)),
      ...clashes.ears.map((n) => clash(`bus ${n}`)),
      ...clashes.sections.map((s) => clash(s)),
    );
  }
  /**
   * What the last thing done for everyone came to for each profile, shown under it in the lineup. It is kept
   * here and not only on the page, because the lineup is drawn again whenever a document changes.
   */
  const results = new Map();
  function result(profile, text) {
    results.set(profile, text);
    const shown = $("queue").querySelector(`.item[data-profile="${profile}"] .result`);
    if (shown) shown.textContent = text;
  }

  $("previewAll").onclick = async () => {
    const { rows } = T.lineup(team(), profiles()), out = $("lineupOut");
    out.dataset.for = JSON.stringify(team().queue);
    $("previewAll").disabled = true;
    const plan = [];
    let held = null, changes = 0, careful = 0, refused = 0;
    for (const r of rows) {
      const tried = await tryOn(r.doc, r, r.profile);
      if (tried.failed) {
        result(r.profile, `Preview failed: ${tried.failed}`);
        continue;
      }
      const p = tried.p || { changes: [], careful: [], refused: [], same: 0, held: null };
      held ||= p.held;
      changes += p.changes.length;
      careful += p.careful.length;
      refused += p.refused.length;
      if (p.changes.length) plan.push({ ...r, changes: p.changes });
      result(
        r.profile,
        (p.changes.length
          ? `${count(p.changes.length, "setting", "settings")} would change`
          : "Already matches") +
          (p.careful.length ? `, ${p.careful.length} need care` : "") +
          (p.refused.length ? `, ${p.refused.length} cannot be set` : "") + ".",
      );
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

  // --- The lineup from a plan: who is scheduled, as profiles to put on ---
  function drawPlan() {
    const rows = planned();
    $("planRow").hidden = !rows.length;
    if (!rows.length) return void ($("planOut").hidden = true);
    const title = plan.get("plan/next/title"), starts = plan.get("plan/next/starts");
    const on = rows.filter((r) => String(r.status).toLowerCase() !== "declined").length;
    $("planSaid").textContent = `${
      [title, starts ? when(starts) : ""].filter(Boolean).join(", ") || "The plan"
    }: ${count(on, "position", "positions")} filled.`;
    $("fromPlan").hidden = !can("keep");
    // What the plan would make of a lineup is about that lineup. Once it changes, it is out of date.
    if ($("planOut").dataset.for !== JSON.stringify(team().queue)) $("planOut").hidden = true;
  }
  const WHY = {
    declined: () => "declined",
    nobody: (r) =>
      `nobody here is ${r.name}. Name a person the same, or say who they are on that person's page.`,
    "no-part": (r) =>
      `no part stands for ${r.position}. Name a part the same, or add the position on a part's page.`,
    "no-profile": (r) =>
      `${T.personName(team(), r.person)} has no profile for ${T.partName(team(), r.part)}.`,
  };
  $("fromPlan").onclick = () => {
    const out = $("planOut"), all = profiles();
    const filled = T.fromPlan(team(), all, planned());
    const name = (id) => all.find((p) => p.id === id)?.doc.name || "";
    const hits = filled.rows.filter((r) => r.profile).length;
    const parts = [
      el("div", {
        id: "planSummary",
        textContent: `The plan has ${count(filled.rows.length, "position", "positions")}. ${
          hits === filled.rows.length ? "Each has" : `${hits} ${hits === 1 ? "has" : "have"}`
        } a profile to put on.`,
      }),
      el(
        "div",
        { className: "planned", id: "planRows" },
        ...filled.rows.map((r) =>
          el(
            "div",
            { className: r.profile ? "" : "miss" },
            el("b", { textContent: `${r.name}, ${r.position}` }),
            el("div", {
              textContent: r.profile
                ? `${name(r.profile)} (${
                  [T.personName(team(), r.person), T.partName(team(), r.part)].join(", ")
                })`
                : `Not put on: ${WHY[r.why](r)}`,
            }),
          )
        ),
      ),
    ];
    if (filled.off.length) {
      parts.push(el("div", {
        className: "dim",
        id: "planOff",
        textContent: `Not on the plan, so taken off: ${listed(filled.off.map(name))}.`,
      }));
    }
    const changes = filled.on.length + filled.off.length;
    parts.push(
      changes
        ? el(
          "div",
          { className: "row" },
          el("button", {
            className: "main",
            id: "usePlan",
            textContent: "Use this lineup",
            onclick: () => {
              out.hidden = true;
              saveTeam(filled.team);
            },
          }),
          el("span", {
            className: "dim grow",
            textContent: "Changes who is on. Nothing is sent to the board.",
          }),
        )
        : el("div", { className: "dim", id: "planSame", textContent: "The lineup is already this." }),
    );
    out.replaceChildren(...parts);
    out.dataset.for = JSON.stringify(team().queue);
    out.hidden = false;
  };

  // --- Keeping everyone who is on: what the board has now, against what is saved ---
  $("compareAll").onclick = async () => {
    const out = $("lineupOut");
    const queue = JSON.stringify(team().queue);
    const all = (lists) => [...new Set(lists.flat())].sort((a, b) => a - b);
    out.replaceChildren(dim("Reading…"));
    out.dataset.for = queue;
    out.hidden = false;
    // Comparing needs every setting each profile keeps, so those are had first.
    const whole = await ensure(T.lineup(team(), profiles()).rows.map((r) => r.profile));
    if (JSON.stringify(team().queue) !== queue) return;
    if (!whole) {
      return out.replaceChildren(
        stopNote(
          "Compare failed: the hub did not send every profile's settings. Check the connection, then try again.",
        ),
      );
    }
    const { rows } = T.lineup(team(), profiles());
    const everywhere = {
      inputs: all(rows.map((r) => r.inputs)),
      ears: all(rows.map((r) => r.ears)),
      sections: [...new Set(rows.flatMap((r) => r.sections.map(sectionId)))].map(sectionOf),
    };
    withPlaces(everywhere, () => {
      if (JSON.stringify(team().queue) !== queue) return;
      const differ = [];
      let silent = 0;
      for (const r of rows) {
        const at = { inputs: r.inputs, ears: r.ears, sections: r.sections }, v = r.doc.versions[0];
        const now = readAgain(r.profile, v, at);
        const n = now ? T.differences(v.values, now, at).length : 0;
        if (!now) silent++;
        else if (n) differ.push({ profile: r.profile, at, now });
        result(
          r.profile,
          !now
            ? "Nothing read: the board reports nothing there right now."
            : n
            ? `${count(n, "setting differs", "settings differ")} from what is saved.`
            : "The board has it as saved.",
        );
      }
      const parts = [el("div", {
        id: "compareSummary",
        textContent: differ.length
          ? `${differ.length} of ${count(rows.length, "profile", "profiles")} ${
            differ.length === 1 ? "differs" : "differ"
          } from what is saved. Open one and compare to see what.`
          : silent
          ? "Nothing to save."
          : "Nothing differs: the board has everyone who is on as they are saved.",
      })];
      if (differ.length) {
        const label = el("input", { maxLength: 80, placeholder: "Christmas set", id: "allLabel" });
        parts.push(
          el("label", { className: "field" }, "Label, to tell these versions from the others", label),
          el(
            "div",
            { className: "row" },
            el("button", {
              className: "main",
              id: "saveAll",
              textContent: `Save ${count(differ.length, "new version", "new versions")}`,
              onclick: () => saveAll(differ, label.value.trim()),
            }),
          ),
        );
      }
      out.replaceChildren(...parts);
    });
  };
  async function saveAll(differ, label) {
    $("saveAll").disabled = true;
    let saved = 0;
    for (const d of differ) {
      const doc = docs.get(d.profile)?.doc;
      if (!doc) continue;
      const next = nextVersion(doc, d.at, d.now, label);
      const done = await saveDoc(d.profile, next);
      if (done.ok) saved++;
      result(
        d.profile,
        done.ok ? "Saved as a new version." : `Save failed: ${done.message || "the hub refused it."}`,
      );
    }
    // Drawn again, so a profile that is open shows its new version. What was compared before is out of date.
    $("previewOut").hidden = true;
    $("againOut").hidden = true;
    draw();
    $("lineupOut").replaceChildren(el("div", {
      id: "allSaved",
      textContent: `Saved ${count(saved, "new version", "new versions")}.` +
        (saved < differ.length ? ` ${differ.length - saved} not saved.` : ""),
    }));
    $("lineupOut").hidden = false;
  }

  async function applyAll(plan) {
    const out = $("lineupOut");
    $("applyAll").disabled = true;
    let set = 0, refused = 0;
    const undoable = [];
    for (const [i, r] of plan.entries()) {
      $("applyAll").textContent = `Applying ${i + 1} of ${plan.length}…`;
      const done = await applyTo(r.profile, r.changes, r);
      if (done.failed) {
        result(r.profile, `Apply failed: ${done.failed}`);
        continue;
      }
      set += done.done.set;
      refused += done.done.refused.length;
      if (done.done.undo) undoable.push(r.profile);
      result(
        r.profile,
        `Set ${count(done.done.set, "setting", "settings")}` +
          (done.done.refused.length ? `, ${done.done.refused.length} refused.` : ".") +
          (done.done.lost ? " No undo: the way back could not be kept." : ""),
      );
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
              // The last one applied is put back first, so a value two of them set ends as it began.
              for (const id of [...undoable].reverse()) back += (await undoOf(id)).done?.set || 0;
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
      // Anything asked for by name over a link that has since dropped is not coming.
      for (const [r, answered] of loads) {
        loads.delete(r);
        answered({ ok: false });
      }
      reload();
    }
    if (m.type === "hello" || m.type === "plugins") {
      plugins = m.plugins || [];
      const first = !device || !board();
      if (first) device = boards()[0]?.id || "";
      // A plan given to this screen later is asked for then.
      const planNow = planDevice();
      if (device && (first || planNow !== planAsked)) watch(watching, first || wide);
      planAsked = planNow;
      if (m.type === "hello" || first) draw();
    }
    if (m.type === "state" && m.plugin && m.plugin === planDevice()) {
      const was = JSON.stringify([...plan]);
      if (m.full) plan.clear();
      for (const [k, v] of Object.entries(m.values)) plan.set(k, v);
      // Who is scheduled is shown on the lineup, and on whichever part or person is open. Every watch is
      // answered with the plan again, so it is drawn only when it says something new.
      const changed = JSON.stringify([...plan]) !== was;
      if (changed && !["INPUT", "SELECT"].includes(document.activeElement?.tagName)) draw();
    }
    if (m.type === "state" && m.plugin === device) {
      if (m.full) state.clear();
      for (const [k, v] of Object.entries(m.values)) state.set(k, v);
      if (m.full) {
        owed = Math.max(0, owed - 1);
        // Asked for every other section, this is what the board has. Anything that lists them is drawn again.
        if (wide && owed === 0) {
          const found = sectionsIn(state);
          const changed = !same(found, boardSections);
          boardSections = found;
          learned = true;
          if (changed) sel.type === "make" ? drawMakePicks() : draw();
        }
        relabel();
        if (owed === 0 && awaiting) {
          const then = awaiting;
          awaiting = null;
          then();
        }
      }
    }
    if (m.type === "docs" && loads.has(m.ref)) {
      const answered = loads.get(m.ref);
      loads.delete(m.ref);
      answered(m);
    } else if (m.type === "docs" && m.ok && m.names) {
      loadNamed((m.docs || []).map((d) => d.id));
    }
    if (m.type === "doc") {
      // A document as this page last changed it is newer than an echo of an earlier save still on its way.
      if (sending.has(m.id)) return;
      since.add(m.id);
      heard(m.id, m.gone ? null : m.doc, m.write);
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
