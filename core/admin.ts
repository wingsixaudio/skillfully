// A superuser's tools: people, roles, sign-in rules, screens' connections and devices.
// Only the hub's own admin page calls these, and only for a signed-in superuser.
//
// Changes that hand out power, or take a device out of Listen, ask for the superuser's own PIN or
// password again. What is wrong with a request is always said before that is asked for.

import type { ScreenManifest, Value } from "../contract/types.ts";
import { type Accounts, type Person, SUPERUSER } from "./accounts.ts";
import * as fs from "node:fs/promises";
import { abilitiesProblem, AGENT, ANY, DOCUMENTS, OWN, RESERVED } from "./access.ts";
import { parts as skillParts, SKILL_MAX } from "./agent_skills.ts";
import type { Skills } from "./skills.ts";
import type { AboutAgent, Agent } from "./agent.ts";
import type { Engine } from "./engine.ts";
import type { Updates } from "./update.ts";
import type { Approvals } from "./approvals.ts";
import type { Links } from "./links.ts";
import { aboutWords, advised, attemptWords, classify, grantWords } from "./asks.ts";
import type { Config } from "./config.ts";
import type { Devices } from "./devices.ts";
import { type Log, newId } from "./log.ts";
import { LOG_KINDS, type LogKind, logPage } from "./log_view.ts";
import { Names } from "./automations/naming.ts";
import type { Capabilities } from "./capabilities.ts";
import type { HubDevice } from "./hub_device.ts";
import type { Automations } from "./automations/engine.ts";
import { checkRule, type Ref } from "./automations/format.ts";
import type { RuleStore } from "./automations/store.ts";
import { json, notOurPage, outcome, readFile, readJson, refuse, sentence } from "./http.ts";
import { networkNotes, type Package, readPackage } from "./packages.ts";
import type { Origin } from "./registry.ts";
import type { Screens } from "./screens.ts";
import type { Starter } from "./starter.ts";
import { reachesFurther, type ScreenChange, screenChange, type ScreensAdded } from "./screens_added.ts";
import type { Store, StoreModule } from "./store.ts";
import type { Themes } from "./themes.ts";

const UPLOAD_MAX = 64 * 1024 * 1024;
const UPLOAD_KEPT_MS = 10 * 60 * 1000;
/** How many things the store's shelf shows at once. The rest are found by typing. */
const SHELF_PAGE = 30;
const NO_PLACE = "No storage folder: start the hub with a data folder to add devices.";

/**
 * Words with a setting in them, "Connect to {host}:6466", as a person reads them: the setting's value when it
 * has one, otherwise the setting's name in brackets.
 */
function filledIn(
  words: string,
  settings: Record<string, unknown> = {},
  form: { id: string; label: string }[] = [],
): string {
  const filled = words.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (_, k: string) => {
    const v = settings[k];
    if ((typeof v === "string" && v) || typeof v === "number") return String(v);
    return `[${form.find((f) => f.id === k)?.label ?? k}]`;
  });
  // Every setting filled in: say where the address is, as any other address is said.
  const at = /^Connect to (\S+)$/.exec(filled);
  return (at && classify(at[1])?.words) || filled;
}

/** How far something from the store has been proven, in words. */
const PROVEN: Record<string, string> = {
  starts: "Not yet tested with hardware",
  "pretend-device": "Tested in simulation",
  "real-device": "Tested with hardware",
};

export interface AdminDeps {
  accounts: Accounts;
  links: Links;
  agent: Agent;
  engine: Engine;
  updates: Updates;
  approvals: Approvals;
  config: Config;
  devices: Devices;
  /** The hub's own device, for its tags. */
  hubDevice: HubDevice;
  /** The rules the hub runs by itself, and where they are kept. */
  automations: Automations;
  rules: RuleStore;
  screens: Screens;
  store: Store;
  /** The skills this hub keeps, and how one is added and taken away. */
  skills: Skills;
  /** How a screen is added to this hub, replaced and taken away. */
  screensAdded: ScreensAdded;
  starter: Starter;
  /** Whether any plugin, of any kind, already has this id. */
  taken: (id: string) => boolean;
  /** The colors the hub can be shown in. */
  themes: Themes;
  /** The record of everything that happened, for the page that shows it. */
  log: Log;
  capabilities: Capabilities;
}

