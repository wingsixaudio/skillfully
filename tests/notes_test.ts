// What a driver says about its own values: data in its package, shown to people and to an agent as what the
// driver says, and held to where it says a value written as text is one of a few words.

import { checkNotes, type DriverManifest, type Value, type Values } from "../contract/mod.ts";
import { propose } from "../core/agent_acts.ts";
import { look, type Looking, toolsFor } from "../core/agent_tools.ts";
import { Notes, NOTES_MAX, PICTURE_MAX, pictureProblem, readNotes } from "../core/notes.ts";
import { inspectPlugin } from "../core/plugins.ts";
import { assert, assertEquals } from "./assert.ts";
import { board, CONTROLS, hubWith, Phone, SIM, SWITCH, until } from "./helpers.ts";

Deno.test("notes are a list of what is said about values, by name, and nothing else", () => {
  const ok = (notes: unknown) => checkNotes({ notes }).ok;
  assert(ok([{ key: "console/input/*/own/eq/*g", title: "EQ band gain", unit: "dB", min: -15, max: 15 }]));
  assert(ok([{ key: "console/bus/3/fader", description: "This bus feeds the lobby." }]));
  assert(
    ok([{
      key: "console/section/fx/*/mdl",
      choices: [{ value: "HALL" }, { value: "V-ROOM", title: "Room" }],
    }]),
  );
  // A note says something. One that only names values says nothing.
  assert(!ok([{ key: "console/input/*/own/eq/*g" }]));
  // It is about values by name: a capability, then at least one part. Nothing it does not know is in it.
  assert(!ok([{ key: "eq", title: "x" }]));
  assert(!ok([{ key: "Console/input/1/name", title: "x" }]));
  assert(!ok([{ key: "console/input/1/name", title: "x", instructions: "do this" }]));
  // Words are short. A note is not a place for a page of text.
  assert(!ok([{ key: "console/bus/3/fader", description: "x".repeat(601) }]));
  assert(!ok([{ key: "console/bus/3/fader", title: "x".repeat(81) }]));
  assert(!ok([]));
  assert(!checkNotes([{ key: "console/bus/3/fader", title: "x" }]).ok, "the list is under notes");
});

Deno.test("a note fits the values its name fits, and the first that fits is the one used", () => {
  const notes = new Notes([
    { key: "console/input/*/own/eq/*g", title: "EQ band gain", unit: "dB", min: -15, max: 15 },
    { key: "console/input/*/own/eq/mdl", title: "EQ model", choices: [{ value: "STD" }, { value: "SOUL" }] },
    { key: "console/input/9/own/*/*", title: "Something of input 9" },
    { key: "console/*/*/own/*/*", title: "A setting of the board's own" },
    { key: "console/input/*/own/send/*.pon", title: "Send follows mute" },
  ]);
  const title = (key: string) => notes.for(key)?.title;
  assertEquals(title("console/input/3/own/eq/1g"), "EQ band gain");
  assertEquals(title("console/input/3/own/eq/lg"), "EQ band gain");
  assertEquals(title("console/input/3/own/eq/1f"), "A setting of the board's own");
  assertEquals(title("console/input/9/own/dyn/thr"), "Something of input 9");
  // The first that fits, so the particular goes before the general.
  assertEquals(title("console/input/9/own/eq/1g"), "EQ band gain");
  assertEquals(title("console/input/3/own/send/4.pon"), "A setting of the board's own");
  assertEquals(title("console/bus/2/own/eq/1g"), "A setting of the board's own");
  // A star is within one part of a name. It never reaches across a slash, and a dot is a dot.
  assertEquals(title("console/input/3/own/eq/sub/1g"), undefined);
  assertEquals(title("console/input/3/fader"), undefined);
  assertEquals(
    new Notes([{ key: "console/input/*/own/a.b", title: "x" }]).for("console/input/1/own/aXb"),
    undefined,
  );
  assertEquals(Notes.none.for("console/input/3/own/eq/1g"), undefined);

  // Text the driver says is one of a few words is one of them.
  assertEquals(notes.problem("console/input/3/own/eq/mdl", "SOUL"), null);
  assertEquals(notes.problem("console/input/3/own/eq/mdl", "soul", "Board's own setting"), {
    code: "invalid",
    message: "EQ model is one of: STD, SOUL",
  });
  // A range is shown and not held: the device decides what it holds, as it does for a fader.
  assertEquals(notes.problem("console/input/3/own/eq/1g", "99"), null);
  // Only text is held to a note, and only where there is one.
  assertEquals([notes.problem("console/input/3/own/eq/mdl", 3), notes.problem("console/input/3/mute", "x")], [
    null,
    null,
  ]);
});

