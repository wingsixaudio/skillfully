// What each meter read, kept as short summaries.
//
// A meter's readings are never kept: there are twenty a second from each, and one that is late is worth
// nothing. But how loud something was over a song, a morning or a month is worth knowing, and that is not
// twenty numbers a second. It is three numbers for each half minute a thing was actually playing:
//
//   peak      the most it read
//   average   the mean of what it read while it was playing
//   playing   for how many of the seconds it was playing at all
//
// "Playing" is a reading above the level its kind of device says something is there (`playing` in the
// meter's definition), or above the least it can read where the kind does not say. A half minute in which a
// meter was never playing keeps nothing, so a silent board costs no space. Each summary is one small row,
// kept for some weeks and then dropped, oldest first.
//
// Nothing here names a kind of device. The level, the range and the unit are all the definition's.

import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { Capabilities } from "./capabilities.ts";
import type { Source } from "./source.ts";

export interface MeterHistoryTuning {
  /** How long one summary covers. Thirty seconds, unless a test is in a hurry. */
  windowMs?: number;
  /** For how many days a summary is kept. */
  keepDays?: number;
  /** The most summaries kept at all, whatever their age. */
  mostRows?: number;
}

const WINDOW_MS = 30_000;
const KEEP_DAYS = 35;
/**
 * About 95 megabytes on disk, measured: a row is 93 bytes with its place in the index. Every meter of a
 * 64-meter board playing around the clock fills this in five days. One rehearsal a week never does.
 */
const MOST_ROWS = 1_000_000;
/** A reading stands for the time since the one before it, and for no more than this when there was a gap. */
const LONGEST_STEP_MS = 1000;
const PRUNE_EVERY_MS = 3_600_000;

/** The lengths of step one meter's history can be asked for in. A step is a whole number of windows. */
export const STEPS: Record<string, number> = {
  "30s": 30_000,
  "5m": 300_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "1d": 86_400_000,
};

/** One meter's summary for one stretch of time: a single window, or several put together. */
export interface MeterSummary {
  meter: string;
  /** When the stretch began, in milliseconds since 1970. */
  at: number;
  peak: number;
  average: number;
  /** Seconds it was playing. */
  playing: number;
}

/** What is being added up for one device, in the window that is open now. */
interface Open {
  window: number;
  last: number;
  source: Source;
  meters: Map<string, { peak: number; sum: number; playing: number }>;
}

export class MeterHistory {
  readonly windowMs: number;
  readonly keepDays: number;
  #db: DatabaseSync;
  #capabilities: Capabilities;
  #mostRows: number;
  #open = new Map<string, Open>();
  /** Above what each meter of a device counts as playing. Worked out once for each, and again if the device is replaced. */
  #levels = new WeakMap<Source, Map<string, number | null>>();
  #put: StatementSync;
  #timers: ReturnType<typeof setInterval>[] = [];

  constructor(db: DatabaseSync, capabilities: Capabilities, tuning: MeterHistoryTuning = {}) {
    this.#db = db;
    this.#capabilities = capabilities;
    this.windowMs = tuning.windowMs ?? WINDOW_MS;
    this.keepDays = tuning.keepDays ?? KEEP_DAYS;
    this.#mostRows = tuning.mostRows ?? MOST_ROWS;
    db.exec(
      `CREATE TABLE IF NOT EXISTS meter_history (
         device TEXT NOT NULL, meter TEXT NOT NULL, at INTEGER NOT NULL,
         peak REAL NOT NULL, average REAL NOT NULL, playing REAL NOT NULL,
         PRIMARY KEY (device, meter, at)
       ) WITHOUT ROWID;
       CREATE INDEX IF NOT EXISTS meter_history_at ON meter_history (at);`,
    );
    this.#put = db.prepare(
      "INSERT OR REPLACE INTO meter_history (device, meter, at, peak, average, playing) VALUES (?, ?, ?, ?, ?, ?)",
    );
    this.prune();
    // A device that stops sending leaves a window open. It is closed when its time is up, not when the
    // device next speaks.
    const closing = setInterval(() => this.#close(Date.now()), Math.max(250, this.windowMs / 2));
    const pruning = setInterval(() => this.prune(), PRUNE_EVERY_MS);
    // Neither is a reason for the program to stay up.
    for (const t of this.#timers = [closing, pruning]) (t as unknown as { unref?: () => void }).unref?.();
  }

  /** Above what this meter of this device counts as playing. Null for a name that is not one of its meters. */
  #level(source: Source, meter: string): number | null {
    let known = this.#levels.get(source);
    if (!known) this.#levels.set(source, known = new Map());
    let level = known.get(meter);
    if (level === undefined) {
      level = this.#capabilities.meter(source.capabilities, meter)?.playing ?? null;
      known.set(meter, level);
    }
    return level;
  }

