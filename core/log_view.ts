// The log as a superuser reads it on a page.
//
// The log itself is the record: one entry for each thing that happened, kept as it was written. This puts
// each entry into a few words for a person: what happened, to what, who asked, and the heart of it, which is
// the change made or the reason it was not. Nothing here changes the log, and the entry's own data goes
// along whole, so the words can always be checked against it.
//
// Words are found two ways. The kinds of entry people meet most are named here. Any other kind is said from
// its own type, so an entry added to the hub later is still shown, and never hidden for want of a name.

import type { At } from "./automations/evaluate.ts";
import type { Log, LogEntry } from "./log.ts";

export const LOG_KINDS = ["all", "changes", "problems", "automations", "devices", "people", "agent"] as const;
export type LogKind = typeof LOG_KINDS[number];

/** One entry of the log, in words. */
export interface LogLine {
  seq: number;
  time: string;
  /** The entry's own type, without the "skillfully." every type begins with. */
  type: string;
  /** What happened, in a few words. */
  title: string;
  /** What it happened to: a value on a device, a device, a rule, a person. */
  about?: string;
  /** Who or what asked for it. */
  by?: string;
  /** What it was asked through: a screen, the admin pages. */
  through?: string;
  /** The heart of it: the change that was made, or why it was not. */
  detail?: string;
  /** Something failed, was refused or needs looking at. */
  problem: boolean;
  /** Shared by every entry that came of one request. */
  trace: string;
  /** The entry's own data, whole. */
  data: Record<string, unknown>;
}

export interface LogQuery {
  kind?: LogKind;
  /** Only entries about this device. */
  device?: string;
  /** Only entries about this rule. */
  rule?: string;
  /** Only entries that came of this one request. */
  trace?: string;
  /** Only entries older than this one. */
  before?: number;
  limit?: number;
}

/** What the words are made from. Each answers nothing when it does not know, and the ID is shown as it is. */
export interface LogNames {
  /** A device's name, by its ID. */
  device(id: string): string | undefined;
  /** A value's name, with its device's. */
  value(at: At): string;
  /** A person's name, by their ID. */
  person(id: string): string | undefined;
  /** A rule's name, by its ID. */
  rule(id: string): string | undefined;
  /** A screen's name, by its ID. */
  screen(id: string): string | undefined;
}

/** The most entries one page holds, and the most gone through to fill it. */
const PAGE_MAX = 200, SCAN_MAX = 20_000;

/** What the kinds of entry people meet most are called. `!` in front marks trouble. */
const TITLES: Record<string, string> = {
  "command.sent": "Requested",
  "command.confirmed": "Changed",
  "command.moved": "Moved",
  "command.done": "Action run",
  "command.blocked": "!Blocked",
  "command.rejected": "!Rejected",
  "command.failed": "!Failed",
  "state.changed": "Changed at the device",
  "state.moved": "Moved at the device",
  "automation.fired": "Automation ran",
  "automation.would": "Automation tested",
  "automation.finished": "Automation finished",
  "automation.cancelled": "Automation stopped early",
  "automation.failed": "!Automation step failed",
  "automation.skipped": "Automation skipped",
  "automation.missed": "!Automation missed its time",
  "automation.late": "Automation running late",
  "automation.late_cancelled": "Late run canceled",
  "automation.proposed": "Automation saved for approval",
  "automation.approved": "Automation approved",
  "automation.removed": "Automation removed",
  "automation.paused": "Automations paused",
  "automation.resumed": "Automations resumed",
  "automation.left": "Automations left off at start",
  "automation.saved_removed": "Saved values removed",
  "plugin.added": "Device added",
  "plugin.removed": "Device removed",
  "plugin.updated": "Device updated",
  "plugin.started": "Device started",
  "plugin.ready": "Device ready",
  "plugin.stopped": "Device stopped",
  "plugin.crashed": "!Device crashed",
  "plugin.failed": "!Device failed",
  "plugin.quarantined": "!Device stopped by the hub",
  "plugin.invalid": "!Device sent something invalid",
  "plugin.limit": "!Device went over a limit",
  "plugin.health": "Health changed",
  "plugin.mode": "Control changed",
  "plugin.on": "Device enabled",
  "plugin.off": "Device disabled",
  "plugin.asked": "Permission requested",
  "plugin.allowed": "Permission allowed",
  "plugin.refused": "!Permission blocked",
  "plugin.settings": "Settings changed",
  "plugin.event": "Device event",
  "signin.failed": "!Sign-in failed",
  "signin.locked": "!Sign-in locked",
  "session.started": "Signed in",
  "session.revoked": "Signed out",
  "hub.started": "Hub started",
  "hub.stopped": "Hub stopped",
  "hub.claimed": "Hub claimed",
  "agent.asked": "Agent asked",
  "agent.answered": "Agent answered",
  "agent.failed": "!Agent failed",
  "agent.looked": "Agent looked",
  "agent.proposed": "Agent proposed a change",
  "agent.approved": "Agent's change approved",
  "agent.declined": "Agent's change declined",
  "document.saved": "Document saved",
  "document.removed": "Document removed",
  "document.refused": "!Document refused",
  "update.started": "Update started",
  "update.failed": "!Update failed",
  "update.refused": "!Update refused",
};
/** What the first part of a type is called on a page, where it is not the word itself. */
const NOUNS: Record<string, string> = {
  plugin: "Device",
  command: "Request",
  state: "Value",
  signin: "Sign-in",
};
/** A kind of entry with no name here that is still plainly trouble, by what its type says. */
const TROUBLE = /fail|refus|reject|crash|invalid|locked|blocked|quarantin|unreadable|missed|limit/;

