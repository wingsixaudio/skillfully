// The hub's colors and typeface are written down once, in core/web/tokens.css, and used everywhere by
// name. That is what lets a theme be another set of values for the same names. These tests keep the line:
// nothing else here may hold a color, and every page and screen reads the one file.

import { assert, assertEquals } from "./assert.ts";
import {
  declarations,
  ownColors,
  ownTypefaces,
  screenLook,
  type ShownFile,
  stylesOf,
  unlinked,
} from "../core/look.ts";
import { hubWith, ROOT, SIM, STARTER } from "./helpers.ts";

const TOKENS = "core/web/tokens.css";
const read = (path: string) => Deno.readTextFile(`${ROOT}/${path}`);

/**
 * Every stylesheet, page and script the hub puts in front of a person, and those of the screens it comes
 * with. A screen is held to the same rules by the plugin checker wherever it is kept; here they are held
 * together, as one hub shows them.
 */
async function shown(): Promise<string[]> {
  const found: string[] = [];
  for await (const f of Deno.readDir(`${ROOT}/core/web`)) if (f.isFile) found.push(`core/web/${f.name}`);
  for await (const p of Deno.readDir(STARTER)) {
    if (!p.isDirectory) continue;
    for await (const f of Deno.readDir(`${STARTER}/${p.name}`)) {
      if (/\.(html|css|js)$/.test(f.name)) found.push(`starter/${p.name}/${f.name}`);
    }
  }
  return found.filter((f) => f !== TOKENS).sort();
}
const files = async (paths: string[]): Promise<ShownFile[]> =>
  await Promise.all(paths.map(async (path) => ({ path, text: await read(path) })));

/** The names the one file gives, such as "--accent". */
async function names(): Promise<string[]> {
  return [...(await read(TOKENS)).matchAll(/^\s*(--[a-z-]+):/gm)].map((m) => m[1]);
}
const styles = (path: string, text: string) => stylesOf({ path, text });
const values = declarations;

Deno.test("no stylesheet, page or script holds a color of its own", async () => {
  const all = await shown();
  assert(all.some((f) => f.startsWith("starter/")), "the screens a hub comes with were not looked at");
  assertEquals(
    ownColors(await files(all)),
    [],
    `use a name from ${TOKENS} instead, as var(--accent). For a shade between two, mix them with color-mix()`,
  );
});