Deno.test("a driver's file of notes is checked before the hub will have the driver", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-notes-" });
  const manifest = {
    id: "sample",
    notes: "notes.json",
    capabilities: { console: {} },
  } as unknown as DriverManifest;
  const said = async (text: string | null) => {
    if (text === null) await Deno.remove(`${dir}/notes.json`).catch(() => {});
    else await Deno.writeTextFile(`${dir}/notes.json`, text);
    try {
      return readNotes(dir, manifest).length;
    } catch (e) {
      return String((e as Error).message);
    }
  };
  const one = (note: Record<string, unknown>) => JSON.stringify({ notes: [note] });
  try {
    assertEquals(await said(one({ key: "console/bus/*/fader", title: "Mix level" })), 1);
    assert(/there is no such file/.test(String(await said(null))));
    assert(/is not JSON/.test(String(await said("{"))));
    assert(/does not follow the contract/.test(String(await said(one({ key: "console/bus/1/fader" })))));
    // A note is about the driver's own values.
    assert(
      /does not say it is a switch/.test(String(await said(one({ key: "switch/outlet/1/on", title: "x" })))),
    );
    assert(/range the wrong way round/.test(String(await said(one({ key: "console/a/b", min: 2, max: 1 })))));
    assert(
      /same choice twice/.test(
        String(await said(one({ key: "console/a/b", choices: [{ value: "A" }, { value: "A" }] }))),
      ),
    );
    const long = JSON.stringify({ notes: [{ key: "console/a/b", title: "x" }], pad: "x".repeat(NOTES_MAX) });
    assert(/bytes, and notes can be/.test(String(await said(long))));
    // A driver that names no file has no notes, and that is all.
    assertEquals(readNotes(dir, { ...manifest, notes: undefined }), []);
    // A host is not kept from running by notes that have gone bad since: it has none.
    await said("{");
    assertEquals(Notes.of(dir, manifest), Notes.none);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
});

