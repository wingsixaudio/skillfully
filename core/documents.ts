// A place for a screen to keep documents.
//
// A screen runs in a sandbox with nowhere of its own to keep anything. Some screens are made of something
// a person, or an agent, puts together: a canvas of buttons, a set list, a layout. The hub keeps those for
// it, as small JSON files under config/screens/<screen>/ in the data folder, one file per document, in the
// same stable form as every other config file. A person or an agent can read and write them there too.
//
// To the hub a document is data and nothing else. It is checked for being a JSON object of a sensible size
// and is never read for meaning: what is in it is the screen's business, and the screen checks it. Who may
// read and who may change a screen's documents is decided the way everything about a screen is: by what
// the screen says it uses, and which of its abilities a person's roles switch on.

import * as fs from "node:fs/promises";
import { stable } from "./config.ts";

export interface Doc {
  id: string;
  doc: Record<string, unknown>;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_BYTES = 64 * 1024;
export const MAX_DOCS = 200;

export class Documents {
  #dir: string | undefined;
  /** A hub with no data folder keeps them for as long as it runs. */
  #held = new Map<string, Map<string, Record<string, unknown>>>();

  constructor(dataDir: string | undefined) {
    this.#dir = dataDir ? `${dataDir}/config/screens` : undefined;
  }

  /** Whether something can be kept under this name for this screen, and why not when it cannot. */
  static problem(screen: string, id: unknown, doc: unknown): string | null {
    if (!ID.test(screen)) return "this screen cannot keep documents";
    if (typeof id !== "string" || !ID.test(id)) {
      return "a document's name is lower-case letters, digits and dashes, 64 at most";
    }
    if (doc === undefined) return null;
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return "a document is a JSON object";
    let text: string;
    try {
      text = stable(doc);
    } catch {
      return "a document is a JSON object";
    }
    return new TextEncoder().encode(text).length > MAX_BYTES ? "that is larger than a document can be" : null;
  }

  /**
   * The names a screen has documents under. Nothing is opened to answer this, so a name is here for every
   * file that could be a document, including one that turns out not to be readable.
   */
  async names(screen: string): Promise<string[]> {
    if (!ID.test(screen)) return [];
    if (!this.#dir) return [...(this.#held.get(screen)?.keys() ?? [])].sort((a, b) => a.localeCompare(b));
    const names: string[] = [];
    try {
      for (const f of await fs.readdir(`${this.#dir}/${screen}`, { withFileTypes: true })) {
        if (f.isFile() && !f.isSymbolicLink() && f.name.endsWith(".json") && ID.test(f.name.slice(0, -5))) {
          names.push(f.name);
        }
      }
    } catch { /* nothing kept yet */ }
    return names.sort().slice(0, MAX_DOCS).map((name) => name.slice(0, -5));
  }

  /** One document by name, or null when nothing readable is kept under it. It is never changed or removed. */
  async get(screen: string, id: string): Promise<Record<string, unknown> | null> {
    if (!ID.test(screen) || !ID.test(id)) return null;
    if (!this.#dir) return this.#held.get(screen)?.get(id) ?? null;
    try {
      const path = `${this.#dir}/${screen}/${id}.json`;
      const there = await fs.lstat(path);
      if (!there.isFile() || there.size > MAX_BYTES) return null;
      const doc = JSON.parse(await fs.readFile(path, "utf8"));
      return doc && typeof doc === "object" && !Array.isArray(doc) ? doc : null;
    } catch {
      return null; // not JSON, or gone in the meantime
    }
  }

  /** Every document a screen has. One that cannot be read is left out, and is never changed or removed. */
  async list(screen: string): Promise<Doc[]> {
    const out: Doc[] = [];
    for (const id of await this.names(screen)) {
      const doc = await this.get(screen, id);
      if (doc) out.push({ id, doc });
    }
    return out;
  }

  /**
   * Changes to one document happen one after another, in the order they were asked for. Keeping one takes
   * several steps on the disk, and without this an earlier save could land after a later one and be the one
   * that stays.
   */
  #turns = new Map<string, Promise<unknown>>();
  #inTurn<T>(screen: string, id: string, work: () => Promise<T>): Promise<T> {
    const key = `${screen}/${id}`;
    const turn = (this.#turns.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    this.#turns.set(key, turn);
    turn.catch(() => {}).finally(() => {
      if (this.#turns.get(key) === turn) this.#turns.delete(key);
    });
    return turn;
  }

  /** Keep a document, whole. Written beside itself first and then moved over, so it is never half there. */
  put(screen: string, id: string, doc: Record<string, unknown>): Promise<void> {
    return this.#inTurn(screen, id, () => this.#put(screen, id, doc));
  }

  async #put(screen: string, id: string, doc: Record<string, unknown>): Promise<void> {
    const no = Documents.problem(screen, id, doc);
    if (no) throw new Error(no);
    if (!this.#dir) {
      const mine = this.#held.get(screen) ?? new Map();
      if (!mine.has(id) && mine.size >= MAX_DOCS) {
        throw new Error("this screen has as many documents as it can keep");
      }
      mine.set(id, JSON.parse(stable(doc)));
      this.#held.set(screen, mine);
      return;
    }
    const dir = `${this.#dir}/${screen}`;
    await fs.mkdir(dir, { recursive: true });
    let there = 0, already = false;
    for (const f of await fs.readdir(dir, { withFileTypes: true })) {
      if (f.name.endsWith(".json")) there++;
      if (f.name === `${id}.json`) already = true;
    }
    if (!already && there >= MAX_DOCS) throw new Error("this screen has as many documents as it can keep");
    const beside = `${dir}/${id}.json.${crypto.randomUUID().slice(0, 8)}.tmp`;
    await fs.writeFile(beside, stable(doc));
    await fs.rename(beside, `${dir}/${id}.json`);
  }

  remove(screen: string, id: string): Promise<void> {
    return this.#inTurn(screen, id, () => this.#remove(screen, id));
  }

  async #remove(screen: string, id: string): Promise<void> {
    const no = Documents.problem(screen, id, undefined);
    if (no) throw new Error(no);
    if (!this.#dir) {
      this.#held.get(screen)?.delete(id);
      return;
    }
    await fs.rm(`${this.#dir}/${screen}/${id}.json`).catch(() => {});
  }
}
