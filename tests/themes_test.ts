// A theme is other values for the hub's colours, as data. These tests keep three lines: a theme can name
// only colours the hub has and can write them only as # and hex digits, so it can do nothing but recolour;
// words stay readable on what they sit on; and the chosen theme reaches every page and screen through the
// one file they already load.

import { assert, assertEquals } from "./assert.ts";
import themeSchema from "../contract/v1/theme.schema.json" with { type: "json" };
import { checkTheme, coloursIn, contrast, measured, READABLE, Themes } from "../core/themes.ts";
import { Kept } from "../core/kept.ts";
import { type Hub, startHub } from "../core/hub.ts";
import { hubWith, ofType, ROOT, SIM } from "./helpers.ts";

const OWN = coloursIn(await Deno.readTextFile(`${ROOT}/core/web/tokens.css`));
const LIGHT = JSON.parse(await Deno.readTextFile(`${ROOT}/themes/light.json`));
const theme = (colors: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
  id: "sample",
  title: "Sample",
  scheme: "dark",
  colors,
  ...more,
});
const problem = (candidate: unknown) => {
  const checked = checkTheme(candidate, OWN);
  return checked.ok ? "" : checked.problem;
};

Deno.test("the format names exactly the colours the hub has", () => {
  assertEquals(Object.keys(themeSchema.properties.colors.properties).sort(), Object.keys(OWN).sort());
  // The typeface is in the same file and is not a colour: a theme cannot name it.
  assert(!("font" in OWN));
});

Deno.test("the hub's own colours pass the marks every theme is held to", () => {
  const low = measured(OWN).filter((m) => m.is < m.least);
  assertEquals(low, []);
  assertEquals(Math.round(contrast("#000", "#fff")), 21);
  assertEquals(contrast("#777", "#777777"), 1);
});

Deno.test("every theme that ships with the hub passes, and gives every colour", async () => {
  let found = 0;
  for await (const f of Deno.readDir(`${ROOT}/themes`)) {
    if (!f.name.endsWith(".json")) continue;
    const candidate = JSON.parse(await Deno.readTextFile(`${ROOT}/themes/${f.name}`));
    const checked = checkTheme(candidate, OWN);
    assert(checked.ok, `${f.name}: ${checked.ok ? "" : checked.problem}`);
    assertEquals(`${checked.value.id}.json`, f.name, "a theme's file is named for its id");
    // One that ships here leaves nothing to the hub's own values, so a change to those cannot spoil it.
    assertEquals(Object.keys(checked.value.colors).sort(), Object.keys(OWN).sort(), f.name);
    found++;
  }
  assert(found >= 1);
});

Deno.test("a theme can change one colour and keep the rest", () => {
  const checked = checkTheme(theme({ accent: "#4ADE80" }), OWN);
  assert(checked.ok, checked.ok ? "" : checked.problem);
  assertEquals(checked.value.colors, { accent: "#4ADE80" });
  // What an editor is told about the file is not part of the theme.
  const pointed = checkTheme(
    { $schema: "../contract/v1/theme.schema.json", ...theme({ rail: "#333" }) },
    OWN,
  );
  assert(pointed.ok && !("$schema" in pointed.value));
});