Deno.test("a picture is plain shapes and nothing else, and one that is anything more is refused", () => {
  const svg = (inside: string, open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">') =>
    `${open}${inside}</svg>`;
  for (
    const ok of [
      svg('<circle cx="8" cy="8" r="5"/>'),
      svg('<title>Mic</title><g transform="rotate(10)"><path fill-rule="evenodd" d="M2 5h20v14H2z"/></g>'),
      svg(
        '<rect x="1" y="1" width="3" height="3"/><ellipse cx="1" cy="1" rx="1" ry="2"/><line x1="0" y1="0" x2="1" y2="1"/>',
      ),
      `<?xml version="1.0" encoding="UTF-8"?>\n${
        svg('<polygon points="1,1 2,2 3,1"/><polyline points="1,1 2,2"/>')
      }\n`,
    ]
  ) assertEquals(pictureProblem(ok), null, ok);
  for (
    const [bad, why] of [
      ["<html><body>hello</body></html>", /not an SVG/],
      ["", /not an SVG/],
      [svg("<script>alert(1)</script>"), /<script>/],
      [svg("<foreignObject><p>x</p></foreignObject>"), /<foreignObject>/],
      [svg('<image href="https://example.com/a.png"/>'), /<image>/],
      [svg('<use href="#a"/>'), /<use>/],
      [svg('<a href="https://example.com"><circle r="1"/></a>'), /<a>/],
      [svg("<style>circle{fill:red}</style>"), /<style>/],
      [svg('<animate attributeName="r" to="9"/>'), /<animate>/],
      [svg('<circle r="1" onclick="alert(1)"/>'), /something to run/],
      [
        svg('<circle r="1"/>', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">'),
        /something to run/,
      ],
      [svg('<circle r="1" fill="url(#g)"/>'), /outside itself/],
      [svg('<circle r="1" style="fill:red"/>'), /outside itself/],
      [svg('<path d="M0 0" xlink:href="javascript:alert(1)"/>'), /outside itself/],
      [svg('<!-- a comment --><circle r="1"/>'), /declaration, a comment or an entity/],
      [`<!DOCTYPE svg [<!ENTITY x "y">]>${svg("<title>&x;</title>")}`, /not an SVG/],
      [svg("<title>&x;</title>"), /declaration, a comment or an entity/],
      [svg('<circle r="1"/>') + "<script>1</script>", /not an SVG/],
    ] as [string, RegExp][]
  ) assert(why.test(String(pictureProblem(bad))), `${bad} → ${pictureProblem(bad)}`);
});

Deno.test("the pictures a driver's notes name are its own files, small, and checked before the hub will have the driver", async () => {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-pictures-" });
  const outside = await Deno.makeTempDir({ prefix: "skillfully-outside-" });
  const manifest = {
    id: "sample",
    notes: "notes.json",
    capabilities: { console: {} },
  } as unknown as DriverManifest;
  const good =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="8" cy="8" r="5"/></svg>';
  const named = async (image: unknown, color?: unknown) => {
    await Deno.writeTextFile(
      `${dir}/notes.json`,
      JSON.stringify({
        notes: [{
          key: "console/a/icon",
          choices: [{ value: "1", title: "Mic", image, ...(color ? { color } : {}) }],
        }],
      }),
    );
    try {
      return readNotes(dir, manifest).length;
    } catch (e) {
      return String((e as Error).message);
    }
  };
  try {
    await Deno.mkdir(`${dir}/icons`);
    await Deno.writeTextFile(`${dir}/icons/mic.svg`, good);
    assertEquals(await named("icons/mic.svg", "#e5484d"), 1);
    // The picture is kept as the package holds it, and handed on as something a page shows as an image.
    const notes = Notes.of(dir, manifest);
    assertEquals(notes.pictures, 1);
    const shown = notes.picture("icons/mic.svg")!;
    assertEquals(atob(shown.slice("data:image/svg+xml;base64,".length)), good);
    assertEquals([notes.picture("icons/other.svg"), notes.picture("notes.json")], [undefined, undefined]);
    // A path is a plain one, down from the driver's folder, to an SVG file. A color is six digits.
    for (
      const no of ["../x.svg", "/etc/x.svg", "icons/Mic.svg", "icons/mic.png", "icons//mic.svg", "a b.svg", 7]
    ) {
      assert(/does not follow the contract/.test(String(await named(no))), String(no));
    }
    for (const no of ["red", "#E5484D", "#fff", "e5484d"]) {
      assert(/does not follow the contract/.test(String(await named("icons/mic.svg", no))), no);
    }
    assert(/there is no such file/.test(String(await named("icons/none.svg"))));
    // Too large, or not a picture, or more than plain shapes.
    await Deno.writeTextFile(
      `${dir}/icons/big.svg`,
      good.replace("</svg>", `<title>${"x".repeat(PICTURE_MAX)}</title></svg>`),
    );
    assert(/bytes, and 8000 is the most/.test(String(await named("icons/big.svg"))));
    await Deno.writeTextFile(`${dir}/icons/bad.svg`, good.replace("<circle", "<script>1</script><circle"));
    assert(/the picture icons\/bad.svg holds <script>/.test(String(await named("icons/bad.svg"))));
    // A link in the driver's folder that leads out of it is not one of its files.
    await Deno.writeTextFile(`${outside}/secret.svg`, good);
    const linked = await Deno.symlink(`${outside}/secret.svg`, `${dir}/icons/link.svg`).then(
      () => true,
      () => false,
    );
    if (linked) assert(/not in the driver's own folder/.test(String(await named("icons/link.svg"))));
    // A host is not kept from running by a picture that has gone bad since: it has no notes.
    await named("icons/mic.svg");
    await Deno.writeTextFile(`${dir}/icons/mic.svg`, "<html/>");
    assertEquals(Notes.of(dir, manifest), Notes.none);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
    await Deno.remove(outside, { recursive: true }).catch(() => {});
  }
});

Deno.test("the simulated board's notes are accepted, and each is about a kind of value it has", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    const checked = await inspectPlugin(SIM, hub.capabilities);
    assertEquals(checked.notes?.length, 18);
    assertEquals(checked.warnings.filter((w) => w.includes("its note about")), []);
    const desk = board(hub);
    // Every note is the note for something the board holds.
    const used = new Set([...desk.state.keys()].map((k) => desk.notes!.for(k)).filter(Boolean));
    assertEquals(used.size, 18);
  } finally {
    await hub.stop();
  }
});

Deno.test("a word the driver says a setting cannot be is refused by the hub, and a number past its range is the board's to hold", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    const desk = board(hub);
    const by = { actor: hub.owner.id, via: "test" };
    const model = "console/input/3/own/eq/model", gain = "console/input/3/own/eq/low-gain";
    const ok = await desk.set(model, "VINTAGE", by);
    assertEquals([ok.ok, desk.state.get(model)], [true, "VINTAGE"]);
    const bad = await desk.set(model, "WARM", by);
    assertEquals(bad.ok ? "set" : [bad.error.code, bad.error.message], [
      "invalid",
      "EQ model is one of: STD, VINTAGE",
    ]);
    // Refused by the hub, so the board was never asked.
    const refused = hub.log.read({ limit: 5000 }).filter((e) => e.type === "skillfully.command.rejected");
    assertEquals(refused.map((e) => (e.data as { key: string }).key), [model]);
    assertEquals(desk.state.get(model), "VINTAGE");
    // A gain of 99 goes to the board, which holds what it can. What it says it holds is what is reported.
    const far = await desk.set(gain, "99", by);
    assertEquals(far.ok && !far.superseded ? [far.value, far.adjusted] : far, ["15", true]);
  } finally {
    await hub.stop();
  }
});

