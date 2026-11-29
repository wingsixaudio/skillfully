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
  for await (const f of Deno.readDir(`${ROOT}/core/web`)) found.push(`core/web/${f.name}`);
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