/** What an entry is called, and whether it is trouble. */
export function titleOf(type: string): { title: string; problem: boolean } {
  const known = TITLES[type];
  if (known) {
    return known.startsWith("!")
      ? { title: known.slice(1), problem: true }
      : { title: known, problem: false };
  }
  const [first, ...rest] = type.split(".");
  const noun = NOUNS[first] ?? first.charAt(0).toUpperCase() + first.slice(1);
  const did = rest.join(" ").replaceAll("_", " ");
  return { title: did ? `${noun} ${did}` : noun, problem: TROUBLE.test(type) };
}

/** Which of the page's kinds an entry belongs to. Trouble is its own kind as well as whatever it is about. */
function kindOf(type: string): Exclude<LogKind, "all" | "problems"> | "hub" {
  const first = type.slice(0, type.indexOf(".") < 0 ? type.length : type.indexOf("."));
  if (first === "command" || first === "state") return "changes";
  if (first === "automation") return "automations";
  if (first === "plugin") return "devices";
  if (["person", "signin", "session", "role", "secret", "policy", "admin"].includes(first)) return "people";
  return first === "agent" ? "agent" : "hub";
}

/** A value as it is written on a page: short, and never more than a line. */
function shown(v: unknown): string {
  if (v === undefined || v === null) return "nothing";
  if (typeof v === "boolean") return v ? "on" : "off";
  // To a tenth where that is fine enough, as a fader's level is read. The entry itself has it exactly.
  if (typeof v === "number") {
    return String(Math.abs(v) >= 10 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100);
  }
  const text = typeof v === "string" ? v : JSON.stringify(v);
  return text.length > 60 ? text.slice(0, 57) + "…" : text;
}
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const count = (n: unknown, one: string, many: string) => (n === 1 ? `1 ${one}` : `${Number(n) || 0} ${many}`);

/** The one value a change at the device was about, when it was about one: its name, and before and after. */
function oneChange(d: Record<string, unknown>): { key: string; before: unknown; value: unknown } | undefined {
  const changes = d.changes && typeof d.changes === "object" ? Object.entries(d.changes) : [];
  if (changes.length !== 1) return undefined;
  const [key, change] = changes[0];
  return change && typeof change === "object" && "value" in change
    ? { key, before: (change as { before?: unknown }).before, value: (change as { value: unknown }).value }
    : { key, before: undefined, value: change };
}