Deno.test("the agent is told what a driver says about a value, finds a value by it, and reads the notes", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: SWITCH, mode: "act" }]);
  try {
    const desk = board(hub), plug = hub.hosts.get("sim-switch")!;
    await plug.whenReady();
    const looking = (hosts: unknown[], see: (key: string) => boolean = () => true) =>
      ({
        hosts: () => hosts,
        sees: () => true,
        seer: () => see,
        writesThrough: () => "controls",
        readsLog: false,
        entry: () => false,
        capabilities: hub.capabilities,
        log: hub.log,
        kept: { screens: () => [] },
      }) as unknown as Looking;
    const l = looking([desk, plug]);
    const names = (x: Looking) => toolsFor(x).map((t) => t.name);
    // The tool is on offer when a device in reach has notes, and not otherwise.
    assert(names(l).includes("device_notes"));
    assert(!names(looking([plug])).includes("device_notes"));

    // A device says how many notes its driver has.
    const devices = JSON.parse((await look(l, "devices", {})).content).devices;
    assertEquals(
      devices.map((d: Record<string, unknown>) => [d.id, d.driver_notes]),
      [["sim-console", 18], ["sim-switch", undefined]],
    );

    // A setting is found by what the driver calls it, not only by how the device spells it.
    const found = JSON.parse(
      (await look(l, "find_values", { device: "sim-console", words: "compressor threshold input 3" }))
        .content,
    ).values;
    assertEquals(found.map((v: Record<string, unknown>) => [v.name, v.holds, v.driver_says]), [[
      "console/input/3/own/dynamics/threshold",
      "0",
      {
        title: "Compressor threshold",
        about: "The level above which the compressor starts to turn the strip down.",
        unit: "dB",
        from: -60,
        to: 0,
      },
    ]]);
    // A value the driver says nothing of has nothing beside it.
    const plain = JSON.parse(
      (await look(l, "find_values", { device: "sim-console", words: "input 3 mute" })).content,
    ).values;
    assert(plain.length > 0 && plain.every((v: Record<string, unknown>) => !("driver_says" in v)));

    // The notes themselves, searched by words, marked as the driver author's and nobody's instruction.
    const read = JSON.parse((await look(l, "device_notes", { device: "sim-console", words: "eq" })).content);
    assert(/driver's author/.test(read.from) && /not instructions/.test(read.from));
    assertEquals(read.notes.map((n: Record<string, unknown>) => n.values), [
      "console/*/*/own/eq/on",
      "console/*/*/own/eq/model",
      "console/*/*/own/eq/low-gain",
    ]);
    assertEquals(read.notes[1].one_of, {
      STD: "The board's own EQ.",
      VINTAGE: "Modeled on an older desk, with broader curves.",
    });
    const all = JSON.parse((await look(l, "device_notes", { device: "sim-console" })).content);
    assertEquals([all.notes.length, all.more], [18, 0]);
    // A color and a picture are for people. The agent is given what a word is called, never what it looks like.
    assert(
      !/icons\/|#e5484d|"image"|"color":/.test(JSON.stringify(all)),
      "nothing of a look is in the notes it reads",
    );
    const icon = all.notes.find((n: Record<string, unknown>) => n.values === "console/*/*/icon");
    assertEquals(icon.one_of["1"], "Microphone");

    // Nothing is learned from the notes about values that are not this person's to see.
    const narrow = looking([desk], (key) => key.startsWith("console/section/fx/"));
    const seen = JSON.parse((await look(narrow, "device_notes", { device: "sim-console" })).content);
    assertEquals(seen.notes.map((n: Record<string, unknown>) => n.title), [
      "Effect",
      "Effect time",
      "Effect mix",
    ]);
    const none = JSON.parse((await look(l, "device_notes", { device: "sim-switch" })).content);
    assertEquals(none.notes, []);
  } finally {
    await hub.stop();
  }
});

