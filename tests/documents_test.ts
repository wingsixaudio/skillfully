// A screen keeps documents with the hub. Who may read and change them follows the screen's abilities.

import { assert, assertEquals } from "./assert.ts";
import { Documents } from "../core/documents.ts";
import { FADER, hubWith, ofType, Phone, SIM, until } from "./helpers.ts";

/** A screen that keeps notes: some people read them, some change one of them, some change any. */
async function notesScreen(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "skillfully-notes-" });
  await Deno.writeTextFile(
    `${dir}/plugin.json`,
    JSON.stringify({
      kind: "screen",
      id: "notes",
      name: "Notes",
      description: "A screen that keeps a few notes, for the tests.",
      version: "0.1.0",
      contract: "1",
      entry: "index.html",
      uses: { documents: "write", any: "read" },
      abilities: [
        {
          id: "read",
          title: "Read the notes",
          description: "See every note.",
          allows: { documents: "read" },
        },
        {
          id: "mine",
          title: "Change my own note",
          description: "Change the note called mine, and no other.",
          allows: { documents: { access: "write", keys: ["mine"] } },
        },
        {
          id: "arrange",
          title: "Change any note",
          description: "Add, change and remove notes.",
          allows: { documents: "write" },
        },
        {
          id: "devices",
          title: "See devices",
          description: "See every device it is given.",
          allows: { any: "read" },
        },
      ],
    }),
  );
  await Deno.writeTextFile(`${dir}/index.html`, "<!doctype html><title>Notes</title>");
  return dir;
}

Deno.test("a screen's documents are read and changed only by those its abilities allow", async () => {
  const notes = await notesScreen();
  const hub = await hubWith([{ dir: SIM }, { dir: FADER }, { dir: notes }]);
  const role = (name: string, abilities: string[]) => {
    const r = hub.accounts.saveRole(hub.owner.id, { name, grants: { notes: abilities } }, () => true);
    assert(r.ok);
    return r.role.id;
  };
  const reader = await Phone.connect(
    hub,
    await hub.member("Rae", { roles: [role("Reader", ["read"])] }),
    "notes",
  );
  const own = await Phone.connect(hub, await hub.member("Mo", { roles: [role("Own", ["mine"])] }), "notes");
  const arranger = await Phone.connect(
    hub,
    await hub.member("Ari", { roles: [role("Arranger", ["arrange"])] }),
    "notes",
  );
  const looker = await Phone.connect(
    hub,
    await hub.member("Lou", { roles: [role("Looker", ["devices"])] }),
    "notes",
  );

  // Nothing is kept to begin with, and each person is told what they could do.
  assertEquals((await reader.docs()).docs, []);
  assertEquals([(await reader.docs()).create, (await own.docs()).create, (await arranger.docs()).create], [
    false,
    false,
    true,
  ]);

  // Someone who may change any of them keeps one. Everyone who may read it is told, without asking.
  const saved = await arranger.putDoc("main", { title: "Sunday", items: [{ b: 2, a: 1 }] });
  assertEquals([saved.ok, saved.id], [true, "main"]);
  // They are told about that one document, not sent everything the screen keeps all over again.
  await until(
    "both are told",
    () => [reader, arranger].every((p) => p.messages.some((m) => m.type === "doc")),
  );
  const told = reader.messages.filter((m) => m.type === "doc").at(-1);
  assertEquals(told, {
    type: "doc",
    id: "main",
    doc: { title: "Sunday", items: [{ a: 1, b: 2 }] },
    write: false,
  });
  assertEquals(arranger.messages.filter((m) => m.type === "doc").at(-1).write, true);
  assertEquals(reader.messages.filter((m) => m.type === "docs" && m.ref === null).length, 0);
  const logged = ofType(hub, "skillfully.document.saved")[0];
  assertEquals([logged.subject, logged.actor, logged.via], ["notes:main", arranger.id, "screen/notes"]);
  assert(!JSON.stringify(logged).includes("Sunday"), "what was kept is not in the log");

  // A person who may only read cannot change anything, whatever their screen sends. It is on the record.
  const refused = await reader.putDoc("main", { title: "Mine now" });
  assertEquals(refused.ok, false);
  assert(refused.message.includes("cannot change main"));
  assertEquals((await reader.removeDoc("main")).ok, false);
  assertEquals(ofType(hub, "skillfully.document.refused").length, 2);
  assertEquals((await reader.docs()).docs[0].doc.title, "Sunday");

  // An ability can reach one document by name and no other.
  assertEquals((await own.putDoc("main", { title: "Nope" })).ok, false);
  assertEquals((await own.putDoc("mine", { note: "louder please" })).ok, true);
  // And then that one is all this person is given: an ability that writes one reads that one.
  assertEquals((await own.docs()).docs.map((d: { id: string; write: boolean }) => [d.id, d.write]), [[
    "mine",
    true,
  ]]);
  assertEquals((await arranger.docs()).docs.map((d: { id: string }) => d.id), ["main", "mine"]);

  // "Every kind of device" never means a screen's documents. Those are asked for by name.
  assertEquals((await looker.docs()).ok, false);
  assertEquals((await looker.putDoc("main", { title: "x" })).ok, false);

  // A document is a JSON object of a sensible size, under a plain name. Anything else is refused.
  for (
    const [id, doc] of [["Main", {}], ["../main", {}], ["", {}], [7, {}], ["ok", []], ["ok", "text"], [
      "ok",
      null,
    ], ["ok", { big: "x".repeat(70_000) }]] as [unknown, unknown][]
  ) {
    assertEquals((await arranger.putDoc(id, doc)).ok, false, JSON.stringify(id));
  }
  assertEquals((await arranger.docs()).docs.length, 2);

  // Removing is the same permission as keeping.
  assertEquals((await arranger.removeDoc("mine")).ok, true);
  assertEquals((await arranger.docs()).docs.map((d: { id: string }) => d.id), ["main"]);
  assertEquals(ofType(hub, "skillfully.document.removed").length, 1);

  // A screen that never said it uses documents has none, even for a superuser.
  const fader = await Phone.connect(hub, hub.owner, "one-fader");
  assertEquals((await fader.docs()).ok, false);
  assertEquals((await fader.putDoc("main", {})).ok, false);

  for (const p of [reader, own, arranger, looker, fader]) await p.close();
  await hub.stop();
  await Deno.remove(notes, { recursive: true });
});