Deno.test("a theme can name only what the hub has, and say nothing else", () => {
  assert(problem(theme({ acent: "#fff" })), "a name the hub does not have");
  assert(problem(theme({ font: "#fff" })), "the typeface is not a colour");
  assert(problem(theme({})), "no colours at all");
  assert(
    problem(theme({ accent: "#4ade80" }, { css: "body { display: none }" })),
    "a part the format does not name",
  );
  assert(problem(theme({ accent: "#4ade80" }, { id: "Not An Id" })));
  assert(problem(theme({ accent: "#4ade80" }, { title: "<b>Bold</b>" })));
  assert(problem(theme({ accent: "#4ade80" }, { scheme: "sepia" })));
  assert(/hub's own/.test(problem(theme({ accent: "#4ade80" }, { id: "dark" }))));
  assert(problem("a stylesheet"), "not an object");
});

Deno.test("a colour is # and hex digits, and nothing that could carry anything else", () => {
  for (
    const value of [
      "red",
      "rgb(0, 0, 0)",
      "var(--bad)",
      "url(https://example.com/x.png)",
      "#fff; background: url(https://example.com/x.png)",
      "#fff}body{display:none",
      "#ffff f",
      "#12345",
      "",
      7,
      null,
    ]
  ) {
    assert(problem(theme({ accent: value })), `${JSON.stringify(value)} was taken as a colour`);
  }
  for (const value of ["#abc", "#abcd", "#aabbcc", "#AABBCC"]) {
    assertEquals(problem(theme({ rail: value })), "", value);
  }
});

Deno.test("a theme whose words cannot be read is refused, and told which words on what", () => {
  const faint = problem(theme({ text: "#2a2a2e" }));
  assert(
    /hard to read/.test(faint) &&
      /text on chassis is \d+\.\d\d to 1 and must be at least 4\.5 to 1/.test(faint),
    faint,
  );
  // Words on the accent are held to the same mark as words on a surface.
  assert(/on-accent on accent/.test(problem(theme({ "on-accent": "#f7941d" }))));
  // The accent and the four states are read on every surface, by the mark for the parts of a control.
  assert(/bad on panel .* at least 3 to 1/.test(problem(theme({ bad: "#1a1a1d" }))));
  // The check is of what a person would see: a light page under the hub's own light words fails.
  assert(/text on chassis/.test(problem(theme({ chassis: "#ffffff" }))));
  // A colour that lets another show through cannot be measured, so only the two that are meant to may.
  assert(/must be solid/.test(problem(theme({ text: "#ffffff80" }))));
  assertEquals(problem(theme({ scrim: "#00000080", shadow: "#0003" })), "");
  // Every colour that carries words or state is in some pair, so none goes unmeasured.
  const inAPair = new Set(READABLE.flatMap((r) => [...r.these, ...r.on]));
  assertEquals(Object.keys(OWN).filter((n) => !inAPair.has(n)).sort(), ["rail", "scrim", "shadow"]);
});

Deno.test("a theme in the hub's folder that does not pass stops the hub from starting", async () => {
  const dir = await Deno.makeTempDir();
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const log = { append: () => {} } as never;
  try {
    await Deno.writeTextFile(`${dir}/sample.json`, JSON.stringify(theme({ text: "#000000" })));
    let said = "";
    await Themes.load(dir, new Kept(db), log).catch((e) => (said = String(e.message)));
    assert(/sample\.json is not a theme the hub can use: hard to read/.test(said), said);
    await Deno.writeTextFile(`${dir}/sample.json`, JSON.stringify(theme({ accent: "#4ade80" })));
    await Deno.writeTextFile(`${dir}/second.json`, JSON.stringify(theme({ accent: "#60a5fa" })));
    await Themes.load(dir, new Kept(db), log).catch((e) => (said = String(e.message)));
    assert(/already a theme called "sample"/.test(said), said);
    // A title is words for a person. None of it is written into the stylesheet, whatever it holds.
    await Deno.remove(`${dir}/second.json`);
    const sly = { ...theme({ accent: "#4ade80" }), title: "Calm */ body { display: none } /*" };
    await Deno.writeTextFile(`${dir}/sample.json`, JSON.stringify(sly));
    const kept = new Kept(db);
    const held = await Themes.load(dir, kept, log);
    assert(held.choose("sample", "someone").ok);
    const sheet = await held.sheet();
    assert(
      sheet.includes("--accent: #4ade80;") && !sheet.includes("display") && !sheet.includes("Calm"),
      sheet.slice(-200),
    );
    // A hub with no folder of themes still has its own.
    const none = await Themes.load(`${dir}/missing`, new Kept(db), log);
    assertEquals(none.list().map((t) => t.id), ["dark"]);
  } finally {
    db.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("the chosen theme reaches every page and screen through the one file, and is remembered", async () => {
  const dbPath = await Deno.makeTempFile({ suffix: ".db" });
  const hub = await hubWith([{ dir: SIM, mode: "act" }], dbPath);
  let again: Hub | undefined;
  const sheet = async () => await (await hub.get("/_hub/tokens.css", null)).text();
  try {
    const own = await sheet();
    assertEquals(
      own,
      await Deno.readTextFile(`${ROOT}/core/web/tokens.css`),
      "the hub's own theme is the file as written",
    );

    const all = (await (await hub.get("/admin/api/all")).json()) as {
      theme: string;
      themes: { id: string; title: string; scheme: string; colors: Record<string, string> }[];
    };
    assertEquals(all.theme, "dark");
    assertEquals(all.themes.map((t) => t.title), ["Dark", "Light"]);
    // Each is given with every colour, so a page can draw a sample of one without knowing the others.
    assertEquals(all.themes[0].colors, OWN);
    assertEquals(all.themes[1].colors.panel, LIGHT.colors.panel);

    assertEquals((await hub.post("/admin/api/theme", { theme: "light" })).body, { ok: true, theme: "light" });
    const light = await sheet();
    assert(
      light.startsWith(own),
      "the hub's own values come first, so a name a theme leaves alone keeps its value",
    );
    const over = light.slice(own.length);
    assert(over.includes("color-scheme: light;"));
    assertEquals(coloursIn(over), LIGHT.colors);
    // Nothing a theme says is in the file but its colours: one rule, and every line of it a known name.
    assertEquals(over.match(/[{}]/g), ["{", "}"]);
    assert(over.includes(`: ${LIGHT.id}. */`));

    // Who chose it and what it was before, and nothing about the colours themselves.
    const chosen = ofType(hub, "skillfully.theme.chosen");
    assertEquals(chosen.length, 1);
    assertEquals(chosen[0].data, { theme: "light", before: "dark" });
    assertEquals(chosen[0].actor, hub.owner.id);
    // Choosing what is already chosen changes nothing and is not written down again.
    assert((await hub.post("/admin/api/theme", { theme: "light" })).body.ok);
    assertEquals(ofType(hub, "skillfully.theme.chosen").length, 1);

    for (const theme of ["no-such-theme", "", null, 7, { id: "light" }]) {
      const refused = await hub.post("/admin/api/theme", { theme });
      assertEquals(refused.body.ok, false, JSON.stringify(theme));
    }
    // Only a superuser chooses.
    const sam = await hub.member("Sam");
    const tried = await fetch(`http://127.0.0.1:${hub.port}/admin/api/theme`, {
      method: "POST",
      headers: { cookie: `sk_session=${sam.token}`, "content-type": "application/json" },
      body: JSON.stringify({ theme: "dark" }),
    });
    await tried.body?.cancel();
    assert(tried.status >= 400, String(tried.status));
    assertEquals(await sheet(), light);

    // The choice is the hub's, so it is there after a restart.
    await hub.stop();
    again = await startHub({ dbPath, plugins: [{ dir: SIM, mode: "act" }] });
    assertEquals(again.themes.chosen.id, "light");
    assertEquals(await (await fetch(`http://127.0.0.1:${again.port}/_hub/tokens.css`)).text(), light);
  } finally {
    await (again ?? hub).stop();
    await Deno.remove(dbPath).catch(() => {});
  }
});