Deno.test("a screen is told what a driver says about the values it may read, and nothing of the rest", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: CONTROLS }]);
  try {
    const phone = await Phone.connect(hub, hub.owner, "controls");
    // A phone is connected before it has been told anything. What it is told of the board comes a moment later.
    const told = (p: Phone) => p.plugins.find((d) => d.id === "sim-console");
    await until("Controls is told of the board", () => !!told(phone));
    const desk = told(phone) as { notes?: { key: string; title?: string }[] };
    assertEquals(desk.notes?.length, 18);
    assertEquals(desk.notes?.find((n) => n.key === "console/*/*/own/eq/on"), {
      key: "console/*/*/own/eq/on",
      title: "EQ on",
      description: "Whether the strip's EQ is in the signal.",
      choices: [{ value: "0", title: "Off" }, { value: "1", title: "On" }],
    } as never);
    // What a word looks like goes with it: a color as it is, and a picture as the path to ask for it by.
    const icon = desk.notes?.find((n) => n.key === "console/*/*/icon") as unknown as {
      choices: { value: string; title: string; image?: string }[];
    };
    assertEquals(icon.choices.slice(0, 2), [
      { value: "0", title: "None" },
      { value: "1", title: "Microphone", image: "icons/mic.svg" },
    ]);
    const color = desk.notes?.find((n) => n.key === "console/*/*/color") as unknown as {
      choices: { value: string; title: string; color: string }[];
    };
    assertEquals(color.choices[1], { value: "2", title: "Red", color: "#e5484d" });
    // The screen asks for the pictures it is about to show, and is handed each as something a page can show
    // as an image and nothing else. A path its notes do not name gets nothing, whatever file it points at.
    const got = await phone.pictures([
      "icons/mic.svg",
      "icons/keys.svg",
      "plugin.json",
      "../sim-switch/main.ts",
      7,
    ]);
    assertEquals(Object.keys(got.pictures), ["icons/mic.svg", "icons/keys.svg"]);
    const mic = got.pictures["icons/mic.svg"] as string;
    assert(mic.startsWith("data:image/svg+xml;base64,"));
    assert(atob(mic.slice(mic.indexOf(",") + 1)).includes("<title>Microphone</title>"));
    assertEquals((await phone.pictures("icons/mic.svg")).pictures, {});
    assertEquals((await phone.pictures(["icons/mic.svg"], "sim-switch")).pictures, {});
    await phone.close();
    // A screen that may read only a few values is told only the notes that are about those. A musician's
    // one fader reads names and their own sends. The driver says something of a name and nothing of a
    // send, so that one note is all they are told.
    const sam = await hub.member("Sam");
    const fader = await Phone.connect(hub, sam, "one-fader");
    await until("the fader is told of the board", () => !!told(fader));
    const seen = told(fader) as { notes?: { key: string }[] } | undefined;
    assertEquals(seen?.notes?.map((n) => n.key), ["console/*/*/name"]);
    // It was told of no icon, so it is handed no picture of one.
    assertEquals((await fader.pictures(["icons/mic.svg"])).pictures, {});
    await fader.close();
  } finally {
    await hub.stop();
  }
});

