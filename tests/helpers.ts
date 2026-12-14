import { type HubOptions, type PluginConfig, startHub } from "../core/hub.ts";
import type { DriverChoices } from "../core/devices.ts";
import { readPackage, writePackage } from "../core/packages.ts";
import { here } from "../core/paths.ts";
import { claimedHub, type KitHub, OWNER_PIN } from "../testkit/mod.ts";

export const ROOT = here("..", import.meta.url).replace(/\/$/, "");
export const SIM = `${ROOT}/plugins/sim-console`;
export const SWITCH = `${ROOT}/plugins/sim-switch`;
// What a hub comes with lives in the store: `deno task starter` fetches the packages starter.json names into
// here. Only the tests about that set itself read it.
export const STARTER = `${ROOT}/starter`;
// The screens and the skill the hub's own tests are written against are stand-ins kept with the tests: a
// manifest and a page that does nothing. See tests/fixtures/screens/README.md.
const SCREENS = `${ROOT}/tests/fixtures/screens`;
export const FADER = `${SCREENS}/one-fader`;
export const CONTROLS = `${SCREENS}/controls`;
export const ASK = `${SCREENS}/ask`;
export const CANVAS = `${SCREENS}/canvas`;
export const EXPLAIN = `${ROOT}/tests/fixtures/skills/explain-a-change`;
export const FIXTURES = `${ROOT}/tests/fixtures`;
export const LEVEL = "console/input/1/bus/1/level";
// What a test of a plugin is written with lives in the kit, where the store's tests can reach it too. The
// hub's own tests get the same things from here, so there is one of each.
export {
  board,
  gzipped,
  type Member,
  ofType,
  OWNER_PIN,
  Phone,
  PIN,
  repacked,
  sleep,
  tar,
  until,
} from "../testkit/mod.ts";

export interface TestHub extends KitHub {
  /** A role that can adjust its own ear mix and see its history, on the one-fader screen. */
  musician: string;
}

/**
 * Start a claimed hub with these plugins, plus the one-fader screen so a test phone has something to connect
 * as. A person added to it is a musician whose ears are bus 1 unless the test says otherwise.
 */
export async function hubWith(
  plugins: PluginConfig[],
  dbPath = ":memory:",
  more: Partial<HubOptions> = {},
): Promise<TestHub> {
  const hub = await claimedHub([...plugins, { dir: FADER }], { dbPath, ...more });
  const role = hub.accounts.saveRole(hub.owner.id, {
    name: "Musician",
    home: "one-fader",
    grants: { "one-fader": ["watch", "adjust", "history"] },
  }, () => true);
  if (!role.ok) throw new Error(role.message);
  const member = hub.member;
  return Object.assign(hub, {
    musician: role.role.id,
    member: (name: string, opts: { roles?: string[]; slots?: Record<string, string | number> } = {}) =>
      member(name, { roles: opts.roles ?? [role.role.id], slots: opts.slots ?? { ears: 1 } }),
  });
}

/**
 * Unpack a package into a folder the way a hub does. What a superuser would choose for it goes in the
 * hub's record, so it is returned as what to start a hub with.
 */
export async function unpacked(packagePath: string, dataDir: string, choices: DriverChoices = {}) {
  const pkg = await readPackage(await Deno.readFile(packagePath));
  const written = await writePackage(pkg, dataDir);
  return { ...written, pkg, config: { dir: written.dir, ...choices } as PluginConfig };
}

/** A stand-in for the lamp the test module drives: it keeps a power state and a level, and answers every line. */
export function pretendLamp() {
  const server = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const heard: string[] = [];
  const conns = new Set<Deno.Conn>();
  let power = "off", level = 0;
  (async () => {
    for await (const conn of server) {
      conns.add(conn);
      (async () => {
        const dec = new TextDecoder(), enc = new TextEncoder();
        let buf = "";
        try {
          for await (const chunk of conn.readable) {
            buf += dec.decode(chunk);
            let i;
            while ((i = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, i).trim();
              buf = buf.slice(i + 1);
              heard.push(line);
              if (line === "on") power = "on";
              else if (line === "off") power = "off";
              else if (line.startsWith("level ")) level = Number(line.slice(6));
              await conn.write(enc.encode(`power=${power} level=${level}\n`));
            }
          }
        } catch {
          /* the module went away */
        } finally {
          conns.delete(conn);
        }
      })();
    }
  })();
  return {
    port: (server.addr as Deno.NetAddr).port,
    heard,
    get connections() {
      return conns.size;
    },
    close() {
      for (const c of conns) {
        try {
          c.close();
        } catch { /* already closed */ }
      }
      server.close();
    },
  };
}

/**
 * A claimed hub that devices can be added to, as its admin page would: with a folder to keep them in,
 * the Controls screen to give them to, and a store if an address for one is given.
 */
export async function addingHub(storeUrl?: string, storeKeys?: string[], more: { dir: string }[] = []) {
  const dataDir = await Deno.makeTempDir({ prefix: "skillfully-data-" });
  const hub = await startHub({
    dbPath: ":memory:",
    plugins: [{ dir: CONTROLS }, ...more],
    dataDir,
    ...(storeUrl ? { storeUrl } : {}),
    ...(storeKeys ? { storeKeys } : {}),
  });
  const claimed = await hub.accounts.claim(hub.accounts.claimCode, "Owner", OWNER_PIN, "test");
  if (!claimed.ok) throw new Error(claimed.message);
  const base = `http://127.0.0.1:${hub.port}`;
  const cookie = `sk_session=${claimed.token}`;
  const post = async (path: string, body: unknown, as = cookie) => {
    const res = await fetch(base + path, {
      method: "POST",
      headers: { cookie: as, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const send = async (bytes: Uint8Array, as = cookie, more: Record<string, string> = {}) => {
    const res = await fetch(base + "/admin/api/module/inspect", {
      method: "POST",
      headers: { cookie: as, "content-type": "application/gzip", ...more },
      body: bytes as BodyInit,
    });
    return { status: res.status, body: await res.json() };
  };
  const all = async () => await (await fetch(base + "/admin/api/all", { headers: { cookie } })).json();
  const device = async (id: string) => (await all()).drivers.find((d: { id: string }) => d.id === id);
  return {
    hub,
    dataDir,
    owner: { id: claimed.person.id, token: claimed.token },
    get: async (path: string, as = cookie) => {
      const res = await fetch(base + path, { headers: { cookie: as } });
      return { status: res.status, body: await res.json() };
    },
    post,
    send,
    all,
    device,
    async close() {
      await hub.stop();
      await Deno.remove(dataDir, { recursive: true }).catch(() => {});
    },
  };
}