  /** What a device's meters read just now. Added to the window that is open. Nothing is written yet. */
  hear(source: Source, values: Record<string, number>, now = Date.now()): void {
    const window = Math.floor(now / this.windowMs);
    let open = this.#open.get(source.id);
    if (open && (open.window !== window || open.source !== source)) {
      this.#write(open);
      open = open.source === source ? { ...open, window, meters: new Map() } : undefined;
    }
    if (!open) open = { window, last: now, source, meters: new Map() };
    this.#open.set(source.id, open);
    const step = Math.min(Math.max(now - open.last, 1), LONGEST_STEP_MS);
    open.last = now;
    for (const meter in values) {
      const level = this.#level(source, meter);
      const read = values[meter];
      if (level === null || !(read > level)) continue;
      const sum = open.meters.get(meter);
      if (sum) {
        sum.playing += step;
        sum.sum += read * step;
        if (read > sum.peak) sum.peak = read;
      } else {
        open.meters.set(meter, { peak: read, sum: read * step, playing: step });
      }
    }
  }

  /** Write a window's summaries: one row for each meter that was playing in it. */
  #write(open: Open): void {
    if (!open.meters.size) return;
    const at = open.window * this.windowMs;
    this.#db.exec("BEGIN");
    try {
      for (const [meter, sum] of open.meters) {
        this.#put.run(
          open.source.id,
          meter,
          at,
          sum.peak,
          sum.sum / sum.playing,
          Math.min(sum.playing, this.windowMs) / 1000,
        );
      }
      this.#db.exec("COMMIT");
    } catch (e) {
      this.#db.exec("ROLLBACK");
      throw e;
    }
    open.meters = new Map();
  }

  /** Close every window whose time is up. */
  #close(now: number): void {
    const window = Math.floor(now / this.windowMs);
    for (const [id, open] of this.#open) {
      if (open.window >= window) continue;
      this.#write(open);
      this.#open.delete(id);
    }
  }

  /** Write what is open, whatever the time. For stopping, and for a test that will not wait. */
  flush(): void {
    for (const open of this.#open.values()) this.#write(open);
    this.#open.clear();
  }

  /** Drop what is older than is kept, and the oldest of what is left when there is more than is ever kept. */
  prune(now = Date.now()): void {
    this.#db.prepare("DELETE FROM meter_history WHERE at < ?").run(now - this.keepDays * 86_400_000);
    const edge = this.#db.prepare("SELECT at FROM meter_history ORDER BY at DESC LIMIT 1 OFFSET ?").get(
      this.#mostRows,
    );
    if (edge) this.#db.prepare("DELETE FROM meter_history WHERE at <= ?").run(Number(edge.at));
  }

  /**
   * Each meter of a device over a stretch of time, as one summary: the most it read, the mean of what it
   * read while playing, and for how long it played. Only meters that played at all in it.
   */
  totals(device: string, since: number, until: number): (MeterSummary & { last: number })[] {
    return this.#db.prepare(
      `SELECT meter, MIN(at) AS at, MAX(at) AS last, MAX(peak) AS peak,
              SUM(average * playing) / SUM(playing) AS average, SUM(playing) AS playing
         FROM meter_history WHERE device = ? AND at >= ? AND at < ? GROUP BY meter ORDER BY meter`,
    ).all(device, since, until).map((r) => ({
      meter: String(r.meter),
      at: Number(r.at),
      last: Number(r.last) + this.windowMs,
      peak: Number(r.peak),
      average: Number(r.average),
      playing: Number(r.playing),
    }));
  }

  /**
   * One meter over a stretch of time, in steps: a summary for each step in which it played. A step is a
   * whole number of windows, and at least one.
   */
  series(
    device: string,
    meter: string,
    since: number,
    until: number,
    stepMs: number,
    most = 500,
  ): MeterSummary[] {
    const step = Math.max(1, Math.round(stepMs / this.windowMs)) * this.windowMs;
    return this.#db.prepare(
      `SELECT at - (at % CAST(? AS INTEGER)) AS start, MAX(peak) AS peak,
              SUM(average * playing) / SUM(playing) AS average, SUM(playing) AS playing
         FROM meter_history WHERE device = ? AND meter = ? AND at >= ? AND at < ?
        GROUP BY start ORDER BY start LIMIT ?`,
    ).all(step, device, meter, since, until, most).map((r) => ({
      meter,
      at: Number(r.start),
      peak: Number(r.peak),
      average: Number(r.average),
      playing: Number(r.playing),
    }));
  }

  /** How many summaries are kept. */
  count(): number {
    return Number(this.#db.prepare("SELECT COUNT(*) AS n FROM meter_history").get()?.n ?? 0);
  }

  /** Write what is open and stop looking at the clock. Before the database is closed. */
  stop(): void {
    for (const t of this.#timers) clearInterval(t);
    this.#timers = [];
    this.flush();
  }
}