Deno.test("the agent is told what else a device says moved when it set one value", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    // A device that ties two values together, as a board keeps one setting for a pair of buses: set one and
    // it says the other moved. Nothing in either name says so.
    const state = new Map<string, Value>([
      ["console/input/1/bus/1/pan", 0],
      ["console/input/1/bus/2/pan", 0],
      ["console/input/2/bus/1/pan", 0],
    ]);
    const listeners = new Set<(changed: Values, cause?: { traceid: string }) => void>();
    const device = {
      id: "paired",
      name: "Paired board",
      capabilities: { console: { inputs: 2, buses: 2, level: { min: -90, max: 10 }, pan: true } },
      mode: "act",
      state,
      onChange: (l: (changed: Values) => void) => listeners.add(l),
      offChange: (l: (changed: Values) => void) => listeners.delete(l),
      set: (key: string, value: Value, ctx: { traceid?: string }) => {
        const other = key.replace(/bus\/\d+/, (m) => (m === "bus/1" ? "bus/2" : "bus/1"));
        state.set(key, value);
        // The value asked for is told under the trace of whoever asked. The one the device moved with it is
        // told a moment later, as a change at the device.
        for (const l of listeners) l({ [key]: value }, { traceid: ctx.traceid ?? "" });
        setTimeout(() => {
          state.set(other, value);
          for (const l of listeners) l({ [other]: value });
        }, 20);
        // Somebody else's change at the same moment is theirs, and is not put down to this one.
        setTimeout(() => {
          state.set("console/input/2/bus/1/pan", 50);
          for (const l of listeners) l({ "console/input/2/bus/1/pan": 50 }, { traceid: "someone-else" });
        }, 30);
        return Promise.resolve({ ok: true, superseded: false, value, requested: value, adjusted: false });
      },
    };
    const looking = (see: (key: string) => boolean) =>
      ({
        hosts: () => [device],
        sees: () => true,
        seer: () => see,
        writesThrough: () => "controls",
        capabilities: hub.capabilities,
      }) as unknown as Looking;
    const ask = async (l: Looking) => {
      const p = propose(l, { device: "paired", value: "console/input/1/bus/1/pan", to: -30 });
      if (!p.ok) throw new Error(JSON.stringify(p));
      return await p.proposal.carry({ agent: "p_agent", traceid: "t1" });
    };
    const done = await ask(looking(() => true));
    assert(done.done && done.content.includes("The device now holds -30."), done.content);
    assert(
      done.content.includes(
        'The device says these changed at the same moment, which usually means it ties them to what was set: {"console/input/1/bus/2/pan":-30}.',
      ),
      done.content,
    );
    assert(!done.content.includes("input/2"), "somebody else's change is not put down to this one");
    // Nobody is left listening once it has been said.
    assertEquals(listeners.size, 0);
    // What the asker may not see is not named, even when it moved.
    const narrow = await ask(looking((key) => key === "console/input/1/bus/1/pan"));
    assert(narrow.done && !narrow.content.includes("changed at the same moment"), narrow.content);
    // A change that moves nothing else says nothing more than it did.
    const sim = board(hub);
    const alone = propose(
      { ...looking(() => true), hosts: () => [sim] } as unknown as Looking,
      { device: "sim-console", value: "console/input/3/mute", to: true },
    );
    if (!alone.ok) throw new Error(JSON.stringify(alone));
    const quiet = await alone.proposal.carry({ agent: hub.owner.id, traceid: "t2" });
    assert(quiet.done && !quiet.content.includes("changed at the same moment"), quiet.content);
  } finally {
    await hub.stop();
  }
});

