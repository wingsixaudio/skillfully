// The values a rule could name, for the page where someone chooses one.
//
// Everything the hub has, searched by what was typed and narrowed to what a row needs: something to read,
// something to set, an action to run. It also says what a value's numbered parts are, which is what a range
// is made from, and answers for the names a rule being edited already has. It reads devices and what their
// values are. It knows nothing about running rules.

import type { Capabilities } from "../capabilities.ts";
import type { Value, ValueDef } from "../../contract/mod.ts";
import type { Devices } from "../devices.ts";
import { HUB_DEVICE, type HubDevice } from "../hub_device.ts";
import type { Source } from "../source.ts";
import type { Ref } from "./format.ts";
import type { Names } from "./naming.ts";
import { namesOf } from "./ranges.ts";

/** A value as a page offers it to choose from. */
export interface ValueAbout {
  device: string;
  deviceName: string;
  key: string;
  label: string;
  kind: "number" | "text" | "boolean" | "trigger";
  writable: boolean;
  unit?: string;
  /** Set when a text value holds a date and time, so a rule can run before or after it. */
  format?: "date-time";
  min?: number;
  max?: number;
  options?: string[];
  now?: Value;
  /** No other device has a value of this name, so a rule can leave the device out. */
  only: boolean;
  /** The name with its numbered parts in braces, and what each is here: what a range is made from. */
  pattern?: string;
  parts?: { name: string; at: number }[];
  /** One of the device's meters: how something reads right now. A rule can compare it and nothing else. */
  meter?: true;
  /** Answering for a name with a range: how many values it stands for, and which one it was asked as. */
  ranged?: number;
  asked?: number;
}
/** How many values one search answers with. */
const VALUES_SHOWN = 40;

export class Catalog {
  constructor(
    private deps: { devices: Devices; capabilities: Capabilities; hubDevice: HubDevice },
    private names: Names,
  ) {}

  /** One value as it is offered to choose: what it is called, what it holds, and what can be done with it. */
  about(source: Source, key: string, sources: Source[]): ValueAbout | null {
    const { capabilities, hubDevice } = this.deps;
    const found = capabilities.resolve(source.capabilities, key);
    if (!found) {
      const meter = capabilities.meter(source.capabilities, key);
      if (!meter) return null;
      return {
        device: source.id,
        deviceName: source.name,
        key,
        label: (this.names.described(source, key) || key).slice(0, 120),
        kind: "number",
        writable: false,
        meter: true,
        ...(meter.def.unit ? { unit: meter.def.unit } : {}),
        min: meter.min,
        max: meter.max,
        only: sources.filter((s) => capabilities.meter(s.capabilities, key)).length === 1,
        ...this.parts(key, meter.def.key),
      };
    }
    // A list is for a screen to show. A rule reads the plain values a device offers beside it.
    if (found.def.kind === "list") return null;
    const hub = source.id === HUB_DEVICE;
    const [kind, what, name] = key.split("/");
    const titled = (k: string) => {
      const t = source.state.get(`${k}/title`);
      return typeof t === "string" && t ? t : "";
    };
    let label = titled(key) || this.names.described(source, key);
    if (hub && kind === "automation") {
      const rule = name ? titled(`automation/enabled/${name}`) || name : "";
      label = what === "run"
        ? `Run ${rule}`
        : what === "enabled"
        ? `${rule}: enabled`
        : what === "active"
        ? `${rule}: running`
        : name
        ? `Pause group ${name}`
        : "Pause all automations";
    } else if (hub && kind === "device") {
      label = `${titled(`device/connected/${name}`) || name}: ${
        what === "connected" ? "connected" : "status"
      }`;
    }
    // What it can be, where that is a few fixed words: a tag that is a choice, or a value its kind of
    // device says is one of a set.
    const options = hub && kind === "tag" && what === "choice"
      ? hubDevice.tag(name)?.options
      : (found as { choices?: { value: string }[] }).choices?.map((c) => c.value);
    const held = source.state.get(key);
    const now = Array.isArray(held) ? undefined : held;
    return {
      device: source.id,
      deviceName: source.name,
      key,
      label: label.slice(0, 120),
      kind: found.def.kind as Exclude<ValueDef["kind"], "list">,
      writable: found.def.writable,
      ...(found.def.unit ? { unit: found.def.unit } : {}),
      ...(found.def.format ? { format: found.def.format } : {}),
      ...(found.min !== undefined ? { min: found.min } : {}),
      ...(found.max !== undefined ? { max: found.max } : {}),
      ...(options ? { options } : {}),
      ...(now !== undefined ? { now: typeof now === "string" ? now.slice(0, 80) : now } : {}),
      only: sources.filter((s) => capabilities.resolve(s.capabilities, key)).length === 1,
      ...this.parts(key, found.def.key),
    };
  }