Deno.test("a screen can ask for its documents' names alone, and for some of them by name", async () => {
  const notes = await notesScreen();
  const dataDir = await Deno.makeTempDir({ prefix: "skillfully-names-" });
  const hub = await hubWith([{ dir: SIM }, { dir: notes }], ":memory:", { dataDir });
  const role = (name: string, abilities: string[]) => {
    const r = hub.accounts.saveRole(hub.owner.id, { name, grants: { notes: abilities } }, () => true);
    assert(r.ok);
    return r.role.id;
  };
  const arranger = await Phone.connect(
    hub,
    await hub.member("Ari", { roles: [role("Arranger", ["arrange"])] }),
    "notes",
  );
  const own = await Phone.connect(hub, await hub.member("Mo", { roles: [role("Own", ["mine"])] }), "notes");
  const looker = await Phone.connect(
    hub,
    await hub.member("Lou", { roles: [role("Looker", ["devices"])] }),
    "notes",
  );
  for (const id of ["main", "mine", "spare"]) {
    assertEquals((await arranger.putDoc(id, { title: id, body: "x".repeat(20_000) })).ok, true);
  }

  // The names alone: which there are and whether this person may change each, with none of what is in them.
  const names = await arranger.docs({ names: true });
  assertEquals([names.ok, names.names, names.create], [true, true, true]);
  assertEquals(names.docs, [{ id: "main", write: true }, { id: "mine", write: true }, {
    id: "spare",
    write: true,
  }]);
  assert(JSON.stringify(names).length < 300, "an answer of names stays small whatever is kept");

  // Some of them by name. The answer says which names it is an answer about.
  const some = await arranger.docs({ ids: ["spare", "main", "never-kept", "spare"] });
  assertEquals([some.ok, some.ids], [true, ["spare", "main", "never-kept"]]);
  assertEquals(
    some.docs.map((d: { id: string; write: boolean; doc: { title: string } }) => [
      d.id,
      d.write,
      d.doc.title,
    ]),
    [["main", true, "main"], ["spare", true, "spare"]],
  );
  assertEquals((await arranger.docs({ ids: [] })).docs, []);

  // Asking by name reaches nothing a plain ask would not. A name this person may not read is answered
  // exactly as a name nothing is kept under.
  assertEquals((await own.docs({ names: true })).docs, [{ id: "mine", write: true }]);
  const tried = await own.docs({ ids: ["main", "mine", "never-kept"] });
  assertEquals(tried.docs.map((d: { id: string }) => d.id), ["mine"]);
  assertEquals((await looker.docs({ names: true })).ok, false);
  assertEquals((await looker.docs({ ids: ["main"] })).docs, []);

  // A file put there by hand that is not a document has a name and nothing to give. Asking does not touch it.
  const dir = `${dataDir}/config/screens/notes`;
  await Deno.writeTextFile(`${dir}/broken.json`, "{ not json");
  await Deno.writeTextFile(`${dir}/Bad Name.json`, "{}");
  assertEquals((await arranger.docs({ names: true })).docs.map((d: { id: string }) => d.id), [
    "broken",
    "main",
    "mine",
    "spare",
  ]);
  assertEquals((await arranger.docs({ ids: ["broken", "main"] })).docs.map((d: { id: string }) => d.id), [
    "main",
  ]);
  assertEquals((await arranger.docs()).docs.map((d: { id: string }) => d.id), ["main", "mine", "spare"]);
  assertEquals(await Deno.readTextFile(`${dir}/broken.json`), "{ not json");

  // A name cannot climb out of the screen's folder, and an ask that is not a list of names is refused.
  await Deno.writeTextFile(`${dataDir}/config/outside.json`, '{"secret":true}');
  assertEquals((await arranger.docs({ ids: ["../outside", "..", "/etc/hosts", "MAIN"] })).docs, []);
  for (const ids of ["main", { 0: "main" }, [7], [null], Array.from({ length: 201 }, (_, n) => `n${n}`)]) {
    const no = await arranger.docs({ ids });
    assertEquals([no.ok, no.docs], [false, []], JSON.stringify(ids).slice(0, 40));
    assert(no.message.startsWith("Could not read those documents:"));
  }
  // Anything but true for `names` is the plain ask.
  assertEquals((await arranger.docs({ names: "yes" })).docs[0].doc.title, "main");

  // Reading is not on the record: only keeping, removing and being refused are.
  assertEquals(ofType(hub, "skillfully.document.saved").length, 3);
  assertEquals(ofType(hub, "skillfully.document.refused").length, 0);

  for (const p of [arranger, own, looker]) await p.close();
  await hub.stop();
  await Deno.remove(notes, { recursive: true });
  await Deno.remove(dataDir, { recursive: true });
});

