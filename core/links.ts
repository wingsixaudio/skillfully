// Links: that an account on this hub and a person a device knows are the same person.
//
// A device can report a list whose rows are about people, and say which field is the person and which
// their name. That is all a plugin says. What it means is decided here: each person a device knows can be
// added as an account, or linked to one the hub already has.
//
// The account is the hub's and stays the one thing everything else is kept against. A link is beside it:
// take the link away, or the device, and the account is as it was. Someone a device has never heard of has
// an account like anyone's.
//
// Nothing here knows what kind of device it is reading. It looks for lists that say they are about people.

import type { DatabaseSync } from "node:sqlite";
import type { Row } from "../contract/mod.ts";
import type { Accounts, Outcome, Person } from "./accounts.ts";
import type { Capabilities } from "./capabilities.ts";
import type { Log } from "./log.ts";
import type { Source } from "./source.ts";

export interface Link {
  person: string;
  device: string;
  /** What the device knows the person by. */
  external: string;
  made: string;
}
/** Someone a device knows. */
export interface Known {
  device: string;
  deviceName: string;
  external: string;
  name: string;
}
const no = (code: string, message: string) => ({ ok: false as const, code, message });
/** How many people from devices are put in front of a superuser at once. */
const OFFERED_MOST = 500;

export class Links {
  constructor(
    private db: DatabaseSync,
    private log: Log,
    private deps: { accounts: Accounts; capabilities: Capabilities; sources: () => Source[] },
  ) {
    // One account for each person a device knows, and one person on a device for each account.
    db.exec(`
      CREATE TABLE IF NOT EXISTS links (
        person TEXT NOT NULL, device TEXT NOT NULL, external TEXT NOT NULL, made TEXT NOT NULL,
        PRIMARY KEY (device, external), UNIQUE (person, device));
    `);
  }

  #note(type: string, by: string, person: string, device: string) {
    // The device and who is linked, by their IDs. Never a name, and not what the device knows them by.
    this.log.append({ type, source: "core", subject: person, actor: by, via: "accounts", data: { device } });
  }

  all(): Link[] {
    return this.db.prepare("SELECT person, device, external, made FROM links ORDER BY made")
      .all() as unknown as Link[];
  }
  of(person: string): Link[] {
    return this.all().filter((l) => l.person === person);
  }

  /**
   * Everyone the devices say they know, once each for a device, in the order of their names. A person in two
   * of a device's lists, or in one list twice, is one person. A row with nothing to know them by is passed over.
   */
  known(): Known[] {
    const out = new Map<string, Known>();
    for (const source of this.deps.sources()) {
      if (source.status !== "running") continue;
      for (const p of this.deps.capabilities.promised(source.capabilities)) {
        const says = p.def.people;
        const rows = says && source.state.get(p.key);
        if (!says || !Array.isArray(rows)) continue;
        for (const row of rows as Row[]) {
          const external = row[says.id], name = row[says.name];
          if (typeof external !== "string" || !external || typeof name !== "string" || !name.trim()) continue;
          const key = `${source.id}\n${external}`;
          if (!out.has(key)) {
            out.set(key, {
              device: source.id,
              deviceName: source.name,
              external,
              name: name.trim().slice(0, 60),
            });
          }
        }
      }
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name) || a.device.localeCompare(b.device));
  }

  /** Those a device knows who have no account linked to them yet: who could be added, or linked. */
  offered(): Known[] {
    const linked = new Set(this.all().map((l) => `${l.device}\n${l.external}`));
    return this.known().filter((k) => !linked.has(`${k.device}\n${k.external}`)).slice(0, OFFERED_MOST);
  }

  /** An account's links as a page shows them: which device, and whether that device lists the person now. */
  shown(person: string): { device: string; deviceName: string; listed: boolean }[] {
    const known = this.known();
    return this.of(person).map((l) => {
      const source = this.deps.sources().find((s) => s.id === l.device);
      return {
        device: l.device,
        deviceName: source?.name ?? "A device that was removed",
        listed: known.some((k) => k.device === l.device && k.external === l.external),
      };
    });
  }

  #find(device: unknown, external: unknown): Known | undefined {
    return this.known().find((k) => k.device === device && k.external === external);
  }

  /** Say that an account and a person a device knows are the same person. */
  link(by: string, person: unknown, device: unknown, external: unknown): Outcome<{ person: Person }> {
    const account = typeof person === "string" ? this.deps.accounts.person(person) : null;
    if (!account || account.kind !== "person") return no("not_found", "Account not found.");
    const known = this.#find(device, external);
    if (!known) return no("not_found", "That person is no longer listed by the device.");
    const links = this.all();
    if (links.some((l) => l.device === known.device && l.external === known.external)) {
      return no("taken", `${known.name} is already linked to an account.`);
    }
    if (links.some((l) => l.device === known.device && l.person === account.id)) {
      return no(
        "taken",
        `${account.name} is already linked to someone on ${known.deviceName}. Unlink first.`,
      );
    }
    this.db.prepare("INSERT INTO links (person, device, external, made) VALUES (?, ?, ?, ?)").run(
      account.id,
      known.device,
      known.external,
      new Date().toISOString(),
    );
    this.#note("skillfully.person.linked", by, account.id, known.device);
    return { ok: true, person: account };
  }

  /** Add an account for a person a device knows, and link the two, as one step. */
  add(by: string, device: unknown, external: unknown): Outcome<{ person: Person }> {
    const known = this.#find(device, external);
    if (!known) return no("not_found", "That person is no longer listed by the device.");
    if (this.all().some((l) => l.device === known.device && l.external === known.external)) {
      return no("taken", `${known.name} is already linked to an account.`);
    }
    const added = this.deps.accounts.addPerson(by, known.name);
    if (!added.ok) {
      return added.code === "bad_name" && /already in use/.test(added.message)
        ? no("name_taken", `There is already an account called ${known.name}. Link it instead.`)
        : added;
    }
    return this.link(by, added.person.id, known.device, known.external);
  }

  /** Take a link away. The account stays exactly as it is. */
  unlink(by: string, person: unknown, device: unknown): Outcome<Record<never, never>> {
    const had = this.all().find((l) => l.person === person && l.device === device);
    if (!had) return no("not_found", "Link not found.");
    this.db.prepare("DELETE FROM links WHERE person = ? AND device = ?").run(had.person, had.device);
    this.#note("skillfully.person.unlinked", by, had.person, had.device);
    return { ok: true };
  }
}