Deno.test("the rules a screen's look is held to say what is wrong, and where", () => {
  const page = (head: string, body = "") =>
    `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
  const link = '<link rel="stylesheet" href="/_hub/tokens.css">';
  // One that keeps to it: the hub's colors first, then styles that only use names.
  assertEquals(
    screenLook([
      {
        path: "index.html",
        text: page(
          `${link}<style>p { color: var(--text); border-color: color-mix(in srgb, var(--accent) 40%, var(--surface)); }</style>`,
        ),
      },
      { path: "page.js", text: 'el.style.color = "var(--accent)"; const id = "#add";' },
    ]),
    [],
  );
  // A color written out in a stylesheet, by name in a page, and from a script.
  const colors = ownColors([
    {
      path: "look.css",
      text: ".a { color: #fa0; } .b { background: rgb(0 0 0 / 50%); } #add { --mine: red; }",
    },
    { path: "index.html", text: page(`${link}<style>p { color: white; font-family: "Black Ops"; }</style>`) },
    { path: "page.js", text: 'el.style.color = "#ff8800";' },
  ]);
  assertEquals(colors.length, 4, colors.join("\n"));
  assert(colors[0].startsWith("look.css: color: #fa0") && colors[2].startsWith("index.html: color: white"));
  assert(colors[3].startsWith("page.js:"));
  // A page that never loads the hub's colors, and one that loads them after its own.
  assertEquals(unlinked([{ path: "a.html", text: page("<style>p{}</style>") }]), [
    "a.html does not link /_hub/tokens.css",
  ]);
  assertEquals(unlinked([{ path: "b.html", text: page(`<style>p{}</style>${link}`) }]), [
    "b.html links the colors after its own styles",
  ]);
  // A part of a page, with no head of its own, is not a page.
  assertEquals(unlinked([{ path: "bar.html", text: "<nav></nav>" }]), []);
  // A typeface from somewhere else, or one brought along.
  assertEquals(
    ownTypefaces([
      { path: "a.css", text: '@import url("https://fonts.googleapis.com/css2?family=X");' },
      { path: "b.css", text: "@font-face { font-family: Mine; }" },
    ]),
    ["a.css asks somewhere else for a typeface", "b.css brings a typeface of its own"],
  );
  const told = screenLook([{ path: "index.html", text: page("<style>p { color: #123456; }</style>") }]);
  assertEquals(told.length, 2);
  assert(
    /does not link/.test(told[0]) && /a color of its own.*var\(--accent\)/.test(told[1]),
    told.join("\n"),
  );
});

Deno.test("each name is given its value in one place", async () => {
  const mine = await names();
  assert(mine.includes("--accent") && mine.includes("--font"), `${TOKENS} could not be read`);
  assertEquals(new Set(mine).size, mine.length, "a name is given twice in the one file");
  const again: string[] = [];
  for (const path of await shown()) {
    for (const { what } of values(styles(path, await read(path)))) {
      if (mine.includes(what)) again.push(`${path} sets ${what}`);
    }
  }
  assertEquals(again, [], `only ${TOKENS} gives these their values`);
});

Deno.test("every name a hub stylesheet uses is one that exists", async () => {
  const mine = new Set(await names());
  const unknown: string[] = [];
  for (const path of (await shown()).filter((f) => f.startsWith("core/web/"))) {
    const css = styles(path, await read(path));
    const own = new Set(values(css).filter((v) => v.what.startsWith("--")).map((v) => v.what));
    for (const m of css.matchAll(/var\((--[a-z-]+)/g)) {
      if (!mine.has(m[1]) && !own.has(m[1])) unknown.push(`${path} uses ${m[1]}`);
    }
  }
  assertEquals(unknown, []);
});

Deno.test("every page of the hub and every screen here reads the one file, before its own styles", async () => {
  assertEquals(unlinked(await files((await shown()).filter((f) => f.endsWith(".html")))), []);
});

Deno.test("the hub serves the colors, and lets a screen load them and nothing else of the hub's", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  const origin = `http://127.0.0.1:${hub.port}`;
  try {
    const sheet = await hub.get("/_hub/tokens.css", null);
    assertEquals(sheet.status, 200);
    assert((sheet.headers.get("content-type") ?? "").startsWith("text/css"));
    // Asked for again each time, so a change of colors shows on the next load.
    assertEquals(sheet.headers.get("cache-control"), "no-cache");
    assert((await sheet.text()).includes("--accent:"));

    const page = await hub.get("/screens/one-fader/index.html", null);
    const policy = page.headers.get("content-security-policy") ?? "";
    await page.body?.cancel();
    const styleRule = policy.split(";").map((r) => r.trim()).find((r) => r.startsWith("style-src")) ?? "";
    assertEquals(
      styleRule,
      `style-src 'unsafe-inline' ${origin}/screens/one-fader/ ${origin}/_hub/tokens.css`,
    );
    // Scripts stay its own alone: the hub's folder as a whole is not opened to a screen.
    assert(!/script-src[^;]*_hub/.test(policy), policy);
  } finally {
    await hub.stop();
  }
});

