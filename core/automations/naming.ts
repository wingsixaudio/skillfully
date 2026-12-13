// What a value is called when a rule is read back to people.
//
// A value is said by its own title where it has one, by what kind of value it is and which one where it has
// not ("Send level (input 1, bus 1)"), and by its range where a rule names it with one ("input 1 to 8"). A
// part of its name that the device chose is said as the device wrote it ("Section fader (dca 3)").
// Nothing here knows how a rule runs: it reads devices and what their values are, and gives back words.

import type { Capabilities } from "../capabilities.ts";
import type { Devices } from "../devices.ts";
import { HUB_DEVICE } from "../hub_device.ts";
import type { Source } from "../source.ts";
import type { At } from "./evaluate.ts";
import type { Ranged } from "./ranges.ts";

export class Names {
  constructor(private deps: { devices: Devices; capabilities: Capabilities }) {}

  name = (at: At): string => {
    const source = this.deps.devices.source(at.device);
    // Written out from a name with a range, it is said as that: "Mute (input 1 to 8)".
    if (at.of && at.of.count > 1 && source) {
      const words = this.described(source, at.key, at.of) || at.of.key;
      return at.device === HUB_DEVICE ? words : `${words} on ${source.name}`;
    }
    // Another rule is named by its own name, whichever of its values is meant.
    const other = at.device === HUB_DEVICE ? /^automation\/(run|active)\/([^/]+)$/.exec(at.key) : null;
    if (other) {
      const called = source?.state.get(`automation/enabled/${other[2]}/title`);
      const rule = typeof called === "string" && called ? called : other[2];
      return other[1] === "run" ? rule : `${rule} running`;
    }
    const title = source?.state.get(`${at.key}/title`);
    // How a device is doing is held under the device's id, and reads better under its name.
    const words = typeof title !== "string" || !title
      ? (source && this.described(source, at.key)) || at.key
      : at.device === HUB_DEVICE && at.key.startsWith("device/connected/")
      ? `the connection to ${title}`
      : title;
    return at.device === HUB_DEVICE || !source ? words : `${words} on ${source.name}`;
  };

  /**
   * A value with no title of its own, by what kind of value it is and which one: "Send level (input 1,
   * bus 1)" for console/input/1/bus/1/level. Nothing when its kind is not known.
   */
  /** As #name, for a rule with for_each said as a whole: the part each copy fills in is "each bus". */
  nameEach = (at: At): string => {
    const source = this.deps.devices.source(at.device);
    if (!at.of?.each || !source) return this.name(at);
    const words = this.described(source, at.key, at.of, true) || at.of.key;
    return at.device === HUB_DEVICE ? words : `${words} on ${source.name}`;
  };

  described(source: Source, key: string, of?: Ranged, whole = false): string {
    const found = this.deps.capabilities.resolve(source.capabilities, key) ??
      this.deps.capabilities.meter(source.capabilities, key);
    if (!found) return "";
    const parts = key.split("/").slice(1), shape = found.def.key.split("/");
    // Where the name was written with a range, that part is said as the range and not as this one number.
    const written = of?.key.split("/").slice(1) ?? [];
    const span = (i: number): string => {
      const range = of?.range[(/^\{(.+)\}$/.exec(written[i] ?? "") ?? [])[1] ?? ""];
      if (!range) return parts[i];
      if (!Array.isArray(range)) {
        return range.from === range.to ? String(range.from) : `${range.from} to ${range.to}`;
      }
      return range.length > 4
        ? `${range.slice(0, 3).join(", ")} and ${range.length - 3} more`
        : range.join(", ");
    };
    const each = (i: number) =>
      whole && of?.each?.includes((/^\{(.+)\}$/.exec(written[i] ?? "") ?? [])[1] ?? "");
    // A part the device names itself already says what it is, and such parts read together: "dca 3", not
    // "sort dca, which 3".
    const named = new Set((found.def as { names?: string[] }).names ?? []);
    const which: string[] = [];
    let together = false;
    shape.forEach((part, i) => {
      // A fixed word between two things the device names keeps them apart: "main st, mtx 1".
      if (!part.startsWith("{")) return void (together = false);
      const name = part.slice(1, -1);
      const own = named.has(name) && !each(i);
      const words = each(i) ? `each ${name}` : own ? span(i) : `${name} ${span(i)}`;
      if (own && together) which[which.length - 1] += ` ${words}`;
      else which.push(words);
      together = own;
    });
    return which.length ? `${found.def.title} (${which.join(", ")})` : found.def.title;
  }
}
