// The screens a hub shows, who may use each, and the phones connected through them.
//
// A screen never talks to a driver. It talks to the hub, and the hub decides what it is told and what
// it may ask for: only the connections a superuser approved for that screen, and then only as far as
// the signed-in person's roles go.

import type { Ability, Note, ScreenManifest, Value, Values } from "../contract/mod.ts";
import { Access, AGENT, ANY, DOCUMENTS } from "./access.ts";
import { Documents, MAX_DOCS } from "./documents.ts";
import type { Accounts, Person } from "./accounts.ts";
import type { Approvals } from "./approvals.ts";
import type { Capabilities } from "./capabilities.ts";
import type { Devices } from "./devices.ts";
import type { Source } from "./source.ts";
import { type Log, type LogEntry, newId } from "./log.ts";
import { type MeterHistory, STEPS } from "./meter_history.ts";
import { Reach } from "./reach.ts";
import { OPEN, type Socket, upgrade } from "./serve.ts";
import type { Talks, Tell } from "./talk.ts";
import { names, readWatch, type Watch, watches } from "./watching.ts";

export interface Screen {
  manifest: ScreenManifest;
  dir: string;
}

interface Connection {
  socket: Socket;
  screen: ScreenManifest;
  person: Person;
  access: Access;
  /** What the screen has said it is showing, by device. Absent: it is sent everything its person may see. */
  watch?: Map<string, Watch>;
  /** The same text for any two connections that are watching the same things. */
  watchId: string;
  /** How this connection hears what happens in its person's conversation with the agent. */
  hears?: Tell;
}

const capabilityOf = (key: string) => key.slice(0, key.indexOf("/"));
/** The most values one act may set. More than this is done in parts, which also lets a screen show how far it is. */
const SET_MANY_MOST = 1000;
/** The most pictures a screen is handed for one asking. It asks again for more. */
const PICTURES_AT_ONCE = 128;
/** The most summaries of meters sent in one answer, and the longest stretch of time one answer covers. */
const SUMMARIES_AT_ONCE = 500, HISTORY_SPAN_MS = 36 * 86_400_000;

const tell = (ws: Socket, m: unknown) => {
  if (ws.readyState === OPEN) ws.send(JSON.stringify(m));
};

export class Screens {
  /** Screens, by id. */
  readonly all = new Map<string, Screen>();
  /** The conversations people have with the agent. Given once the agent's engine exists. */
  talks?: Talks;
  /** What the hub keeps of what meters read: a short summary of each half minute one was playing. */
  metersKept?: MeterHistory;
  #connections = new Set<Connection>();

  constructor(
    private deps: {
      accounts: Accounts;
      approvals: Approvals;
      capabilities: Capabilities;
      devices: Devices;
      /** Where a screen's documents are kept. */
      documents: Documents;
      log: Log;
    },
  ) {
    const { devices, approvals } = deps;
    // Pass a driver's news on to the screens that may hear it. People who may read the same things are
    // told the same thing, so it is worked out and put into words once for all of them, not once each.
    devices.onChange((host, values) => {
      const said = new Map<string, string | null>();
      for (const c of this.#connections) {
        if (!approvals.allowed(c.screen.id, host.id)) continue;
        // A screen that said what it is showing hears about that, and about nothing else.
        const watch = c.watch?.get(host.id);
        if (c.watch && !watch) continue;
        const same = watch ? `${c.access.readsAs}\n${c.watchId}` : c.access.readsAs;
        let text = said.get(same);
        if (text === undefined) {
          const mine = this.#only(c, values, watch);
          text = Object.keys(mine).length
            ? JSON.stringify({ type: "state", plugin: host.id, full: false, values: mine })
            : null;
          said.set(same, text);
        }
        if (text && c.socket.readyState === OPEN) c.socket.send(text);
      }
    });
    // A device's meters go to the screens that have said they are showing them, and to no one else. They
    // are held to what a person may read like any value. Nothing here is kept or logged.
    devices.onMeters((host, values) => {
      const said = new Map<string, string | null>();
      for (const c of this.#connections) {
        const watch = c.watch?.get(host.id);
        if (!watch || !approvals.allowed(c.screen.id, host.id)) continue;
        const same = `${c.access.readsAs}\n${c.watchId}`;
        let text = said.get(same);
        if (text === undefined) {
          const mine: Record<string, number> = {};
          for (const [key, reading] of Object.entries(values)) {
            if (names(watch, key) && c.access.canRead(key)) mine[key] = reading;
          }
          text = Object.keys(mine).length
            ? JSON.stringify({ type: "meters", plugin: host.id, values: mine })
            : null;
          said.set(same, text);
        }
        if (text && c.socket.readyState === OPEN) c.socket.send(text);
      }
    });
    devices.onHealth(() => this.tellPlugins());
    // Screens that were shown the old one start again and are shown the new one.
    devices.onReplaced((id) => {
      this.#whole.delete(id);
      for (const s of this.all.values()) {
        if (approvals.allowed(s.manifest.id, id)) this.dropScreen(s.manifest.id);
      }
    });
  }