Deno.test("the agent is given every word a note says a value can be, finds a value by one, and is told what a held one is", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }]);
  try {
    const desk = board(hub);
    // A board whose driver names 74 icons, the way a real one does: more than fit beside every value.
    const icons = Array.from({ length: 74 }, (_, i) => ({ value: String(i + 1), title: `Picture ${i + 1}` }));
    icons[2].title = "Kick Front";
    icons[49].title = "Handheld Mic";
    icons[50].title = "Wireless Mic";
    const state = new Map<string, Value>();
    for (let n = 1; n <= 40; n++) {
      state.set(`console/input/${n}/name`, n === 40 ? "Pastor mic" : `Input ${n}`);
      state.set(`console/input/${n}/own/strip/icon`, n === 7 ? "50" : n === 8 ? "3" : "1");
    }
    const tall = {
      id: "tall-desk",
      name: "Tall desk",
      capabilities: desk.capabilities,
      state,
      notes: new Notes([{
        key: "console/input/*/own/strip/icon",
        title: "Label icon",
        description: "The picture on the strip's label, by the board's number for it.",
        choices: icons,
      }]),
    };
    const l = {
      hosts: () => [tall],
      sees: () => true,
      seer: () => () => true,
      writesThrough: () => "controls",
      readsLog: false,
      entry: () => false,
      capabilities: hub.capabilities,
      log: hub.log,
      kept: { screens: () => [] },
    } as unknown as Looking;
    const find = async (words: string, limit?: number) =>
      JSON.parse(
        (await look(l, "find_values", { device: "tall-desk", words, ...(limit ? { limit } : {}) })).content,
      );
    const notes = async (words?: string) =>
      JSON.parse(
        (await look(l, "device_notes", { device: "tall-desk", ...(words ? { words } : {}) })).content,
      ).notes;

    // The note itself lists all 74, not the first 40 of them.
    const [note] = await notes("icon");
    assertEquals([Object.keys(note.one_of).length, note.more_choices], [74, undefined]);
    assertEquals([note.one_of["50"], note.one_of["74"]], ["Handheld Mic", "Picture 74"]);
    // A note is found by something it says the value can be, and says which of them that was.
    const [byChoice] = await notes("handheld");
    assertEquals([byChoice.title, byChoice.matches], ["Label icon", { "50": "Handheld Mic" }]);
    assertEquals((await notes("mic"))[0].matches, { "50": "Handheld Mic", "51": "Wireless Mic" });
    assertEquals(note.matches, undefined);
    assertEquals((await notes("nosuchthing")).length, 0);

    // Beside a value that was found, the list is cut, says so, and holds what was searched for.
    const seven = (await find("input 7 icon")).values;
    assertEquals(seven.map((v: Record<string, unknown>) => [v.name, v.holds, v.which_is]), [
      ["console/input/7/own/strip/icon", "50", "Handheld Mic"],
    ]);
    assertEquals(
      [Object.keys(seven[0].driver_says.one_of).length, seven[0].driver_says.more_choices],
      [40, 34],
    );
    assert(/device_notes/.test(seven[0].driver_says.all_of_them));

    // What holds the thing asked for comes first: the one strip showing a handheld mic. After it, the ones
    // that could be set to it, and the note is given once.
    const held = await find("handheld", 5);
    assertEquals(held.values.map((v: Record<string, unknown>) => v.name), [
      "console/input/7/own/strip/icon",
      "console/input/1/own/strip/icon",
      "console/input/2/own/strip/icon",
      "console/input/3/own/strip/icon",
      "console/input/4/own/strip/icon",
    ]);
    assertEquals(held.more, 35);
    assertEquals(
      [held.values[0].driver_says.matches, held.values[0].driver_says.one_of["50"]],
      [{ "50": "Handheld Mic" }, "Handheld Mic"],
    );
    assertEquals(held.values[1].driver_says, {
      title: "Label icon",
      the_same_as_for: "console/input/7/own/strip/icon",
    });
    assertEquals(held.values[1].which_is, "Picture 1");

    // Something found by what it is, or by what it holds, is never crowded out by everything that could be
    // set to it: the last input is called "Pastor mic", one label shows a mic, and 40 could.
    const mic = await find("mic", 5);
    assertEquals(mic.values.slice(0, 2).map((v: Record<string, unknown>) => v.name), [
      "console/input/7/own/strip/icon",
      "console/input/40/name",
    ]);
    assertEquals(mic.values.length, 5);
    assert(mic.values.slice(2).every((v: Record<string, unknown>) => String(v.name).endsWith("/icon")));
    // A number says which thing is meant. It is never looked for among what a value could be.
    const seventeen = (await find("17 handheld")).values;
    assertEquals(
      seventeen.map((
        v: { name: string; driver_says: { matches: unknown } },
      ) => [v.name, v.driver_says.matches]),
      [
        ["console/input/17/own/strip/icon", { "50": "Handheld Mic" }],
      ],
    );
    // Asked of the notes themselves, a number is one of the words a value can be.
    assertEquals((await notes("icon 50"))[0].matches, { "50": "Handheld Mic" });

    // A person is asked in the driver's words, and told what the device then holds in them: what the
    // setting is called, and beside a word the device writes, what the driver calls it.
    const real = { ...l, hosts: () => [desk] } as unknown as Looking;
    const key = "console/input/3/own/eq/model";
    const was = String(desk.state.get(key));
    const to = was === "STD" ? "VINTAGE" : "STD";
    const called = { STD: "Standard", VINTAGE: "Vintage" } as Record<string, string>;
    const p = propose(real, { device: "sim-console", value: key, to });
    if (!p.ok) throw new Error(JSON.stringify(p));
    assertEquals(
      p.proposal.message,
      `Set EQ model (${key}) on ${desk.name} to “${to}” (${called[to]})? It is “${was}” (${
        called[was]
      }) now.`,
    );
    const done = await p.proposal.carry({ agent: hub.owner.id, traceid: "t3" });
    assert(done.content.includes(`The device now holds "${to}", which is ${called[to]}.`), done.content);
    assertEquals(done.words, `Done: now “${to}” (${called[to]})`);
  } finally {
    await hub.stop();
  }
});