/** The heart of an entry, from its data: the change that was made, or why it was not. */
function detailOf(type: string, d: Record<string, unknown>, device: string): string | undefined {
  const why = text(d.message) ?? text(d.why) ?? text(d.problem) ?? text(d.error) ?? text(d.reason);
  switch (type) {
    case "command.sent":
      return `to ${shown(d.requested)}`;
    case "command.confirmed":
      return `${shown(d.before)} → ${shown(d.value)}` +
        // The device may settle on something other than what was asked: the nearest step it has.
        (d.adjusted === true && shown(d.requested) !== shown(d.value)
          ? ` (asked for ${shown(d.requested)})`
          : "");
    case "command.moved":
    case "state.moved":
      return `${shown(d.from)} → ${shown(d.value)}` +
        (d.steps ? ` in ${count(d.steps, "step", "steps")}` : "");
    case "command.blocked":
    case "command.rejected":
    case "command.failed":
      return (d.requested !== undefined ? `to ${shown(d.requested)}: ` : "") + (why ?? "no reason given");
    case "state.changed": {
      // One value changed at the device is said like any other change: what it was, and what it is.
      const one = oneChange(d);
      if (one && device) return `${shown(one.before)} → ${shown(one.value)}`;
      return count(d.count ?? Object.keys(d.changes ?? {}).length, "value", "values") +
        (d.foundBy === "resync" ? ", found on reading it again" : "");
    }
    case "automation.fired":
      return why;
    case "automation.would": {
      const writes = Array.isArray(d.writes) ? d.writes : [];
      return `Would have done ${count(writes.length, "thing", "things")}. Nothing was sent`;
    }
    case "automation.finished":
      return `${count(d.steps, "step", "steps")}` +
        (typeof d.ms === "number" ? ` in ${Math.round(d.ms)} ms` : "");
    case "automation.failed":
      return [text(d.doing), why].filter(Boolean).join(": ") || undefined;
    case "automation.skipped":
      return (why ?? "") +
          (typeof d.count === "number" && d.count > 1 ? ` (${d.count} times this minute)` : "") || undefined;
    case "plugin.health":
      return [
        [text(d.before), text(d.status)].filter(Boolean).join(" → "),
        text(d.message),
      ].filter(Boolean).join(": ") || undefined;
    case "plugin.started":
      return [
        text(d.version) ? `Version ${d.version}` : "",
        d.mode === "act" ? "control enabled" : d.mode === "listen" ? "read-only" : "",
        typeof d.restarts === "number" && d.restarts > 0 ? count(d.restarts, "restart", "restarts") : "",
      ].filter(Boolean).join(", ") || undefined;
    case "plugin.event": {
      // A device's own words: its name for what happened, and what it said of it, as written.
      const said = d.detail === undefined ? "" : shown(d.detail);
      return [text(d.name), said].filter(Boolean).join(": ") || undefined;
    }
    case "plugin.mode":
      return d.mode === "act" ? "Control enabled" : d.mode === "listen" ? "Read-only" : text(d.mode);
  }
  return why;
}