export function adminApi(deps: AdminDeps) {
  const {
    accounts,
    agent,
    approvals,
    automations,
    config,
    devices,
    engine,
    hubDevice,
    links,
    log,
    rules,
    screens,
    screensAdded,
    starter,
    skills,
    store,
    themes,
    updates,
  } = deps;
  /** The package each superuser is looking at, checked but not yet added. One each, for a few minutes. */
  const looking = new Map<
    string,
    {
      pkg: Package;
      at: number;
      from?: StoreModule;
      /** For a package that came with this hub's release: where the hub's record says it came from. */
      origin?: (added?: string) => Origin;
    }
  >();
  const kinds = (pkg: Package) => Object.keys((pkg.manifest.capabilities ?? {}) as Record<string, unknown>);
  const couldUse = (pkg: Package) => screens.fits(kinds(pkg)).map((m) => ({ id: m.id, name: m.name }));
  /** Only a list this hub knows the store signed can answer for a superuser in advance. */
  const advance = (m: StoreModule) => (store.signed ? m.network : []);
  const fromStore = (m: StoreModule) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    version: m.version,
    license: m.license,
    source: m.source.repo,
    proven: PROVEN[m.tested],
    notes: m.notes,
    makes: m.makes,
    section: m.section,
    maker: m.maker,
    products: m.products,
    kinds: m.kinds,
    // Whether a device on this hub already came from this entry.
    here: [...devices.hosts.keys()].some((id) => devices.record(id).origin?.store?.id === m.id),
    signed: store.signed,
    advance: advance(m).map((g) => filledIn(grantWords(g))),
    // What its reviewers say about things it may ask for later. Advice only: the superuser decides.
    advises: m.advise.filter((a) => store.signed || a.say === "no").map((a) => ({
      say: a.say,
      about: aboutWords(a.about),
      why: a.why,
    })),
  });

  /** Is b a later version than a? Versions are three numbers; anything else is not later. */
  const later = (a: string, b: string) => {
    const [x, y] = [a, b].map((v) => (/^(\d+)\.(\d+)\.(\d+)/.exec(v) ?? []).slice(1).map(Number));
    if (x.length < 3 || y.length < 3) return false;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] > x[i];
    return false;
  };
  /** What the store has for a device this hub added from it, when that is not what the hub is running. */
  const newerFor = (id: string) => {
    const origin = devices.record(id)?.origin;
    const listed = origin?.store ? store.listed(origin.store.id) : undefined;
    if (!listed || !origin?.store) return undefined;
    // Which package something is: its source at one commit, built one way. Not its bytes, which differ
    // from one build to the next, so a store that only built the same thing again offers nothing.
    const other = listed.source.commit !== origin.store.commit;
    const rebuilt = !other && listed.recipe > (origin.store.recipe ?? 0);
    return other || rebuilt ? { listed, origin, rebuilt } : undefined;
  };
  /** Where a device from the store came from, as the hub's record keeps it. */
  const storeOrigin = (m: StoreModule, pkg: Package): Origin => ({
    from: "store",
    package: { id: pkg.about.id, name: pkg.about.name, version: pkg.about.version },
    sha256: pkg.sha256,
    added: new Date().toISOString(),
    store: {
      id: m.id,
      repo: m.source.repo,
      commit: m.source.commit,
      license: m.license,
      tested: m.tested,
      recipe: m.recipe,
    },
  });

  /** One thing an action needs filled in, or a note to read beside it, as the device's page shows it. */
  interface ActionField {
    id: string;
    type: string;
    label: string;
    value?: string;
    default?: Value;
    min?: number;
    max?: number;
    choices?: { id: Value; label: string }[];
  }
  const plainValue = (v: unknown): v is Value =>
    typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
  function actionFields(text: unknown): ActionField[] {
    let raw: unknown;
    try {
      raw = JSON.parse(String(text ?? "[]").slice(0, 4000));
    } catch {
      return [];
    }
    if (!Array.isArray(raw)) return [];
    const out: ActionField[] = [];
    for (const f of raw.slice(0, 30)) {
      if (!f || typeof f !== "object" || typeof f.id !== "string" || !f.id) continue;
      out.push({
        id: f.id.slice(0, 64),
        type: String(f.type ?? "textinput").slice(0, 30),
        label: String(f.label ?? f.id).slice(0, 200),
        ...(typeof f.value === "string" ? { value: f.value.slice(0, 500) } : {}),
        ...(plainValue(f.default)
          ? { default: typeof f.default === "string" ? f.default.slice(0, 500) : f.default }
          : {}),
        ...(typeof f.min === "number" ? { min: f.min } : {}),
        ...(typeof f.max === "number" ? { max: f.max } : {}),
        ...(Array.isArray(f.choices)
          ? {
            choices: f.choices.filter((c: unknown) => c && plainValue((c as { id: unknown }).id)).slice(
              0,
              100,
            )
              .map((c: { id: Value; label?: unknown }) => ({
                id: c.id,
                label: String(c.label ?? c.id).slice(0, 200),
              })),
          }
          : {}),
      });
    }
    return out;
  }

  /** An agent as the admin page shows it. Never its key: only whether one is set. */
  const describeAgent = (a: AboutAgent) => ({
    ...a,
    // The devices it can see anything of, by what its roles give it. Not what the person looking can.
    sees: a.person ? screens.reachOf(a.person).hosts().map((h) => h.name) : [],
  });

  /** Everything the admin page shows. */
  const clip = (v: unknown, long: number) => String(v ?? "").slice(0, long);
  /** What a skill says it needs, in words: the hub's log, a kind of device by its own title, making changes. */
  const needsOf = (uses: Record<string, string> | undefined): string[] => {
    const out: string[] = [];
    for (const [name, access] of Object.entries(uses ?? {})) {
      const what = name === "log"
        ? "the log"
        : name === DOCUMENTS
        ? "screens' saved documents"
        : name === ANY
        ? "any device"
        : name === AGENT
        ? ""
        : (deps.capabilities.get(name)?.def.title ?? name).toLowerCase();
      if (what) out.push(access === "write" ? `${what} (can ask for changes)` : what);
    }
    return out;
  };
  /** The store's other version of a skill this hub added from it, when it has one. */
  const newerSkill = (id: string) => {
    const origin = skills.origin(id);
    const listed = origin?.store ? store.listedSkill(origin.store.id) : undefined;
    if (!listed || !origin?.store) return undefined;
    const other = listed.source.commit !== origin.store.commit;
    return other || listed.recipe > (origin.store.recipe ?? 0) ? { listed, origin } : undefined;
  };
  /** Every skill this hub keeps, as the page sets them out. What a skill says of itself is shown as text. */
  const skillsKept = async () => {
    const out = [];
    for (const s of [...skills.all.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))) {
      const origin = skills.origin(s.manifest.id);
      const text = await fs.readFile(`${s.dir}/SKILL.md`, "utf8").then(skillParts, () => null);
      const other = newerSkill(s.manifest.id);
      out.push({
        id: s.manifest.id,
        name: clip(s.manifest.name, 80),
        // What it is for, in the words its SKILL.md opens with: the same words the agent picks it by.
        about: clip(text?.description ?? s.manifest.description ?? "", 500),
        version: s.manifest.version,
        needs: needsOf(s.manifest.uses),
        from: origin ? (origin.store ? "store" : "file") : "hub",
        // It came with a hub's release. It is the store's all the same: replaced from it, and removable.
        ...(origin?.starter ? { cameWith: true } : {}),
        ...(origin?.store ? { source: origin.store.repo, license: origin.store.license } : {}),
        ...(other ? { update: { version: other.listed.version } } : {}),
      });
    }
    return out;
  };
  /** The store's other version of a screen this hub added from it, when it has one. */
  const newerScreen = (id: string) => {
    const origin = screensAdded.origin(id);
    const listed = origin?.store ? store.listedScreen(origin.store.id) : undefined;
    if (!listed || !origin?.store) return undefined;
    const other = listed.source.commit !== origin.store.commit;
    return other || listed.recipe > (origin.store.recipe ?? 0) ? { listed, origin } : undefined;
  };
  /**
   * The newer version of a screen there is to look at, when there is one: the store's, or failing that one
   * that came with this hub's release and could do more than the one here, so it waits for a superuser.
   */
  const screenUpdate = (id: string): { version: string } | undefined => {
    const listed = newerScreen(id);
    if (listed) return { version: listed.listed.version };
    const waits = starter.waiting(id);
    return waits ? { version: waits.entry.version } : undefined;
  };
  /** What a screen says it can use, in words a superuser can weigh: each thing, and whether it can change it. */
  const screenUses = (uses: Record<string, string>): string[] =>
    Object.entries(uses).map(([name, access]) => {
      const can = access === "write";
      if (name === AGENT) return can ? "The agent: ask it, and have it make changes" : "The agent: ask it";
      const what = name === "log"
        ? "The log"
        : name === DOCUMENTS
        ? "Documents it keeps on the hub"
        : name === ANY
        ? "Any device"
        : (deps.capabilities.get(name)?.def.title ?? name);
      return `${what}: ${can ? "read and change" : "read only"}`;
    });
  const abilityShown = (a: { id: string; title: string; description?: string; caution?: string }) => ({
    id: a.id,
    title: clip(a.title, 80),
    description: clip(a.description ?? "", 300),
    ...(a.caution ? { caution: clip(a.caution, 300) } : {}),
  });
  /** What a newer version of a screen could do that the one here cannot, in words. */
  const changeShown = (c: ScreenChange) => ({
    usesMore: screenUses(Object.fromEntries(c.usesMore.map((u) => [u.name, u.access]))),
    abilitiesMore: c.abilitiesMore.map((a) => clip(a.title, 80)),
    abilitiesLess: c.abilitiesLess.map((a) => clip(a.title, 80)),
    abilitiesAdded: c.abilitiesAdded.map((a) => clip(a.title, 80)),
    abilitiesRemoved: c.abilitiesRemoved.map((a) => clip(a.title, 80)),
    further: reachesFurther(c),
  });
  /** A screen the store lists, as the page sets it out before it is added. */
  const screenFromStore = (m: StoreModule) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    version: m.version,
    license: m.license,
    source: m.source.repo,
    here: screens.all.has(m.id),
    signed: store.signed,
  });
  /** A skill the store lists, as the page sets it out before it is added. */
  const skillFromStore = (m: StoreModule) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    version: m.version,
    license: m.license,
    source: m.source.repo,
    here: skills.all.has(m.id),
    signed: store.signed,
  });

  async function overview(me: Person, session: string) {
    return {
      // The skills the hub keeps for its agent, and whether more can be added here.
      skills: { kept: await skillsKept(), canAdd: skills.canAdd, store: store.on },
      // How much the files in the config folder propose. The Hub place shows what.
      config: await config.counts(),
      ok: true,
      me: me.id,
      // The seconds this session may still make changes without saying who it is again.
      unlocked: accounts.unlocked(session),
      // Who the agent is and whether it is on. Never its key: only whether one is set.
      // Which version of the hub this is, and whether there is a newer one.
      version: updates.about(),
      agent: describeAgent(agent.about()),
      // Every agent the hub has, the default first, and which one each person was given.
      agents: agent.all().map(describeAgent),
      people: accounts.people().map((p) => ({
        ...p,
        devices: accounts.sessions(p.id).length,
        // Which of the people a device knows this account is, when it is linked to one.
        links: links.shown(p.id),
      })),
      // People the devices know who have no account yet: each can be added, or linked to one.
      found: links.offered(),
      // Those a superuser chose not to be offered, so they can be seen and offered again.
      hiddenFound: links.hidden(),
      roles: accounts.roles(),
      policy: accounts.policy(),
      // The colors the hub can be shown in, each with every color as it would be seen, and the one in use.
      themes: themes.list(),
      theme: themes.chosen.id,
      canAdd: devices.canAdd,
      drivers: [...devices.hosts.values()].map((h) => {
        const record = devices.record(h.id);
        const secret = new Set((h.settingsForm ?? []).filter((f) => f.kind === "secret").map((f) => f.id));
        const other = newerFor(h.id);
        return {
          ...screens.describe(h),
          // What it asks for, as its manifest says. What it holds is under grants.
          permissions: h.manifest.permissions ?? {},
          added: !!record.origin,
          // A superuser turned it off: it is stopped on purpose, which is not the same as having stopped.
          off: record.off === true,
          module: record.origin?.package ?? null,
          // Where it came from, when that is the store: its license, its source, how far it is proven.
          store: record.origin?.store
            ? { ...record.origin.store, proven: PROVEN[record.origin.store.tested] ?? "" }
            : null,
          // The store has another version of it than the one running here.
          update: other
            ? {
              version: other.listed.version,
              newer: later(other.origin.package?.version ?? "", other.listed.version),
              // The same source, packaged again by the store: a fix to the packaging, not to the module.
              rebuilt: other.rebuilt,
              proven: PROVEN[other.listed.tested] ?? "",
              source: other.listed.source.repo,
              // What a signed list allows in advance that this device does not hold yet.
              also: advance(other.listed).filter((g) => !h.granted.includes(g)).map((g) =>
                filledIn(grantWords(g), record.settings, h.settingsForm)
              ),
            }
            : null,
          form: h.settingsForm ?? null,
          // What is set now, so the form opens filled in. A secret is never sent back, only whether it is set.
          settings: Object.fromEntries(Object.entries(record.settings).filter(([k]) => !secret.has(k))),
          secretsSet: Object.keys(record.settings).filter((k) => secret.has(k)),
          // What it is waiting on a superuser for, what it holds, and what it tried that is never allowed.
          // Beside each request, what the store's reviewers say about it, if they say anything.
          asks: [...h.asks.values()].map((a) => {
            const advice = advised(a, ...store.advice(record.origin?.store?.id));
            return advice ? { ...a, advice: { say: advice.say, why: advice.why } } : a;
          }),
          // A grant written in terms of a setting is shown with what that setting holds now, as an address.
          grants: h.granted.map((g) => ({
            grant: g,
            words: filledIn(grantWords(g), record.settings, h.settingsForm),
            from: [...g.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)].map(([, k]) =>
              (h.settingsForm ?? []).find((f) => f.id === k)?.label ?? k
            ),
          })),
          attempts: [...h.attempts].map(([kind, times]) => ({ words: attemptWords(kind), times })),
          usedBy: screens.using(h.id).map((m) => m.name),
        };
      }),
      // The rules the hub runs, what is proposed and waiting for a yes, and what is paused.
      automations: {
        paused: automations.paused,
        rules: automations.views(),
        saved: automations.savedSets(),
        proposed: (await rules.proposals(automations.check)).map((p) => ({
          id: p.id,
          hash: p.hash,
          problems: p.problems,
          ...(p.rule ? { name: p.rule.name, rule: p.rule, ...automations.describe(p.id, p.rule) } : {}),
        })),
      },
      // The tags the hub holds, with what each holds now.
      tags: hubDevice.tags().map((t) => ({ ...t, value: hubDevice.state.get(`tag/${t.kind}/${t.name}`) })),
      // What each screen offers a role, and which per-person slots its abilities refer to.
      // Whether a screen can be added here, and whether there is a store to add one from.
      screensCan: { add: screensAdded.canAdd, store: store.on },
      offered: screens.manifests().map((m) => ({
        plugin: m.id,
        name: m.name,
        about: clip(m.description ?? "", 500),
        version: m.version,
        // Where it came from: with the hub, or added by a superuser from the store or from a file.
        from: screensAdded.origin(m.id) ? (screensAdded.origin(m.id)!.store ? "store" : "file") : "hub",
        ...(screensAdded.origin(m.id)?.starter ? { cameWith: true } : {}),
        ...(screenUpdate(m.id) ? { update: screenUpdate(m.id) } : {}),
        abilities: m.abilities.map((a) => ({
          id: a.id,
          title: a.title,
          description: a.description,
          caution: a.caution,
        })),
        suggested: m.roles ?? [],
        // Which connections this screen could use, and which it has been given.
        // The kinds of device it works with. What is the hub's own, such as its log or its agent, is not one.
        works: Object.keys(m.uses).filter((u) => !OWN.includes(u)),
        eligible: screens.eligible(m).map((h) => ({ id: h.id, name: h.name })),
        connections: approvals.of(m.id),
        slots: [
          ...new Set(
            m.abilities.flatMap((a) => Object.values(a.allows)).flatMap((al) =>
              typeof al === "string" ? [] : al.keys
            )
              .flatMap((k) => [...k.matchAll(/\{([a-z][a-z0-9]*)\}/g)].map((x) => x[1])),
          ),
        ],
      })),
    };
  }

  /**
   * A few rows of what a device holds right now, and the things it can be told to do: enough for a
   * superuser to see that it works. A large device has hundreds, so this is a handful, or what was typed
   * for, and how many there are in all. Never the whole of it, and nothing here is a setting or a secret:
   * it is what the device itself reports, which is what any screen given the device would show.
   */
  function tryOut(q: URLSearchParams): Response {
    const host = devices.hosts.get((q.get("id") ?? "").slice(0, 80));
    if (!host) return refuse(400, "Device not found.");
    const typed = (q.get("find") ?? "").slice(0, 80).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const hit = (text: string) => typed.every((w) => text.toLowerCase().includes(w));
    const most = typed.length ? 40 : 8;
    const cut = (v: unknown, long: number) => String(v ?? "").slice(0, long);
    const readings: { key: string; label: string; value: Value }[] = [];
    const actions: { key: string; label: string; options: boolean; fields: ActionField[] }[] = [];
    // What the driver's author put together: an action with its options already chosen. Shown first.
    const ready: { key: string; label: string; group: string }[] = [];
    let total = 0;
    for (const [key, value] of host.state) {
      const made = /^generic\/ready\/([^/]+)(\/(title|group))?$/.exec(key);
      if (made) {
        if (made[3] !== "title") continue;
        total++;
        const k = `generic/ready/${made[1]}`;
        const group = cut(host.state.get(`${k}/group`), 80);
        if (hit(`${value} ${group} ${k}`) && ready.length < most) {
          ready.push({ key: k, label: cut(value, 120), group });
        }
        continue;
      }
      const generic = /^generic\/(reading|action)\/([^/]+)(\/(title|options))?$/.exec(key);
      if (generic && generic[1] === "action") {
        if (generic[4] !== "title") continue;
        total++;
        const k = `generic/action/${generic[2]}`;
        const options = cut(host.state.get(`${k}/options`), 3);
        if (hit(`${value} ${k}`) && actions.length < most) {
          // What the action needs filled in, so its own page can ask for it. A device's words about its
          // options are read as data, piece by piece, and nothing in them is acted on.
          const fields = actionFields(host.state.get(`${k}/options`));
          actions.push({
            key: k,
            label: cut(value, 120),
            options: options !== "" && options !== "[]" && fields.some((f) => f.type !== "static-text"),
            fields,
          });
        }
        continue;
      }
      if (generic && generic[4]) continue; // a reading's title: shown as its label, not as a row
      total++;
      const label = generic ? cut(host.state.get(`${key}/title`) ?? generic[2], 120) : key;
      if (hit(`${label} ${key}`) && readings.length < most) {
        // A list is named by how long it is. What is in it is for a screen that was given it.
        const shown = Array.isArray(value)
          ? `${value.length} ${value.length === 1 ? "row" : "rows"}`
          : typeof value === "string"
          ? value.slice(0, 200)
          : value;
        readings.push({ key, label, value: shown });
      }
    }
    return json(
      {
        ok: true,
        control: host.mode === "act",
        running: host.status === "running",
        total,
        ready: ready.sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label)),
        readings,
        actions,
      },
      200,
      { "cache-control": "no-store" },
    );
  }

  /** What the store lists, a page of it at a time: the whole list is never sent to the page. */
  async function shelf(q: URLSearchParams): Promise<Response> {
    if (!store.on) return json({ ok: true, on: false, modules: [] });
    const signed = store.signed;
    const asked = (name: string) => (q.get(name) ?? "").slice(0, 80);
    const find = asked("find"), section = asked("section"), maker = asked("maker"), kind = asked("kind");
    const after = Math.max(0, Math.min(Number.parseInt(asked("after")) || 0, 100000));
    try {
      const all = await store.list();
      // Every word typed has to be somewhere in what the thing is called, does, is made by, or is a kind of.
      const words = find.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
      const found = words.length
        ? all.filter((m) => {
          const text = `${m.name} ${m.description} ${m.makes} ${m.maker} ${m.products.join(" ")} ${
            m.kinds.join(" ")
          } ${m.id}`.toLowerCase();
          return words.every((w) => text.includes(w));
        })
        : all;
      const inSection = section ? found.filter((m) => m.section === section) : found;
      // How many of what was found each maker and each kind has, so a catalog can be browsed by either.
      const count = (names: (m: StoreModule) => string[]) => {
        const n = new Map<string, number>();
        for (const m of inSection) for (const name of names(m)) n.set(name, (n.get(name) ?? 0) + 1);
        return [...n].map(([name, count]) => ({ name, count }));
      };
      const shown = inSection.filter((m) =>
        (!maker || m.maker === maker) && (!kind || m.kinds.includes(kind))
      );
      return json(
        {
          ok: true,
          on: true,
          signed,
          total: all.length,
          found: shown.length,
          after,
          sections: {
            skillfully: found.filter((m) => m.section === "skillfully").length,
            companion: found.filter((m) => m.section === "companion").length,
          },
          makers: count((m) => (m.maker ? [m.maker] : []))
            .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })).slice(0, 2000),
          kinds: count((m) => m.kinds).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
            .slice(0, 40),
          modules: shown.slice(after, after + SHELF_PAGE).map(fromStore),
        },
        200,
        { "cache-control": "no-store" },
      );
    } catch (err) {
      return json({ ok: true, on: true, signed, total: 0, found: 0, modules: [], message: sentence(err) });
    }
  }

  /** A package that is a skill, read and not yet kept: what it is, what it needs, and what it says to do. */
  const skillLooked = (pkg: Package, from?: StoreModule) => {
    const text = skillParts(
      new TextDecoder().decode(pkg.files.find((f) => f.path === "SKILL.md")?.data ?? new Uint8Array()),
    );
    return {
      ok: true,
      kind: "skill",
      upload: pkg.sha256,
      module: pkg.about,
      about: clip(text?.description ?? pkg.about.description, 500),
      needs: needsOf(pkg.manifest.uses as Record<string, string> | undefined),
      here: skills.all.has(pkg.about.id),
      // The whole of what the agent would be handed, so it can be read before it is kept.
      text: clip(text?.body.trim() ?? "", SKILL_MAX),
      ...(from ? { store: skillFromStore(from) } : {}),
    };
  };

  /**
   * A package that is a screen, read and not yet kept: what it is, what it can ever use, and what it offers
   * a role. When this hub already has an added screen of that name, what would differ is set out too.
   */
  const screenLooked = (pkg: Package, from?: StoreModule) => {
    const manifest = pkg.manifest as unknown as ScreenManifest;
    // What would stop it being kept is said now, before anyone is asked to say yes to it.
    const unknown = Object.keys(manifest.uses).find((n) =>
      !RESERVED.includes(n) && !deps.capabilities.get(n)
    );
    if (unknown) throw new Error(`it uses "${clip(unknown, 60)}", which this hub has no definition for`);
    const problem = abilitiesProblem(
      { ...manifest, id: pkg.about.id, name: pkg.about.name } as ScreenManifest,
    );
    if (problem) throw new Error(problem);
    const has = screens.all.get(pkg.about.id);
    const added = has ? screensAdded.origin(pkg.about.id) : undefined;
    return {
      ok: true,
      kind: "screen",
      upload: pkg.sha256,
      module: pkg.about,
      about: clip(pkg.about.description, 500),
      uses: screenUses(manifest.uses),
      abilities: manifest.abilities.map(abilityShown),
      here: !!has,
      // One that came with the hub is the hub's to replace, with a newer hub.
      ...(has && !added ? { builtIn: true } : {}),
      ...(has && added
        ? {
          replaces: {
            version: has.manifest.version,
            change: changeShown(
              screenChange(has.manifest, { ...manifest, id: has.manifest.id } as ScreenManifest),
            ),
          },
        }
        : {}),
      // For one that is new here: what can be decided for it as it is added. The devices it could be
      // given, and the roles it suggests, each with whether a role of that name is already here.
      ...(has ? {} : {
        setup: {
          devices: screens.eligible(manifest).map((h) => ({ id: h.id, name: h.name })),
          suggested: (manifest.roles ?? []).slice(0, 8).map((r) => ({
            name: clip(r.name, 60),
            abilities: r.abilities.filter((a) => manifest.abilities.some((x) => x.id === a)),
            home: r.home === true,
            exists: !!roleNamed(r.name),
          })),
        },
      }),
      ...(from ? { store: screenFromStore(from) } : {}),
    };
  };
  /** The role people know by this name, whatever its capitals. */
  const roleNamed = (name: string) =>
    accounts.roles().find((r) => r.name.trim().toLowerCase() === String(name).trim().toLowerCase());
  /**
   * What a superuser chose for a screen as they added it: the devices it is given, which roles get which of
   * its abilities, and which of the roles it suggests to make. Read against the screen's own manifest, so
   * nothing can be chosen that the screen does not offer. A message when any of it is not a choice there is.
   */
  function setupOf(manifest: ScreenManifest, given: unknown) {
    const g = (given && typeof given === "object" ? given : {}) as Record<string, unknown>;
    const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    const offered = new Set(manifest.abilities.map((a) => a.id));
    const can = new Set(screens.eligible(manifest).map((h) => h.id));
    const devices = [...new Set(strings(g.devices))];
    if (devices.some((d) => !can.has(d))) return "This screen does not support one of the selected devices.";
    const grants: { role: string; abilities: string[] }[] = [];
    const asked = g.grants && typeof g.grants === "object" ? g.grants as Record<string, unknown> : {};
    for (const [role, abilities] of Object.entries(asked)) {
      const wanted = [...new Set(strings(abilities))];
      if (!wanted.length) continue;
      if (role === SUPERUSER || !accounts.roles().some((r) => r.id === role)) return "Role not found.";
      if (wanted.some((a) => !offered.has(a))) return "This screen does not offer one of those abilities.";
      grants.push({ role, abilities: wanted });
    }
    const create = [];
    for (const name of [...new Set(strings(g.create))]) {
      const suggested = (manifest.roles ?? []).find((r) => r.name === name);
      if (!suggested) return "This screen does not suggest that role.";
      create.push(suggested);
    }
    return { devices, grants, create };
  }

  /** Check a package file a superuser chose. Nothing is added by this. */
  async function inspect(req: Request, me: Person): Promise<Response> {
    if (!devices.canAdd) return refuse(400, NO_PLACE);
    const bytes = await readFile(req, UPLOAD_MAX);
    if (bytes instanceof Response) return bytes;
    try {
      const pkg = await readPackage(bytes);
      looking.set(me.id, { pkg, at: Date.now() });
      if (pkg.kind === "skill") return json(skillLooked(pkg));
      if (pkg.kind === "screen") return json(screenLooked(pkg));
      return json({
        ok: true,
        upload: pkg.sha256,
        module: pkg.about,
        // What it will and will not be able to do, in words, before anything is decided.
        notes: networkNotes([]),
        screens: couldUse(pkg),
      });
    } catch (err) {
      return refuse(400, sentence(err));
    }
  }

  async function change(
    path: string,
    b: Record<string, unknown>,
    me: Person,
    session: string,
  ): Promise<Response> {
    const id = String(b.id ?? "");
    const who = { actor: me.id, via: "admin" };
    const which = typeof b.agent === "string" && b.agent ? b.agent : undefined;
    // A change that hands out power is made by someone who has just said who they are: with this request,
    // or within the last few minutes on this same session. A secret that is sent is always checked, so a
    // wrong one is refused even while the session is unlocked.
    const sure = async () => {
      if (b.confirm === undefined) {
        return accounts.unlocked(session) ? null : json(
          { ok: false, locked: true, message: "Enter your PIN or password to confirm." },
          400,
        );
      }
      return (await accounts.confirm(me.id, b.confirm)) ? null : refuse(400, "Incorrect PIN or password.");
    };
    switch (path) {
      case "unlock": {
        const seconds = await accounts.unlock(me.id, session, b.confirm);
        return seconds ? json({ ok: true, unlocked: seconds }) : refuse(400, "Incorrect PIN or password.");
      }
      case "lock":
        accounts.lock(me.id, session);
        return json({ ok: true, unlocked: 0 });

      case "config/apply": {
        // Do what the files say. Always a superuser who has just said who they are, however little it changes.
        const approve = b.approve === "all"
          ? "all" as const
          : Array.isArray(b.approve)
          ? b.approve.map(String).slice(0, 5000)
          : [];
        const no = await sure();
        if (no) return no;
        try {
          const r = await config.apply(approve, { actor: me.id, via: "config" });
          return json(r, r.ok ? 200 : 400);
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
      case "config/trust": {
        if (b.mode !== "strict" && b.mode !== "hour" && b.mode !== "always") {
          return refuse(400, "Mode must be strict, hour or always.");
        }
        const no = await sure();
        if (no) return no;
        config.setTrust(b.mode, { actor: me.id, via: "admin" });
        return json({ ok: true, trust: config.trust() });
      }
      // --- The agent. Making it, giving it a key and switching it on hand out power, so each is confirmed. ---
      // `agent` names which one, by its ID. Without it, the default is meant.
      case "agent/make":
        return (await sure()) ?? outcome(agent.make(me.id, b.name));
      case "agent/key":
        return (await sure()) ?? outcome(agent.setKey(me.id, b.key, which));
      case "agent/key/remove":
        return outcome(agent.removeKey(me.id, which));
      case "agent/set": {
        // Letting it read the log, or pointing it at another address, is confirmed. Choosing a model is not.
        const about = agent.about(which);
        const more = (b.readsLog === true && !about.readsLog) ||
          (b.address !== undefined && String(b.address).trim() !== about.address);
        return (more ? await sure() : null) ?? outcome(agent.set(me.id, b, which));
      }
      case "agent/on":
        return (await sure()) ?? outcome(agent.turn(me.id, true, which));
      case "agent/off":
        return outcome(agent.turn(me.id, false, which));
      // Which agent answers everyone, and which answers one person, decide where what they read is sent.
      case "agent/default":
        return (await sure()) ?? outcome(agent.setDefault(me.id, b.agent));
      case "agent/give":
        return (await sure()) ?? outcome(agent.give(me.id, b.person, b.agent ?? null));
      // Look for a newer version of the hub now.
      case "update/look":
        return json({ ok: true, version: await updates.look() });
      // Move to it. This replaces the code the hub runs, so it is confirmed, and it stops the hub for a moment.
      case "update/go":
        return (await sure()) ?? outcome(await updates.update(me.id));
      // Which models its key may use, asked of the model's service. The key goes where it already goes.
      case "agent/models":
        return outcome(await engine.models(me, which));
      // Asking it something hands out nothing: it can only look, and a superuser already sees everything.
      case "agent/ask":
        // `raw` is the answer with IDs where the names are, kept to carry a conversation on. A page has no use for it.
        return outcome(await engine.ask(me, b.question).then((r) => (r.ok ? { ...r, raw: undefined } : r)));
      case "person":
        return outcome(accounts.addPerson(me.id, b.name));
      // An account for someone a device knows, linked to them, as one step.
      case "person/offered":
        return outcome(links.add(me.id, b.device, b.external));
      // Hiding gives nothing and takes nothing from any account, and is undone the same way.
      case "person/hide":
        return outcome(links.hide(me.id, b.device, b.external));
      case "person/unhide":
        return outcome(links.unhide(me.id, b.device, b.external));
      case "person/link":
        return outcome(links.link(me.id, id, b.device, b.external));
      case "person/unlink":
        return outcome(links.unlink(me.id, id, b.device));
      case "person/invite":
        return outcome(await accounts.invite(me.id, id));
      case "person/reset": {
        const r = (await sure()) ?? outcome(await accounts.resetSecret(me.id, id, b.temporary));
        if (r.ok) screens.drop(id);
        return r;
      }
      case "person/roles": {
        const r = (await sure()) ?? outcome(accounts.setRoles(me.id, id, b.roles));
        if (r.ok) screens.drop(id);
        return r;
      }
      case "person/slots": {
        const r = outcome(accounts.setSlots(me.id, id, b.slots));
        if (r.ok) screens.drop(id);
        return r;
      }
      case "person/disabled": {
        const r = outcome(accounts.setDisabled(me.id, id, b.disabled === true));
        if (r.ok) screens.drop(id);
        return r;
      }
      case "person/revoke":
        accounts.revoke(me.id, id);
        screens.drop(id);
        return json({ ok: true });
      case "role": {
        const r = outcome(accounts.saveRole(me.id, b.role, (p, a) => screens.abilityExists(p, a)));
        if (r.ok) screens.dropEveryone();
        return r;
      }
      case "role/delete": {
        const r = outcome(accounts.deleteRole(me.id, id));
        if (r.ok) screens.dropEveryone();
        return r;
      }
      case "policy":
        return (await sure()) ?? outcome(accounts.setPolicy(me.id, b.policy));
      // Which colors the hub is shown in. It hands out nothing and is undone by choosing again.
      case "theme":
        return outcome(themes.choose(b.theme, me.id));
      // A theme from a file a superuser chose: its text, which is checked before anything of it is kept.
      case "theme/add":
        return outcome(themes.add(b.text, me.id));
      case "theme/remove":
        return outcome(themes.remove(b.theme, me.id));

      // --- Rules. Writing one proposes it. Approving it is what lets it run, so that is confirmed. ---
      case "automation/save": {
        let candidate: unknown;
        try {
          candidate = typeof b.text === "string" ? JSON.parse(b.text.slice(0, 70_000)) : b.rule;
        } catch {
          return refuse(400, "Invalid JSON.");
        }
        const saved = await rules.propose(id, candidate, who);
        if (!saved.ok) return refuse(400, saved.message);
        return json({ ...saved, problems: automations.check(saved.id, candidate as never) });
      }
      case "automation/approve": {
        const no = await sure();
        if (no) return no;
        const done = await rules.approve(id, b.hash, who, automations.check, b.rate);
        return done.ok ? json({ ok: true }) : refuse(400, done.message);
      }
      case "automation/state": {
        const state = String(b.state);
        if (!["on", "off", "test"].includes(state)) return refuse(400, "State must be on, off or test.");
        // Turning a rule on lets it act by itself. Turning it off or to test does not.
        const no = state === "on" ? await sure() : null;
        if (no) return no;
        const done = rules.setState(id, state as "on" | "off" | "test", who);
        return done.ok ? json({ ok: true }) : refuse(400, done.message);
      }
      case "automation/remove": {
        const done = await rules.remove(id, who);
        return done.ok ? json({ ok: true }) : refuse(400, done.message);
      }
      // Saved values no approved rule names any more. One a rule still names stays.
      case "automation/forget": {
        const why = automations.forget(String(b.name ?? ""), who);
        return why === null ? json({ ok: true }) : refuse(400, why);
      }
      // Call off a rule that missed its moment and is about to run late.
      case "automation/late/cancel": {
        const why = automations.cancelLate(id, who);
        return why === null ? json({ ok: true }) : refuse(400, why);
      }
      case "automation/pause":
        automations.pause(b.on === true, who, typeof b.group === "string" && b.group ? b.group : undefined);
        return json({ ok: true });
      case "automation/run": {
        const why = automations.run(id, { ...who, traceid: newId() });
        return why === null ? json({ ok: true }) : refuse(400, why);
      }
      // What a rule being written would do, in words, and what is wrong with it. Nothing is kept.
      case "automation/preview": {
        const checked = checkRule(b.rule);
        if (!checked.ok) {
          return json({ ok: true, sentence: "", problems: checked.problems, writes: [], reads: [] });
        }
        const { sentence, problems, writes, reads } = automations.describe(id || "new", checked.rule);
        return json({ ok: true, sentence, problems, writes, reads });
      }
      // The values a rule could name, for the page where one is chosen.
      case "automation/values": {
        const text = (v: unknown, long: number) => (typeof v === "string" ? v.slice(0, long) : undefined);
        // A name is taken with its range only when the two pass the same check a rule's would. One that
        // is not keeps its place in the list, so that each answer still says which name it is for.
        const refs = Array.isArray(b.refs)
          ? b.refs.map((r: unknown): Ref | null => {
            const o = r as { key?: unknown; device?: unknown; range?: unknown } | null;
            if (!o || typeof o.key !== "string") return null;
            const ref = {
              key: o.key.slice(0, 800),
              device: text(o.device, 80),
              ...(o.range ? { range: o.range } : {}),
            };
            const whole = checkRule({ kind: "automation", name: "x", link: [ref, { key: "x/y" }] });
            return !o.range || whole.ok ? (ref as Ref) : null;
          })
          : undefined;
        return json({
          ok: true,
          ...automations.values({
            find: text(b.find, 80),
            device: text(b.device, 80),
            use: text(b.use, 8),
            refs,
          }),
        });
      }
      case "automation/live": {
        const live = automations.live(id);
        return live ? json({ ok: true, ...live }) : refuse(400, "Rule not found.");
      }

      case "tag": {
        const made = hubDevice.define(b.tag, who);
        return made.ok ? json({ ok: true, tag: made.tag }) : refuse(400, made.message);
      }
      case "tag/remove":
        return hubDevice.remove(id, who) ? json({ ok: true }) : refuse(400, "Tag not found.");

      case "screen/connections": {
        // Handing a plugin a connection is handing out power.
        const screen = screens.all.get(id)?.manifest;
        if (!screen) return refuse(400, "Screen not found.");
        const wanted = Array.isArray(b.drivers) ? b.drivers.map(String) : null;
        const can = new Set(screens.eligible(screen).map((h) => h.id));
        if (!wanted || wanted.some((d) => !can.has(d))) {
          return refuse(400, "This screen does not support that kind of connection.");
        }
        const no = await sure();
        if (no) return no;
        const changed = approvals.set(me.id, screen.id, wanted);
        if (changed.added.length || changed.removed.length) screens.dropScreen(screen.id);
        return json({ ok: true, ...changed });
      }

      case "driver/mode": {
        if (!devices.hosts.has(id) || (b.mode !== "listen" && b.mode !== "act")) {
          return refuse(400, "Device or mode not found.");
        }
        const no = await sure();
        if (no) return no;
        devices.setMode(id, b.mode, who);
        screens.tellPlugins();
        return json({ ok: true });
      }
      case "driver/power": {
        // Turn a device off, or on again. Either changes what screens and rules can reach, so it is
        // confirmed like enabling control is.
        if (!devices.hosts.has(id) || typeof b.on !== "boolean") return refuse(400, "Device not found.");
        const no = await sure();
        if (no) return no;
        await devices.setPower(id, b.on, who);
        screens.tellPlugins();
        return json({ ok: true, on: b.on });
      }
      case "driver/do": {
        // Tell a device to do one thing, from its own page. It is a superuser doing what a person with a
        // screen could do, so it passes the same checks on the way: the device has to be one people can
        // control, and what is asked has to be something it offers. Setting a device up often needs one
        // of these with something typed in, such as the code a television shows, so that can be done
        // here too. The hub logs it either way, with who asked and that it came from the admin.
        const host = devices.hosts.get(id);
        if (!host) return refuse(400, "Device not found.");
        const key = String(b.key ?? "");
        if (!/^generic\/(action|ready)\/[^/]{1,200}$/.test(key) || !host.state.has(`${key}/title`)) {
          return refuse(400, "This device has no such action.");
        }
        // What was filled in for it, when the action takes something: a code, a level, a choice. Plain
        // values only, and no more of them than an action has options.
        let value: Value = true;
        if (b.options && typeof b.options === "object" && !Array.isArray(b.options)) {
          const filled: Record<string, Value> = {};
          for (const [k, v] of Object.entries(b.options as Record<string, unknown>).slice(0, 30)) {
            if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) {
              filled[k.slice(0, 64)] = v;
            } else if (typeof v === "string") filled[k.slice(0, 64)] = v.slice(0, 500);
          }
          if (Object.keys(filled).length) value = JSON.stringify(filled);
        }
        const no = await sure();
        if (no) return no;
        const done = await host.set(key, value, who);
        return done.ok ? json({ ok: true }) : refuse(
          400,
          done.error.code === "listen_mode"
            ? "People cannot control this device yet, so nothing is sent to it."
            : done.error.message,
        );
      }
      case "driver/release": {
        const host = devices.hosts.get(id);
        if (!host) return refuse(400, "Device not found.");
        host.release(who);
        return json({ ok: true });
      }
      case "driver/settings": {
        const host = devices.hosts.get(id);
        if (!host) return refuse(400, "Device not found.");
        const given = b.settings;
        if (!given || typeof given !== "object" || Array.isArray(given)) {
          return refuse(400, "Settings missing from the request.");
        }
        const was = devices.record(id).settings;
        const next: Record<string, unknown> = { ...was };
        for (const [name, value] of Object.entries(given)) {
          if (!["string", "number", "boolean"].includes(typeof value) || name.length > 64) {
            return refuse(400, `Unknown setting: ${name.slice(0, 64)}.`);
          }
          // A secret left blank means "keep what is there". It is never sent back to be re-entered.
          if (value === "" && host.settingsForm?.find((f) => f.id === name)?.kind === "secret") continue;
          next[name] = value;
        }
        const changed = Object.keys(next).filter((k) => next[k] !== was[k]).sort();
        if (changed.length) await devices.setSettings(id, next, changed, who);
        return json({ ok: true, changed });
      }
      case "driver/allow": {
        // A superuser's answers to what a device asked for, and anything they take back.
        const host = devices.hosts.get(id);
        if (!host) return refuse(400, "Device not found.");
        const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(String))] : []);
        const allow = list(b.allow), deny = list(b.deny), revoke = list(b.revoke);
        if (allow.some((v) => !host.asks.has(v)) || deny.some((v) => !host.asks.has(v))) {
          return refuse(400, "Some of these requests are no longer pending. Refresh and try again.");
        }
        if (revoke.some((g) => !host.granted.includes(g))) {
          return refuse(400, "Some of these permissions are not granted.");
        }
        if (!allow.length && !deny.length && !revoke.length) {
          return json({ ok: true, allowed: [], denied: [], revoked: [] });
        }
        const no = await sure();
        if (no) return no;
        const allowed = allow.map((v) => host.asks.get(v)!.grant);
        const granted = [...new Set([...host.granted.filter((g) => !revoke.includes(g)), ...allowed])];
        if (granted.length > 64) {
          return refuse(400, "Too many network permissions for one device (limit 64).");
        }
        const denied = [...new Set([...devices.record(id).denied, ...deny])].filter((v) =>
          !allow.includes(v)
        );
        await devices.answer(id, { granted, denied }, { allowed, denied: deny, revoked: revoke }, who);
        return json({ ok: true, allowed: allow, denied: deny, revoked: revoke });
      }
      case "driver/remove": {
        if (!devices.hosts.has(id)) return refuse(400, "Device not found.");
        if (!devices.record(id).origin) {
          return refuse(400, "This device is set up outside the hub pages and cannot be removed here.");
        }
        const no = await sure();
        if (no) return no;
        const had = screens.using(id);
        await devices.remove(id, who);
        for (const m of had) {
          approvals.set(me.id, m.id, approvals.of(m.id).filter((d) => d !== id));
          screens.dropScreen(m.id);
        }
        return json({ ok: true });
      }

      case "driver/update": {
        // Replace a device from the store with the version the store lists now. Everything decided for it stays.
        if (!devices.hosts.has(id)) return refuse(400, "Device not found.");
        if (!devices.record(id).origin?.store) {
          return refuse(400, "This device was not installed from the store.");
        }
        try {
          // About to act on it, so the list is read now, not from a few minutes ago.
          store.forget();
          await store.list();
        } catch (err) {
          return refuse(400, sentence(err));
        }
        const other = newerFor(id);
        if (!other) return refuse(400, "Already up to date.");
        const no = await sure();
        if (no) return no;
        try {
          const got = await store.download(other.listed.id);
          const pkg = await readPackage(got.bytes);
          if (pkg.about.id !== other.origin.package?.id) {
            throw new Error("what the store lists under that name is no longer the same module");
          }
          const host = await devices.update(id, pkg, {
            origin: { ...storeOrigin(got.module, pkg), added: other.origin.added },
            alsoGranted: advance(got.module),
          }, who);
          return json({ ok: true, id: host.id, version: pkg.about.version });
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
      case "skill/remove": {
        if (!skills.all.has(id)) return refuse(404, "No such skill.");
        if (!skills.origin(id)) {
          return refuse(400, "This skill is included with Skillfully and cannot be removed.");
        }
        const no = await sure();
        if (no) return no;
        try {
          await skills.remove(id, who);
          return json({ ok: true });
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
      case "skill/update": {
        // Replace a skill from the store with the version the store lists now.
        if (!skills.all.has(id)) return refuse(404, "No such skill.");
        if (!skills.origin(id)?.store) return refuse(400, "This skill was not installed from the store.");
        try {
          store.forget();
          await store.list();
        } catch (err) {
          return refuse(400, sentence(err));
        }
        const other = newerSkill(id);
        if (!other) return refuse(400, "Already up to date.");
        const no = await sure();
        if (no) return no;
        try {
          const got = await store.download(other.listed.id, "skill");
          const pkg = await readPackage(got.bytes);
          if (pkg.kind !== "skill" || pkg.about.id !== id) {
            throw new Error("what the store lists under that name is no longer the same skill");
          }
          const skill = await skills.update(
            id,
            pkg,
            { ...storeOrigin(got.module, pkg), added: other.origin.added },
            who,
          );
          return json({ ok: true, id, version: skill.manifest.version });
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
      case "screen/remove": {
        if (!screens.all.has(id)) return refuse(404, "No such screen.");
        if (!screensAdded.origin(id)) {
          return refuse(400, "This screen is included with Skillfully and cannot be removed.");
        }
        const no = await sure();
        if (no) return no;
        try {
          const gone = await screensAdded.remove(id, who);
          return json({ ok: true, roles: gone.roles.length });
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
      case "screen/newer": {
        // Fetch the version of a screen the store lists now, to be looked at. Nothing is replaced by this.
        if (!screens.all.has(id)) return refuse(404, "No such screen.");
        const came = screensAdded.origin(id);
        if (!came?.store) return refuse(400, "This screen was not installed from the store.");
        try {
          // The store first, when it can be reached. A hub with no network still has what it came with.
          let unread: unknown;
          store.forget();
          await store.list().catch((err) => (unread = err));
          if (!newerScreen(id)) {
            const waits = starter.waiting(id);
            if (waits) {
              looking.set(me.id, { pkg: waits.pkg, at: Date.now(), origin: waits.origin });
              return json(screenLooked(waits.pkg));
            }
            if (unread) throw unread;
            return refuse(400, "Already up to date.");
          }
          const got = await store.download(came.store.id, "screen");
          const pkg = await readPackage(got.bytes);
          if (pkg.kind !== "screen" || pkg.about.id !== id) {
            throw new Error("what the store lists under that name is no longer the same screen");
          }
          looking.set(me.id, { pkg, at: Date.now(), from: got.module });
          return json(screenLooked(pkg, got.module));
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
      case "store/fetch": {
        // Download one package from the store and check it against the list. Nothing is added by this.
        if (!devices.canAdd) return refuse(400, NO_PLACE);
        try {
          const what = b.skill === true ? "skill" : b.screen === true ? "screen" : "device";
          const got = await store.download(id, what);
          const pkg = await readPackage(got.bytes);
          if (pkg.about.id !== got.module.id) {
            throw new Error("the package is not the module the store lists");
          }
          if ((pkg.kind ?? "device") !== what) {
            throw new Error("the package is not the kind of thing the store lists it as");
          }
          looking.set(me.id, { pkg, at: Date.now(), from: got.module });
          if (pkg.kind === "skill") return json(skillLooked(pkg, got.module));
          if (pkg.kind === "screen") return json(screenLooked(pkg, got.module));
          return json({
            ok: true,
            upload: pkg.sha256,
            module: pkg.about,
            store: fromStore(got.module),
            screens: couldUse(pkg),
          });
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
      case "module/add": {
        const up = looking.get(me.id);
        if (!up || up.pkg.sha256 !== b.upload || Date.now() - up.at > UPLOAD_KEPT_MS) {
          return refuse(400, "Upload expired. Select the package again.");
        }
        if (up.pkg.kind === "skill") {
          // A skill is kept or it is not: it reaches nothing, so there is nothing to choose for it.
          const no = await sure();
          if (no) return no;
          try {
            const about = up.pkg.about;
            const added = new Date().toISOString();
            const origin: Origin = up.from ? { ...storeOrigin(up.from, up.pkg), added } : {
              from: "file",
              package: { id: about.id, name: about.name, version: about.version },
              sha256: up.pkg.sha256,
              added,
            };
            const skill = await skills.add(up.pkg, origin, deps.taken, who);
            looking.delete(me.id);
            return json({ ok: true, kind: "skill", id: skill.manifest.id, name: skill.manifest.name });
          } catch (err) {
            return refuse(400, sentence(err));
          }
        }
        if (up.pkg.kind === "screen") {
          // A screen is kept or it is not. Adding one gives nobody anything: its devices and who may use it
          // are decided afterward, where they are for every screen.
          const id = up.pkg.about.id;
          const has = screens.all.get(id), came = has ? screensAdded.origin(id) : undefined;
          if (has && !came) {
            return refuse(
              400,
              "This screen is included with Skillfully. A newer one comes with a newer hub.",
            );
          }
          // What was chosen for a new one is checked before anything is kept, so a choice that cannot be
          // made leaves nothing half done. One yes covers the screen and everything chosen for it.
          const chosen = has
            ? { devices: [], grants: [], create: [] }
            : setupOf(up.pkg.manifest as unknown as ScreenManifest, b.setup);
          if (typeof chosen === "string") return refuse(400, chosen);
          const no = await sure();
          if (no) return no;
          try {
            const about = up.pkg.about;
            const added = came?.added ?? new Date().toISOString();
            const origin: Origin = up.origin
              ? up.origin(added)
              : up.from
              ? { ...storeOrigin(up.from, up.pkg), added }
              : {
                from: "file",
                package: { id: about.id, name: about.name, version: about.version },
                sha256: up.pkg.sha256,
                added,
              };
            const screen = has
              ? await screensAdded.update(id, up.pkg, origin, who)
              : await screensAdded.add(up.pkg, origin, deps.taken, who);
            looking.delete(me.id);
            // What the superuser chose for it, done as they would do each on its own page, and on the record
            // the same way: its devices, then what each role may do on it.
            const exists = (plugin: string, ability: string) => screens.abilityExists(plugin, ability);
            const given: string[] = [];
            if (chosen.devices.length) approvals.set(me.id, id, chosen.devices);
            const grant = (
              role: { id?: string; name: string; home?: string; grants?: Record<string, string[]> },
              abilities: string[],
              home = false,
            ) => {
              const saved = accounts.saveRole(me.id, {
                ...role,
                grants: {
                  ...(role.grants ?? {}),
                  [id]: [...new Set([...(role.grants?.[id] ?? []), ...abilities])],
                },
                ...(home && !role.home ? { home: id } : {}),
              }, exists);
              if (saved.ok) given.push(saved.role.name);
            };
            for (const g of chosen.grants) {
              const role = accounts.roles().find((r) => r.id === g.role);
              if (role) grant(role, g.abilities);
            }
            for (const suggested of chosen.create) {
              // A role of that name that is already here is given the abilities. Otherwise it is made.
              grant(
                roleNamed(suggested.name) ?? { name: suggested.name },
                suggested.abilities,
                suggested.home === true,
              );
            }
            return json({
              ok: true,
              kind: "screen",
              id: screen.manifest.id,
              name: screen.manifest.name,
              version: screen.manifest.version,
              replaced: !!has,
              ...(has ? {} : { devices: chosen.devices.length, roles: [...new Set(given)] }),
            });
          } catch (err) {
            return refuse(400, sentence(err));
          }
        }
        // Unless told otherwise a device starts with no access to the network and asks as it goes.
        const reach = String(b.reach ?? "ask").trim();
        const one = /^[A-Za-z0-9.-]{1,253}:[0-9]{1,5}$/.test(reach);
        if (reach !== "ask" && reach !== "lan" && !one) {
          return refuse(400, "Enter an address with a port, for example 192.168.1.50:9999.");
        }
        const wanted = Array.isArray(b.screens) ? b.screens.map(String) : [];
        const can = new Set(couldUse(up.pkg).map((m) => m.id));
        if (wanted.some((sc) => !can.has(sc))) {
          return refuse(400, "One of the selected screens does not support this device.");
        }
        const no = await sure();
        if (no) return no;
        try {
          const about = up.pkg.about;
          const origin: Origin = up.from ? storeOrigin(up.from, up.pkg) : {
            from: "file",
            package: { id: about.id, name: about.name, version: about.version },
            sha256: up.pkg.sha256,
            added: new Date().toISOString(),
          };
          // From the store, it holds what a signed list allows in advance and starts with the store's settings.
          // From a file, it holds nothing unless the superuser chose otherwise.
          const host = await devices.add(
            up.pkg,
            {
              name: String(b.name ?? ""),
              granted: up.from ? advance(up.from) : reach === "ask" ? [] : [reach, "listen"],
              settings: up.from?.settings ?? {},
              origin,
            },
            deps.taken,
            who,
          );
          looking.delete(me.id);
          for (const sc of wanted) {
            approvals.set(me.id, sc, [...approvals.of(sc), host.id]);
            screens.dropScreen(sc);
          }
          return json({ ok: true, id: host.id, name: host.manifest.name });
        } catch (err) {
          return refuse(400, sentence(err));
        }
      }
    }
    return refuse(404, "Not found.");
  }

  /** A page of the log in words, as the address asks for it: which kind, about what, and from where back. */
  const valueNames = new Names({ devices, capabilities: deps.capabilities });
  function logAsked(asked: URLSearchParams) {
    const kind = asked.get("kind") ?? "all";
    const before = Number(asked.get("before"));
    return {
      ok: true,
      ...logPage(log, {
        device: (id) => devices.source(id)?.name,
        value: (at) => valueNames.name(at),
        person: (id) => (/^p_[a-z0-9]+$/.test(id) ? accounts.person(id)?.name : undefined),
        rule: (id) => rules.get(id)?.rule.name,
        screen: (id) => screens.all.get(id)?.manifest.name,
      }, {
        kind: (LOG_KINDS as readonly string[]).includes(kind) ? kind as LogKind : "all",
        device: asked.get("device")?.slice(0, 80) || undefined,
        rule: asked.get("rule")?.slice(0, 80) || undefined,
        trace: asked.get("trace")?.slice(0, 80) || undefined,
        before: Number.isFinite(before) && before > 0 ? before : undefined,
        limit: Number(asked.get("limit")) || 50,
      }),
    };
  }

  /** Answer one request under /admin/api/. The caller has already made sure a superuser is asking. */
  return async function handle(
    req: Request,
    path: string,
    me: Person,
    origin: string,
    session: string,
  ): Promise<Response> {
    if (req.method === "GET") {
      if (path === "store") {
        return await shelf(new URL(req.url).searchParams);
      }
      if (path === "store/screens") {
        // The screens the store lists. Few enough to send whole.
        if (!store.on) return json({ ok: true, on: false, screens: [] });
        try {
          const listed = await store.screens();
          return json(
            { ok: true, on: true, signed: store.signed, screens: listed.map(screenFromStore) },
            200,
            { "cache-control": "no-store" },
          );
        } catch (err) {
          return json({ ok: true, on: true, signed: store.signed, screens: [], message: sentence(err) });
        }
      }
      if (path === "store/skills") {
        // The skills the store lists. Few enough to send whole.
        if (!store.on) return json({ ok: true, on: false, skills: [] });
        try {
          const listed = await store.skills();
          return json({ ok: true, on: true, signed: store.signed, skills: listed.map(skillFromStore) }, 200, {
            "cache-control": "no-store",
          });
        } catch (err) {
          return json({ ok: true, on: true, signed: store.signed, skills: [], message: sentence(err) });
        }
      }
      if (path === "all") return json(await overview(me, session), 200, { "cache-control": "no-store" });
      if (path === "log") {
        return json(logAsked(new URL(req.url).searchParams), 200, { "cache-control": "no-store" });
      }
      if (path === "driver/try") return tryOut(new URL(req.url).searchParams);
      // What the files in the config folder would change. Reading only: applying is a change, made below.
      if (path === "config") {
        return json({ ok: true, ...(await config.overview()), trust: config.trust() }, 200, {
          "cache-control": "no-store",
        });
      }
      return refuse(404, "Not found.");
    }
    if (req.method !== "POST") return refuse(404, "Not found.");
    if (path === "module/inspect") {
      // A file, not JSON. Still only from the hub's own page.
      return notOurPage(req, origin) ?? await inspect(req, me);
    }
    const b = await readJson(req, origin);
    return b instanceof Response ? b : await change(path, b, me, session);
  };
}