Deno.test("the typeface is kept with the hub, and nothing is fetched from outside for it", async () => {
  const sheet = await Deno.readTextFile(`${ROOT}/${TOKENS}`);
  const named = [...sheet.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  const kept: string[] = [];
  for await (const f of Deno.readDir(`${ROOT}/core/web/fonts`)) {
    if (f.name.endsWith(".woff2")) kept.push(f.name);
  }
  // Every file the sheet names is here, every file here is named, and each is on the hub.
  assert(named.length > 0 && named.every((u) => u.startsWith("/_hub/fonts/")), named.join(" "));
  assertEquals(named.map((u) => u.slice("/_hub/fonts/".length)).sort(), kept.sort());
  // A browser is told it may keep a font for good, so a name carries the version it is.
  for (const name of kept) assert(/-\d+\.\d+\.\d+-/.test(name), name);
  // The license the typeface is shared under travels with it.
  assert(
    (await Deno.readTextFile(`${ROOT}/core/web/fonts/OFL.txt`)).includes("SIL OPEN FONT LICENSE Version 1.1"),
  );
  // And no page, stylesheet or script of the hub or of a screen here asks anywhere else for one.
  assertEquals(ownTypefaces(await files(await shown())), []);
});

Deno.test("the hub serves the typeface to its pages and to a screen, and nothing else from that folder", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  const origin = `http://127.0.0.1:${hub.port}`;
  const rule = (policy: string, name: string) =>
    policy.split(";").map((r) => r.trim()).find((r) => r.startsWith(name)) ?? "";
  try {
    for await (const f of Deno.readDir(`${ROOT}/core/web/fonts`)) {
      if (!f.name.endsWith(".woff2")) continue;
      // No sign-in is needed: the page for signing in is drawn in it.
      const font = await hub.get(`/_hub/fonts/${f.name}`, null);
      assertEquals(font.status, 200, f.name);
      assertEquals(font.headers.get("content-type"), "font/woff2");
      assertEquals(font.headers.get("cache-control"), "public, max-age=31536000, immutable");
      // A screen in its sandbox has no origin of its own, so the file has to be for anyone.
      assertEquals(font.headers.get("access-control-allow-origin"), "*");
      assertEquals(new TextDecoder().decode((await font.bytes()).slice(0, 4)), "wOF2");
    }
    for (
      const name of [
        "OFL.txt",
        "missing-1.0.0-latin.woff2",
        "..%2Fadmin.js",
        "..%2Ftokens.css",
        "a/b.woff2",
        "",
      ]
    ) {
      const other = await hub.get(`/_hub/fonts/${name}`, null);
      await other.body?.cancel();
      assertEquals(other.status, 404, name);
    }

    const own = await hub.get("/admin");
    assertEquals(
      rule(own.headers.get("content-security-policy") ?? "", "font-src"),
      `font-src ${origin}/_hub/fonts/`,
    );
    await own.body?.cancel();
    const screen = await hub.get("/screens/one-fader/index.html", null);
    const policy = screen.headers.get("content-security-policy") ?? "";
    await screen.body?.cancel();
    assertEquals(rule(policy, "font-src"), `font-src ${origin}/screens/one-fader/ ${origin}/_hub/fonts/`);
    // It still may not reach the hub in any other way.
    assertEquals(rule(policy, "connect-src"), "connect-src 'none'");
  } finally {
    await hub.stop();
  }
});

Deno.test("the plugin checker holds a screen to the hub's look, wherever the screen is kept", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-look-" });
  const check = async (folder: string) => {
    const out = await new Deno.Command(Deno.execPath(), {
      args: ["run", "--allow-read", "--allow-env", "--allow-run", "core/check_plugin.ts", folder],
      cwd: ROOT,
      stdout: "piped",
      stderr: "piped",
    }).output();
    return { code: out.code, said: new TextDecoder().decode(out.stdout) };
  };
  const screen = async (name: string, page: string, script = "") => {
    await Deno.mkdir(`${dir}/${name}/parts`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/${name}/plugin.json`,
      JSON.stringify({
        kind: "screen",
        id: name,
        name: "Wall",
        version: "1.0.0",
        contract: "1",
        entry: "index.html",
        uses: { console: "read" },
        abilities: [{ id: "watch", title: "See it", description: "See it.", allows: { console: "read" } }],
      }),
    );
    await Deno.writeTextFile(`${dir}/${name}/index.html`, page);
    // A script in a folder of its own is looked at too.
    if (script) await Deno.writeTextFile(`${dir}/${name}/parts/draw.js`, script);
    return `${dir}/${name}`;
  };
  const head = '<!doctype html><html><head><link rel="stylesheet" href="/_hub/tokens.css">';
  try {
    const good = await check(
      await screen("good-wall", `${head}<style>p { color: var(--text); }</style></head></html>`),
    );
    assertEquals(good.code, 0, good.said);
    assert(good.said.includes("OK    screen good-wall 1.0.0"));

    const bad = await check(
      await screen(
        "bad-wall",
        `${head}<style>p { color: #334455; }</style></head></html>`,
        'ctx.fillStyle = "rgba(0, 0, 0, 0.5)";',
      ),
    );
    assertEquals(bad.code, 1, bad.said);
    assert(/FAIL .*bad-wall\n\s+it does not keep to the hub's look/.test(bad.said), bad.said);
    assert(bad.said.includes("index.html: color: #334455") && bad.said.includes("parts/draw.js:"), bad.said);

    const bare = await check(
      await screen("bare-wall", "<!doctype html><html><head><title>Wall</title></head></html>"),
    );
    assertEquals(bare.code, 1);
    assert(bare.said.includes("index.html does not link /_hub/tokens.css"), bare.said);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