  manifests(): ScreenManifest[] {
    return [...this.all.values()].map((s) => s.manifest);
  }

  // --- Who may do what ---

  /** The abilities of one screen that this person's roles switch on. A superuser has them all. */
  granted(person: Person, screen: ScreenManifest): Ability[] {
    const { accounts } = this.deps;
    if (accounts.isSuperuser(person)) return screen.abilities;
    const ids = new Set(
      accounts.roles().filter((r) => person.roles.includes(r.id)).flatMap((r) => r.grants[screen.id] ?? []),
    );
    return screen.abilities.filter((a) => ids.has(a.id));
  }
  accessFor(person: Person, screen: ScreenManifest): Access {
    return new Access(screen, this.granted(person, screen), person, this.deps.accounts.isSuperuser(person));
  }
  /** Everything a person may see and change, across all their screens at once. For someone with no screen in front of them. */
  reachOf(person: Person): Reach {
    return new Reach(
      this.manifests().map((screen) => ({ screen, access: this.accessFor(person, screen) })),
      this.deps.approvals,
      () => this.deps.devices.sources(),
    );
  }
  /** The screens a person has anything to do on. */
  of(person: Person): ScreenManifest[] {
    return this.manifests().filter((m) => this.granted(person, m).length > 0);
  }
  /** Where a person lands when they open the hub. */
  homeFor(person: Person): string | undefined {
    const { accounts, approvals } = this.deps;
    // A screen that opens beside others is somewhere to go only when there is nowhere else.
    const mine = this.of(person).sort((a, b) => Number(a.opens === "beside") - Number(b.opens === "beside"))
      .map((m) => m.id);
    const wanted = accounts.roles().filter((r) => person.roles.includes(r.id) && r.home).map((r) => r.home!);
    // A role's home screen first. Failing that, a screen that has been given something to show.
    return wanted.find((id) => mine.includes(id)) ?? mine.find((id) => approvals.of(id).length > 0) ??
      (accounts.isSuperuser(person) ? undefined : mine[0]);
  }
  abilityExists(plugin: string, ability: string): boolean {
    return !!this.all.get(plugin)?.manifest.abilities.some((a) => a.id === ability);
  }

  // --- Which connections a screen has ---

  /** The connections a screen could be approved for: drivers with a kind of device the screen works with. */
  eligible(screen: ScreenManifest): Source[] {
    return [...this.deps.devices.sources()].filter((h) =>
      Object.keys(h.capabilities).some((cap) => cap in screen.uses || ANY in screen.uses)
    );
  }
  /** The screens that could be given a device of these kinds. */
  fits(kinds: string[]): ScreenManifest[] {
    return this.manifests().filter((m) => ANY in m.uses || kinds.some((k) => k in m.uses));
  }
  /** The screens a superuser approved for a driver. */
  using(driver: string): ScreenManifest[] {
    return this.manifests().filter((m) => this.deps.approvals.allowed(m.id, driver));
  }

