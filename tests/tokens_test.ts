// The hub's colours and typeface are written down once, in core/web/tokens.css, and used everywhere by
// name. That is what lets a theme be another set of values for the same names. These tests keep the line:
// nothing else here may hold a colour, and every page and screen reads the one file.

import { assert, assertEquals } from "./assert.ts";
import { hubWith, ROOT, SIM } from "./helpers.ts";

const TOKENS = "core/web/tokens.css";
const read = (path: string) => Deno.readTextFile(`${ROOT}/${path}`);

/** Every stylesheet, page and script the hub and the plugins here put in front of a person. */
async function shown(): Promise<string[]> {
  const found: string[] = [];
  for await (const f of Deno.readDir(`${ROOT}/core/web`)) if (f.isFile) found.push(`core/web/${f.name}`);
  for await (const p of Deno.readDir(`${ROOT}/plugins`)) {
    if (!p.isDirectory) continue;
    for await (const f of Deno.readDir(`${ROOT}/plugins/${p.name}`)) {
      if (/\.(html|css|js)$/.test(f.name)) found.push(`plugins/${p.name}/${f.name}`);
    }
  }
  return found.filter((f) => f !== TOKENS).sort();
}

/** The names the one file gives, such as "--accent". */
async function names(): Promise<string[]> {
  return [...(await read(TOKENS)).matchAll(/^\s*(--[a-z-]+):/gm)].map((m) => m[1]);
}

/** The styles in a file: all of a stylesheet, or what a page holds between its style tags. */
function styles(path: string, text: string): string {
  if (path.endsWith(".css")) return text;
  if (path.endsWith(".html")) {
    return [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
  }
  return "";
}

/** What each declaration sets, without the selectors, so that an id like #add is not read as a colour. */
const values = (css: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/[{;]\s*([a-z-]+)\s*:\s*([^;{}]+)/g)].map((m) => ({
    what: m[1],
    value: m[2].trim(),
  }));

const WRITTEN = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
const NAMED = /\b(?:white|black|red|green|blue|yellow|orange|purple|pink|gr[ae]y|silver)\b/i;

Deno.test("no stylesheet, page or script holds a colour of its own", async () => {
  const problems: string[] = [];
  for (const path of await shown()) {
    const text = await read(path);
    for (const { what, value } of values(styles(path, text))) {
      if (WRITTEN.test(value) || (NAMED.test(value) && !what.startsWith("--") && what !== "font-family")) {
        problems.push(`${path}: ${what}: ${value}`);
      }
    }
    // A colour given to an element from a script, or written into a drawing in a page.
    const outside = path.endsWith(".css") ? "" : text.replace(/<style[^>]*>[\s\S]*?<\/style>/g, "");
    for (const m of outside.matchAll(/#(?:[0-9a-f]{8}|[0-9a-f]{6})\b|\b(?:rgba?|hsla?)\(/gi)) {
      problems.push(
        `${path}: ${outside.slice(Math.max(0, m.index - 30), m.index + 12).replace(/\s+/g, " ")}`,
      );
    }
  }
  assertEquals(
    problems,
    [],
    `use a name from ${TOKENS} instead, as var(--accent). For a shade between two, mix them with color-mix()`,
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
  const link = '<link rel="stylesheet" href="/_hub/tokens.css">';
  for (const path of (await shown()).filter((f) => f.endsWith(".html"))) {
    const text = await read(path);
    if (!/<head>/.test(text)) continue; // a part of a page, such as the bar
    const at = text.indexOf(link);
    assert(at > 0, `${path} does not link /_hub/tokens.css`);
    const other = text.search(/<style|<link rel="stylesheet" href="(?!\/_hub\/tokens\.css)/);
    assert(other === -1 || at < other, `${path} links the colours after its own styles`);
  }
});

Deno.test("the hub serves the colours, and lets a screen load them and nothing else of the hub's", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  const origin = `http://127.0.0.1:${hub.port}`;
  try {
    const sheet = await hub.get("/_hub/tokens.css", null);
    assertEquals(sheet.status, 200);
    assert((sheet.headers.get("content-type") ?? "").startsWith("text/css"));
    // Asked for again each time, so a change of colours shows on the next load.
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
  for (const file of await shown()) {
    const text = await Deno.readTextFile(`${ROOT}/${file}`);
    assert(!/fonts\.(googleapis|gstatic)|@import\s+url\(\s*["']?https?:/.test(text), file);
    if (file !== TOKENS) assert(!text.includes("@font-face"), `${file} brings a typeface of its own`);
  }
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