Deno.test("documents are files a person or an agent can write, and a broken one never breaks the screen", async () => {
  const dataDir = await Deno.makeTempDir({ prefix: "skillfully-docs-" });
  const docs = new Documents(dataDir);
  await docs.put("notes", "main", { b: 1, a: { d: 1, c: 2 } });
  const path = `${dataDir}/config/screens/notes/main.json`;
  assertEquals(
    await Deno.readTextFile(path),
    '{\n  "a": {\n    "c": 2,\n    "d": 1\n  },\n  "b": 1\n}\n',
    "kept in the one stable form",
  );

  // Someone writes files beside it: one good, and several that are not documents.
  const dir = `${dataDir}/config/screens/notes`;
  await Deno.writeTextFile(`${dir}/by-hand.json`, '{"made":"by an agent"}');
  await Deno.writeTextFile(`${dir}/broken.json`, "{ not json");
  await Deno.writeTextFile(`${dir}/list.json`, "[1,2]");
  await Deno.writeTextFile(`${dir}/Bad Name.json`, "{}");
  await Deno.writeTextFile(`${dir}/notes.txt`, "{}");
  assertEquals((await docs.list("notes")).map((d) => d.id), ["by-hand", "main"]);
  // The names are given without opening anything, so the ones that will not read are among them.
  assertEquals(await docs.names("notes"), ["broken", "by-hand", "list", "main"]);
  assertEquals(await docs.get("notes", "by-hand"), { made: "by an agent" });
  assertEquals([await docs.get("notes", "broken"), await docs.get("notes", "list")], [null, null]);
  // A link is not a document, wherever it points.
  await Deno.symlink(path, `${dir}/linked.json`);
  assertEquals([(await docs.names("notes")).includes("linked"), await docs.get("notes", "linked")], [
    false,
    null,
  ]);
  assertEquals(await docs.get("notes", "../../../config/screens/notes/main"), null);
  assertEquals(await Deno.readTextFile(`${dir}/broken.json`), "{ not json", "left exactly as it was");
  // One screen's documents are not another's, and a name cannot climb out of its folder.
  assertEquals(await docs.list("other"), []);
  assertEquals(await docs.list("../devices"), []);
  await docs.remove("notes", "main");
  assertEquals((await docs.list("notes")).map((d) => d.id), ["by-hand"]);
  await Deno.remove(dataDir, { recursive: true });

  // A hub with no data folder keeps them for as long as it runs.
  const held = new Documents(undefined);
  await held.put("notes", "main", { a: 1 });
  assertEquals(await held.list("notes"), [{ id: "main", doc: { a: 1 } }]);
  assertEquals([await held.names("notes"), await held.get("notes", "main"), await held.get("notes", "no")], [
    ["main"],
    { a: 1 },
    null,
  ]);
});

Deno.test("saves of one document land in the order they were asked for, so the last one is the one kept", async () => {
  const dataDir = await Deno.makeTempDir();
  const docs = new Documents(dataDir);
  // Asked for one straight after another, as a screen does when someone adds a thing and names it at once.
  const asked = Array.from(
    { length: 30 },
    (_, n) => docs.put("notes", "main", { n, pad: "x".repeat(n % 2 ? 40_000 : 10) }),
  );
  // One that is refused in the middle does not hold up the ones behind it.
  const refused = docs.put("notes", "Not A Name", { n: -1 });
  await Promise.all(asked);
  let said = "";
  await refused.catch((e) => (said = (e as Error).message));
  assert(said.includes("name"), said);
  assertEquals((await docs.list("notes")).map((d) => [d.id, (d.doc as { n: number }).n]), [["main", 29]]);
  // A removal waits its turn too.
  const put = docs.put("notes", "main", { n: 30 }),
    gone = docs.remove("notes", "main"),
    again = docs.put("notes", "main", { n: 31 });
  await Promise.all([put, gone, again]);
  assertEquals((await docs.list("notes")).map((d) => (d.doc as { n: number }).n), [31]);
  await Deno.remove(dataDir, { recursive: true });
});