/** One entry in words. */
export function lineOf(e: LogEntry, names: LogNames): LogLine {
  const type = e.type.replace(/^skillfully\./, "");
  const said = titleOf(type);
  // A skill and a screen are added, replaced and removed as a device is, and each is said to be what it is.
  const skill = e.data.kind === "skill" || e.data.kind === "screen"
    ? /^plugin\.(added|updated|removed)$/.exec(type)?.[1]
    : undefined;
  const title = skill ? `${e.data.kind === "screen" ? "Screen" : "Skill"} ${skill}` : said.title,
    problem = said.problem;
  const subject = e.subject ?? "";
  const colon = subject.indexOf(":");
  const head = colon > 0 ? subject.slice(0, colon) : subject;
  const deviceName = head ? names.device(head) : undefined;
  let about: string | undefined;
  const rule = /^hub:automation\/(?:enabled|run|active)\/([^/]+)$/.exec(subject);
  if (rule) about = text(e.data.name) ?? names.rule(rule[1]) ?? rule[1];
  else if (colon > 0 && deviceName !== undefined) {
    about = names.value({ device: head, key: subject.slice(colon + 1) });
  } else if (deviceName !== undefined) {
    // A change at the device is written against the device. Where it was one value, that value is what it is about.
    const one = type === "state.changed" ? oneChange(e.data) : undefined;
    about = one ? names.value({ device: head, key: one.key }) : deviceName;
  } else if (skill) about = text(e.data.name) ?? subject;
  else if (subject) about = names.person(subject) ?? names.screen(subject) ?? subject;

  let by: string | undefined;
  const actor = e.actor ?? "";
  if (actor.startsWith("automation/")) {
    // A rule's own entries are about the rule already. Said again as who did it only where it acted on something else.
    if (!rule) by = `Automation: ${names.rule(actor.slice(11)) ?? actor.slice(11)}`;
  } else if (actor && actor !== "hub" && actor !== "core" && actor !== head) {
    // A device's own news is about that device already, and is not said to be by it as well.
    by = names.person(actor) ?? names.device(actor) ?? actor;
  }
  const via = e.via ?? "";
  const through = !via || via === "automation" || via === "accounts"
    ? undefined
    : via === "admin"
    ? "Admin"
    : via === "board"
    ? "At the device"
    : via === "agent"
    ? "Agent"
    : names.screen(via) ?? via;
  const detail = detailOf(type, e.data, deviceName !== undefined ? head : "");
  return {
    seq: e.seq,
    time: e.time,
    type,
    title,
    ...(about ? { about } : {}),
    // Someone signing in is both who and what it is about. Said once.
    ...(by && by !== about ? { by } : {}),
    ...(through ? { through } : {}),
    ...(detail ? { detail: detail.length > 300 ? detail.slice(0, 297) + "…" : detail } : {}),
    problem,
    trace: e.traceid,
    data: e.data,
  };
}

/**
 * A page of the log, newest first. The newest thousand entries are held in memory and cost nothing to go
 * through. Further back they are read from the disk a few hundred at a time, and no more than twenty
 * thousand for one page: `before` in the answer says where the next page starts, and is left out at the
 * log's beginning.
 */
export function logPage(
  log: Log,
  names: LogNames,
  q: LogQuery,
): { lines: LogLine[]; before?: number; scanned: number } {
  const limit = Math.min(Math.max(Math.floor(q.limit ?? 50) || 50, 1), PAGE_MAX);
  const kind = q.kind && LOG_KINDS.includes(q.kind) ? q.kind : "all";
  const ruleSubject = q.rule ? `hub:automation/enabled/${q.rule}` : "";
  const ruleActor = q.rule ? `automation/${q.rule}` : "";
  const wanted = (e: LogEntry): boolean => {
    const subject = e.subject ?? "";
    if (q.device) {
      const colon = subject.indexOf(":");
      if ((colon > 0 ? subject.slice(0, colon) : subject) !== q.device && e.actor !== q.device) return false;
    }
    // What a rule did to a device is that rule's doing, and is found with it.
    if (q.rule && subject !== ruleSubject && e.actor !== ruleActor) return false;
    const type = e.type.replace(/^skillfully\./, "");
    // A request is shown by what became of it: changed, moved, blocked, rejected or failed. The asking is
    // one more line that says nothing new, so it is shown only with the rest of its own request.
    if (type === "command.sent" && !q.trace) return false;
    if (kind === "all") return true;
    return kind === "problems" ? titleOf(type).problem : kindOf(type) === kind;
  };
  const found: LogEntry[] = [];
  let before = typeof q.before === "number" && q.before > 0 ? Math.floor(q.before) : undefined;
  let scanned = 0, more = true;
  while (found.length < limit && scanned < SCAN_MAX) {
    const most = before === undefined && !q.trace ? 1000 : 500;
    const batch = log.read({ newest: true, limit: most, beforeSeq: before, traceid: q.trace || undefined });
    if (!batch.length) {
      more = false;
      break;
    }
    for (let i = batch.length - 1; i >= 0; i--) {
      scanned++;
      before = batch[i].seq;
      if (wanted(batch[i])) found.push(batch[i]);
      if (found.length >= limit) break;
    }
    if (found.length < limit && batch.length < most) more = false;
    if (!more) break;
  }
  // The very first entry has nothing before it.
  if (before !== undefined && before <= 1) more = false;
  return {
    lines: found.map((e) => lineOf(e, names)),
    ...(more && before !== undefined ? { before } : {}),
    scanned,
  };
}