  /** The numbered parts of a value's name, from how its kind of value is named. */
  parts(key: string, shape: string): { pattern?: string; parts?: { name: string; at: number }[] } {
    const [cap, ...rest] = key.split("/");
    const named = shape.split("/");
    const parts = named.flatMap((part, i) => {
      const at = Number(rest[i]);
      return part.startsWith("{") && Number.isInteger(at) && at >= 1
        ? [{ name: part.slice(1, -1), at, i }]
        : [];
    });
    if (!parts.length) return {};
    const pattern = [cap, ...rest.map((x, i) => parts.some((p) => p.i === i) ? named[i] : x)].join("/");
    return { pattern, parts: parts.map(({ name, at }) => ({ name, at })) };
  }

  /**
   * The values a rule could name, for a page that lets someone choose one: searched by what was typed, a
   * page of them at a time. `use` narrows them to what can be read, set or run. Given `refs`, it answers
   * for exactly those, which is how a rule being edited shows its values by name.
   */
  values(q: { find?: string; device?: string; use?: string; refs?: (Ref | null)[] }): {
    values: ValueAbout[];
    total: number;
    devices: { id: string; name: string }[];
  } {
    const { capabilities } = this.deps;
    // The hub's own values first: tags, and how devices and rules are doing, are what most rules name.
    const all = this.deps.devices.sources();
    const sources = [...all.filter((s) => s.id === HUB_DEVICE), ...all.filter((s) => s.id !== HUB_DEVICE)];
    const devices = sources.map((s) => ({ id: s.id, name: s.name }));
    if (q.refs) {
      const values: ValueAbout[] = [];
      q.refs.slice(0, 200).forEach((ref, asked) => {
        if (!ref) return;
        // A name with a range is answered for by the first value it stands for, and said as the range.
        const names = namesOf(ref);
        const key = names[0];
        const having = ref.device
          ? sources.filter((s) => s.id === ref.device)
          : sources.filter((s) =>
            capabilities.resolve(s.capabilities, key) || capabilities.meter(s.capabilities, key)
          );
        const about = having.length === 1 ? this.about(having[0], key, sources) : null;
        if (!about) return;
        if (ref.range) {
          const of = { key: ref.key, range: ref.range, count: names.length };
          about.label = this.names.described(having[0], key, of) || about.label;
          about.ranged = names.length;
        }
        values.push({ ...about, asked });
      });
      return { values, total: values.length, devices };
    }
    const words = (q.find ?? "").slice(0, 80).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const fits = (v: ValueAbout) =>
      q.use === "run"
        ? v.kind === "trigger"
        : q.use === "write"
        ? v.writable && v.kind !== "trigger"
        : v.kind !== "trigger";
    const values: ValueAbout[] = [];
    let total = 0;
    for (const source of sources) {
      if (q.device && source.id !== q.device) continue;
      const keys = new Set<string>();
      for (const key of source.state.keys()) {
        // What only describes another value is not offered by itself: a title, a button's options.
        const up = key.slice(0, key.lastIndexOf("/"));
        const upIs = capabilities.resolve(source.capabilities, up);
        if (/\/(title|options|group)$/.test(key) && (upIs || source.state.has(up))) {
          // A button holds nothing, so it is found by what is kept beside it.
          if (upIs?.def.kind === "trigger") keys.add(up);
          continue;
        }
        keys.add(key);
        if (source.id === HUB_DEVICE && key.startsWith("automation/enabled/")) {
          keys.add(`automation/run/${key.split("/")[2]}`);
        }
      }
      // A button with nothing beside it and no part of its name that varies.
      for (const cap of Object.keys(source.capabilities)) {
        for (const def of capabilities.get(cap)?.def.values ?? []) {
          if (def.kind === "trigger" && !def.key.includes("{")) keys.add(`${cap}/${def.key}`);
        }
      }
      // Its meters are not among what it holds. They are offered where something is read, to be compared.
      if (q.use !== "write" && q.use !== "run") {
        for (const m of capabilities.metersOf(source)) keys.add(m.key);
      }
      // Of the hub's own, tags first: they are what a team made to be named.
      const rank = (key: string) => key.startsWith("tag/") ? 0 : key.startsWith("automation/") ? 1 : 2;
      const ordered = source.id === HUB_DEVICE ? [...keys].sort((a, b) => rank(a) - rank(b)) : keys;
      for (const key of ordered) {
        const about = this.about(source, key, sources);
        if (!about || !fits(about)) continue;
        const text = `${about.label} ${key} ${source.name}`.toLowerCase();
        if (!words.every((w) => text.includes(w))) continue;
        total++;
        if (values.length < VALUES_SHOWN) values.push(about);
      }
    }
    return { values, total, devices };
  }
}