  // A screen reaches a connection only when a superuser approved that screen for it, and then only as far as
  // this person's roles go.
  #visible(c: Connection): Source[] {
    return [...this.deps.devices.sources()].filter((h) =>
      this.deps.approvals.allowed(c.screen.id, h.id) &&
      Object.keys(h.capabilities).some((cap) => c.access.sees(cap))
    );
  }
  /** The definitions of the kinds of device a screen can see, so it can draw values it was not written for. */
  #definitionsFor(c: Connection) {
    const visible = this.#visible(c);
    return Object.fromEntries(
      this.deps.capabilities.list().filter((d) =>
        visible.some((h) => d.capability in h.capabilities) && c.access.sees(d.capability)
      ).map((d) => [
        d.capability,
        { title: d.title, values: d.values, ...(d.meters?.length ? { meters: d.meters } : {}) },
      ]),
    );
  }
  /** A driver as a screen, or the hub's own pages, are told about it. */
  describe(h: Source, c?: Connection) {
    const heard = (h.metersHeard?.() ?? []).filter((key) => !c || c.access.canRead(key));
    // What the driver says about its values, as far as it is about values this screen may read: a note is
    // handed over only when it is the note for one of them. It is for showing to people, as the driver's
    // author's words.
    const said = h.notes?.all.length ? this.#notesFor(h, c) : [];
    return {
      id: h.id,
      name: h.name,
      capabilities: c
        ? Object.fromEntries(Object.entries(h.capabilities).filter(([cap]) => c.access.sees(cap)))
        : h.capabilities,
      mode: h.mode,
      status: h.status,
      health: h.health,
      // The meters it sends under names it chose itself. A screen can work out every other meter from the
      // definitions and what the device declared, and could not know of these.
      ...(heard.length ? { meters: heard } : {}),
      ...(said.length ? { notes: said } : {}),
    };
  }
  /** The notes a screen is given for one device: each that is the note for a value the screen may read. */
  #notesFor(h: Source, c?: Connection): Note[] {
    const notes = h.notes!;
    // The hub's own pages ask for a device many times over and do not show its notes: they are not sent.
    if (!c) return [];
    const fits = new Set<Note>();
    for (const key of h.state.keys()) {
      const note = notes.for(key);
      if (note && !fits.has(note) && c.access.canRead(key)) fits.add(note);
    }
    return notes.all.filter((n) => fits.has(n));
  }
  #only(c: Connection, values: Values, watch?: Watch): Values {
    return Object.fromEntries(
      Object.entries(values).filter(([k]) => (!watch || watches(watch, k)) && c.access.canRead(k)),
    );
  }

  /**
   * A screen says which values it is showing. It is sent what each device holds of those now, as the
   * whole of what it will be told about that device, and from here on only changes to those. Asking for
   * something that is not this person's to see gets nothing: a watch narrows, and never widens.
   */
  #watch(c: Connection, given: unknown): void {
    const read = readWatch(given);
    if (!read) return;
    c.watch = read.watch;
    c.watchId = read.id;
    for (const h of this.#visible(c)) {
      const watch = c.watch.get(h.id);
      if (!watch) continue;
      if (watch.all) {
        if (c.socket.readyState === OPEN) c.socket.send(this.#everything(c, h));
        continue;
      }
      const values: Values = {};
      // A value asked for by name is looked up. Only a name with a star in it means going through them all.
      for (const key of watch.exact) {
        const value = h.state.get(key);
        if (value !== undefined && c.access.canRead(key)) values[key] = value;
      }
      if (watch.patterns.length) {
        for (const [key, value] of h.state) {
          if (!(key in values) && watches(watch, key) && c.access.canRead(key)) values[key] = value;
        }
      }
      tell(c.socket, { type: "state", plugin: h.id, full: true, values });
    }
  }
  /**
   * Everything a device holds that one person may see, as the message a screen is sent when it connects.
   * A large device holds tens of thousands of values, and going through them for every phone is what
   * made fifty phones connecting at once hold everything up. So it is kept for as long as the device has
   * not changed, and shared by everyone who may read the same things.
   */
  #whole = new Map<string, { rev: number; by: Map<string, string> }>();
  #everything(c: Connection, h: Source): string {
    let held = this.#whole.get(h.id);
    if (!held || held.rev !== h.rev || held.by.size > 64) {
      this.#whole.set(h.id, held = { rev: h.rev, by: new Map() });
    }
    let text = held.by.get(c.access.readsAs);
    if (text === undefined) {
      const values: Values = {};
      for (const [key, value] of h.state) if (c.access.canRead(key)) values[key] = value;
      text = JSON.stringify({ type: "state", plugin: h.id, full: true, values });
      held.by.set(c.access.readsAs, text);
    }
    return text;
  }
  /** The log as one person may see it through one screen: entries about values and drivers they can already see. */
  #logFor(c: Connection, entries: LogEntry[]): LogEntry[] {
    if (this.deps.accounts.isSuperuser(c.person)) return entries;
    const mine = new Set(this.#visible(c).map((h) => h.id));
    return entries.filter((e) => {
      const subject = e.subject ?? "";
      const colon = subject.indexOf(":");
      if (colon > 0) return mine.has(subject.slice(0, colon)) && c.access.canRead(subject.slice(colon + 1));
      return mine.has(subject) && e.type.startsWith("skillfully.plugin.");
    });
  }

  // --- Closing connections, so the next one is opened under what is true now, or not at all ---

  drop(personId: string): void {
    for (const c of this.#connections) if (c.person.id === personId) c.socket.close(4403, "access changed");
  }
  dropScreen(screenId: string): void {
    for (const c of this.#connections) if (c.screen.id === screenId) c.socket.close(4403, "access changed");
  }
  dropEveryone(): void {
    for (const c of this.#connections) c.socket.close(4403, "access changed");
  }
  closeAll(): void {
    for (const c of this.#connections) c.socket.close();
  }

  /** Tell every connected screen which drivers it has and how they are. */
  tellPlugins(): void {
    for (const c of this.#connections) {
      tell(c.socket, { type: "plugins", plugins: this.#visible(c).map((h) => this.describe(h, c)) });
    }
  }

  /** Open a screen's connection for a signed-in person. The hub's shell page opens it on the screen's behalf. */
  connect(req: Request, me: Person, screen: ScreenManifest): Response {
    const access = this.accessFor(me, screen);
    if (access.empty) return new Response("this screen is not one of yours", { status: 403 });
    const { socket, response } = upgrade(req);
    // A screen that asks for what it shows is sent no values until it has asked.
    const c: Connection = {
      socket,
      screen,
      person: me,
      access,
      watch: screen.values === "asked" ? new Map() : undefined,
      watchId: "[]",
    };
    socket.onopen = () => {
      this.#connections.add(c);
      const mine = this.#visible(c);
      tell(socket, {
        type: "hello",
        screen: screen.id,
        // Which version of the screen the hub has now. A page showing an older one loads this one.
        version: screen.version,
        me: { id: me.id, name: me.name, slots: me.slots },
        abilities: access.abilities,
        reach: access.reach(),
        plugins: mine.map((h) => this.describe(h, c)),
        capabilities: this.#definitionsFor(c),
        // A screen that may talk to the agent is told its name and whether it can answer now.
        ...(access.sees(AGENT) ? { agent: this.talks?.about(me.id) ?? null } : {}),
      });
      if (!c.watch) { for (const h of mine) socket.send(this.#everything(c, h)); }
    };
    socket.onclose = () => this.#connections.delete(c);
    socket.onmessage = (e) => {
      if (typeof e.data === "string" && e.data.length < 100_000) this.#onMessage(c, e.data);
    };
    return response;
  }

  /**
   * What a screen asks about its documents. A screen that did not say it uses documents, or a person none
   * of whose abilities reach them, is told so and given nothing. Whatever the screen sends, a document is
   * changed only by someone allowed to change that document, and the change is on the record with who made
   * it. Never what was in it.
   *
   * A screen that keeps many need not be sent them all. It can ask for their names alone, and for some of
   * them by name. Either way it is given what this person may read and nothing else, and a name this person
   * may not read looks exactly like a name nothing is kept under.
   */
  async #documents(
    c: Connection,
    m: { type?: string; id?: unknown; doc?: unknown; ref?: unknown; names?: unknown; ids?: unknown },
    via: string,
  ): Promise<void> {
    const { documents, log } = this.deps;
    const ref = m.ref ?? null;
    const mayWrite = (id: string) => c.access.canWrite(`${DOCUMENTS}/${id}`);
    if (m.type === "docs") {
      if (!c.access.sees(DOCUMENTS)) return tell(c.socket, { type: "docs", ref, ok: false, docs: [] });
      const readable = (await documents.names(c.screen.id)).filter((id) =>
        c.access.canRead(`${DOCUMENTS}/${id}`)
      );
      const whole = async (ids: string[]) => {
        const docs = [];
        for (const id of ids) {
          const doc = await documents.get(c.screen.id, id);
          if (doc) docs.push({ id, doc, write: mayWrite(id) });
        }
        return docs;
      };
      // Whether this person could make a new one: asked of a name nothing has yet.
      const create = mayWrite("new");
      if (m.ids !== undefined) {
        const ids = m.ids;
        if (!Array.isArray(ids) || ids.length > MAX_DOCS || !ids.every((id) => typeof id === "string")) {
          return tell(c.socket, {
            type: "docs",
            ref,
            ok: false,
            docs: [],
            message: `Could not read those documents: ids is a list of at most ${MAX_DOCS} names.`,
          });
        }
        const asked = new Set<string>(ids);
        const docs = await whole(readable.filter((id) => asked.has(id)));
        return tell(c.socket, { type: "docs", ref, ok: true, ids: [...asked], docs, create });
      }
      if (m.names === true) {
        const docs = readable.map((id) => ({ id, write: mayWrite(id) }));
        tell(c.socket, { type: "docs", ref, ok: true, names: true, docs, create });
      } else {
        tell(c.socket, { type: "docs", ref, ok: true, docs: await whole(readable), create });
      }
      // Anything waiting on this person's yes for this screen is shown again, to a screen opened since.
      for (const [id, doc] of this.#proposed.get(c.person.id)?.get(c.screen.id) ?? []) {
        tell(c.socket, { type: "doc-proposed", id, doc });
      }
      return;
    }
    const id = typeof m.id === "string" ? m.id : "";
    const refuse = (message: string) => tell(c.socket, { type: "doc-ack", ref, id, ok: false, message });
    const problem = Documents.problem(c.screen.id, m.id, m.type === "doc-put" ? m.doc : undefined);
    if (problem) return refuse(problem);
    if (!mayWrite(id)) {
      log.append({
        type: "skillfully.document.refused",
        source: "core",
        subject: `${c.screen.id}:${id}`,
        actor: c.person.id,
        via,
      });
      return refuse(`Permission denied: cannot change ${id} in ${c.screen.name}.`);
    }
    try {
      if (m.type === "doc-put") await documents.put(c.screen.id, id, m.doc as Record<string, unknown>);
      else await documents.remove(c.screen.id, id);
    } catch (err) {
      return refuse(String((err as Error).message).slice(0, 200));
    }
    log.append({
      type: m.type === "doc-put" ? "skillfully.document.saved" : "skillfully.document.removed",
      source: "core",
      subject: `${c.screen.id}:${id}`,
      actor: c.person.id,
      via,
    });
    tell(c.socket, { type: "doc-ack", ref, id, ok: true });
    this.#toldDocument(c.screen.id, id, m.type === "doc-put" ? m.doc as Record<string, unknown> : null);
  }

  /**
   * Everyone looking at a screen who may read one of its documents is told about it, and only it: what
   * changed, not everything the screen keeps. It is put into words once for those who may change it and
   * once for those who may not.
   */
  #toldDocument(screen: string, id: string, doc: Record<string, unknown> | null): void {
    const said = new Map<boolean, string>();
    for (const other of this.#connections) {
      if (other.screen.id !== screen || !other.access.canRead(`${DOCUMENTS}/${id}`)) continue;
      const write = other.access.canWrite(`${DOCUMENTS}/${id}`);
      let text = said.get(write);
      if (text === undefined) {
        text = JSON.stringify(doc ? { type: "doc", id, doc, write } : { type: "doc", id, gone: true });
        said.set(write, text);
      }
      if (other.socket.readyState === OPEN) other.socket.send(text);
    }
  }

  /** The per-person slots the abilities of the hub's screens refer to, such as the one for whose mix is whose. */
  slotNames(): string[] {
    const names = new Set<string>();
    for (const m of this.manifests()) {
      for (const a of m.abilities) {
        for (const allowed of Object.values(a.allows)) {
          if (typeof allowed === "string") continue;
          for (const key of allowed.keys) {
            for (const x of key.matchAll(/\{([a-z][a-z0-9]*)\}/g)) names.add(x[1]);
          }
        }
      }
    }
    return [...names].sort();
  }

  /** Does this person have this screen open somewhere right now? */
  isAt(person: string, screen: string): boolean {
    for (const c of this.#connections) {
      if (c.person.id === person && c.screen.id === screen && c.socket.readyState === OPEN) {
        return true;
      }
    }
    return false;
  }

  /** Every document a screen keeps. Who may read which is for whoever asks to decide. */
  listDocuments(screen: string): Promise<{ id: string; doc: Record<string, unknown> }[]> {
    return this.deps.documents.list(screen);
  }

  /**
   * Keep a document for a screen on someone's behalf who is not at it: the agent, after a person's yes.
   * Whether they may is decided before this is called. It is written down and told like any other save.
   */
  async saveDocument(
    screen: string,
    id: string,
    doc: Record<string, unknown>,
    by: { actor: string; via: string; traceid?: string },
  ): Promise<void> {
    await this.deps.documents.put(screen, id, doc);
    this.deps.log.append({
      type: "skillfully.document.saved",
      source: "core",
      subject: `${screen}:${id}`,
      actor: by.actor,
      via: by.via,
      ...(by.traceid ? { traceid: by.traceid } : {}),
    });
    this.#toldDocument(screen, id, doc);
  }

  /** Documents that have been put to a person for a yes or a no and are not yet kept: person, then screen, then name. */
  #proposed = new Map<string, Map<string, Map<string, Record<string, unknown>>>>();

  /**
   * Show one person a document as it would be kept, on the screen it is for, before they say yes or no.
   * `doc` null takes it away again: `saved` says whether that is because it has now been kept. Only that
   * person is shown it, wherever they have that screen open, and only for as long as the question is.
   */
  propose(
    person: string,
    screen: string,
    id: string,
    doc: Record<string, unknown> | null,
    saved = false,
  ): void {
    const mine = this.#proposed.get(person) ?? new Map();
    const there = mine.get(screen) ?? new Map();
    if (doc) there.set(id, doc);
    else there.delete(id);
    there.size ? mine.set(screen, there) : mine.delete(screen);
    mine.size ? this.#proposed.set(person, mine) : this.#proposed.delete(person);
    const text = JSON.stringify(
      doc ? { type: "doc-proposed", id, doc } : { type: "doc-proposed", id, gone: true, saved },
    );
    for (const c of this.#connections) {
      if (c.person.id === person && c.screen.id === screen && c.socket.readyState === OPEN) {
        c.socket.send(text);
      }
    }
  }

  /**
   * Many values asked for as one act, or asked about first. Each value is held to the same checks as one
   * asked for by itself: the screen was given this device, the person may set that value, and the device
   * has it. What passes goes to the device together, under one trace in the log, and the answer says what
   * each value was before, which is what putting them back needs.
   *
   * Asked about first (`try`), nothing is sent. The answer is what each value holds now and what it would
   * become, which of them could not be set and why, and which the kind of device says need care.
   */
  async #setMany(
    c: Connection,
    m: { plugin: string; values: unknown; try: boolean; ref: unknown },
    via: string,
  ): Promise<void> {
    const { devices, approvals, log, capabilities } = this.deps;
    const answer = (more: Record<string, unknown>) =>
      tell(c.socket, {
        type: "ack-many",
        ref: m.ref ?? null,
        plugin: m.plugin,
        ...(m.try ? { tried: true } : {}),
        ...more,
      });
    const asked = m.values && typeof m.values === "object" && !Array.isArray(m.values)
      ? Object.entries(m.values as Record<string, unknown>)
      : [];
    if (!asked.length || asked.length > SET_MANY_MOST) {
      return answer({
        ok: false,
        error: { code: "invalid", message: `Between 1 and ${SET_MANY_MOST} values can be set at once.` },
      });
    }
    const host = devices.source(m.plugin);
    const given = !!host && approvals.allowed(c.screen.id, host.id);
    const may = (key: string) => given && c.access.canWrite(key) && capabilityOf(key) in host!.capabilities;
    const denied = (key: string) => ({
      ok: false as const,
      error: {
        code: "not_allowed",
        message: `Permission denied: cannot set ${key} on ${m.plugin} from ${c.screen.name}.`,
      },
    });
    // What a value holds is only told to someone who may read it, even when they may set it.
    const seen = (key: string) => (c.access.canRead(key) ? host!.state.get(key) ?? null : undefined);
    const values: Record<string, unknown> = {};

    if (m.try) {
      for (const [key, value] of asked) {
        if (!may(key)) {
          values[key] = denied(key);
          continue;
        }
        const problem = capabilities.writeProblem(host!.capabilities, key, value as Value);
        const caution = capabilities.resolve(host!.capabilities, key)?.def.caution;
        const now = seen(key);
        values[key] = problem ? { ok: false, error: problem } : {
          ok: true,
          would: value,
          ...(now !== undefined ? { now, changes: now !== value } : {}),
          ...(caution ? { caution } : {}),
        };
      }
      // Whether anything could be sent at all is said once, apart from what each value would become.
      const held = host?.mode === "listen"
        ? { code: "listen_mode", message: `${m.plugin} is in Listen mode, so nothing would be sent to it.` }
        : host && host.status !== "running"
        ? { code: "plugin_down", message: `${m.plugin} is not running.` }
        : undefined;
      return answer({ ok: true, ...(held ? { held } : {}), values });
    }

    const traceid = newId();
    const sent: Promise<void>[] = [];
    // One trip to the disk for everything refused, and one message to the device for everything asked:
    // values asked for in the same moment go to it together.
    log.batch(() => {
      for (const [key, value] of asked) {
        if (!may(key)) {
          const no = denied(key);
          log.append({
            type: "skillfully.command.rejected",
            source: "core",
            subject: `${m.plugin}:${key}`,
            actor: c.person.id,
            via,
            traceid,
            data: { key, requested: value ?? null, code: no.error.code, message: no.error.message },
          });
          values[key] = no;
          continue;
        }
        const before = seen(key);
        sent.push(
          host!.set(key, value as Value, { actor: c.person.id, via, traceid }).then((outcome) => {
            values[key] = outcome.ok && !outcome.superseded && before !== undefined
              ? { ...outcome, before }
              : outcome;
          }),
        );
      }
    });
    await Promise.all(sent);
    // In the order they were asked for.
    answer({ ok: true, traceid, values: Object.fromEntries(asked.map(([key]) => [key, values[key]])) });
  }

  async #onMessage(c: Connection, raw: string): Promise<void> {
    const { devices, approvals, log } = this.deps;
    let m: {
      type?: string;
      id?: unknown;
      doc?: unknown;
      plugin?: unknown;
      key?: unknown;
      value?: unknown;
      ref?: unknown;
      limit?: unknown;
      traceid?: unknown;
      keys?: unknown;
      images?: unknown;
      since?: unknown;
      until?: unknown;
      meter?: unknown;
      every?: unknown;
      do?: unknown;
      input?: unknown;
      values?: unknown;
      try?: unknown;
    };
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.type === "watch") return this.#watch(c, m.keys);
    const via = `screen/${c.screen.id}`;
    // Talking to the agent, for a person whose abilities on this screen include it.
    if (m.type === "agent") {
      if (!c.access.sees(AGENT) || !this.talks) return;
      c.hears ??= (event) => {
        if (c.socket.readyState !== OPEN) return false;
        c.socket.send(JSON.stringify({ type: "agent", event }));
        return true;
      };
      // Having it do things is a further ability, and a screen must have said it goes that far.
      return this.talks.handle({ person: c.person, via, act: c.access.canWrite(`${AGENT}/act`) }, m, c.hears);
    }
    // A screen's documents: given to whoever may read them, changed only by whoever may write that one.
    if (m.type === "docs" || m.type === "doc-put" || m.type === "doc-remove") {
      return await this.#documents(c, m, via);
    }
    // The pictures a device's driver ships for what its values can be: an icon by its number. A screen asks
    // for the ones it is about to show, by the path its notes give, and is handed only pictures that the
    // notes it was given name. So nothing is learned here that it was not already told of.
    if (m.type === "pictures" && typeof m.plugin === "string") {
      const host = this.#visible(c).find((h) => h.id === m.plugin);
      const asked = Array.isArray(m.images)
        ? m.images.filter((p): p is string => typeof p === "string").slice(0, PICTURES_AT_ONCE)
        : [];
      const named = new Set(
        host?.notes?.pictures
          ? this.#notesFor(host, c).flatMap((n) => (n.choices ?? []).flatMap((ch) => ch.image ?? []))
          : [],
      );
      const pictures: Record<string, string> = {};
      for (const path of asked) {
        const shown = named.has(path) ? host!.notes!.picture(path) : undefined;
        if (shown) pictures[path] = shown;
      }
      return tell(c.socket, { type: "pictures", ref: m.ref ?? null, plugin: m.plugin, pictures });
    }
    if (m.type === "meter-history" && typeof m.plugin === "string") {
      // How loud things were: the hub's summaries of what a device's meters read, never the readings. A
      // person is told of the meters they could watch now through this screen, and of no others.
      const host = this.#visible(c).find((h) => h.id === m.plugin);
      const until = typeof m.until === "number" && Number.isFinite(m.until) ? m.until : Date.now();
      const since = typeof m.since === "number" && Number.isFinite(m.since)
        ? Math.max(m.since, until - HISTORY_SPAN_MS)
        : until - 3 * 3_600_000;
      const answer = { type: "meter-history", ref: m.ref ?? null, plugin: m.plugin, since, until };
      const kept = this.metersKept;
      if (!host || !kept || since >= until) return tell(c.socket, { ...answer, totals: [] });
      const one = (n: number) => Math.round(n * 10) / 10;
      if (typeof m.meter === "string" && m.every !== undefined) {
        // One meter, in steps.
        const step = STEPS[String(m.every)];
        const points = step && c.access.canRead(m.meter)
          ? kept.series(host.id, m.meter, since, until, step, SUMMARIES_AT_ONCE + 1)
          : [];
        return tell(c.socket, {
          ...answer,
          meter: m.meter.slice(0, 300),
          every: String(m.every).slice(0, 8),
          points: points.slice(0, SUMMARIES_AT_ONCE).map((p) => ({
            at: p.at,
            peak: one(p.peak),
            average: one(p.average),
            playing: one(p.playing),
          })),
          more: points.length > SUMMARIES_AT_ONCE,
        });
      }
      // Every meter that played in that time, each as one summary.
      const rows = kept.totals(host.id, since, until).filter((r) => c.access.canRead(r.meter));
      return tell(c.socket, {
        ...answer,
        totals: rows.slice(0, SUMMARIES_AT_ONCE).map((r) => ({
          meter: r.meter,
          at: r.at,
          last: r.last,
          peak: one(r.peak),
          average: one(r.average),
          playing: one(r.playing),
        })),
        more: rows.length > SUMMARIES_AT_ONCE,
      });
    }
    if (m.type === "set-many" && typeof m.plugin === "string") {
      return await this.#setMany(
        c,
        { plugin: m.plugin, values: m.values, try: m.try === true, ref: m.ref },
        via,
      );
    }
    if (m.type === "set" && typeof m.key === "string" && typeof m.plugin === "string") {
      const traceid = newId();
      const host = devices.source(m.plugin);
      let outcome;
      if (
        !host || !approvals.allowed(c.screen.id, host.id) || !c.access.canWrite(m.key) ||
        !(capabilityOf(m.key) in host.capabilities)
      ) {
        // What a person was not granted, they cannot do, whatever the screen sends. The attempt is on the record.
        const message = `Permission denied: cannot set ${m.key} on ${m.plugin} from ${c.screen.name}.`;
        log.append({
          type: "skillfully.command.rejected",
          source: "core",
          subject: `${m.plugin}:${m.key}`,
          actor: c.person.id,
          via,
          traceid,
          data: { key: m.key, requested: m.value ?? null, code: "not_allowed", message },
        });
        outcome = { ok: false as const, error: { code: "not_allowed", message } };
      } else {
        outcome = await host.set(m.key, m.value as Value, { actor: c.person.id, via, traceid });
      }
      tell(c.socket, { type: "ack", ref: m.ref ?? null, plugin: m.plugin, key: m.key, traceid, ...outcome });
    } else if (m.type === "log" && c.access.sees("log")) {
      const entries = log.read({
        limit: 1000,
        traceid: typeof m.traceid === "string" ? m.traceid : undefined,
        newest: true,
      });
      tell(c.socket, {
        type: "log",
        ref: m.ref ?? null,
        entries: this.#logFor(c, entries).slice(-Math.min(Number(m.limit) || 50, 200)),
      });
    }
  }
}
