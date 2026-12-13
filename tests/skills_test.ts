// Skills: written ways of doing a job, which the hub's agent is offered where it can use them.

import * as fs from "node:fs/promises";
import { lookSkills, offered, parts, SKILL_MAX, skillTools } from "../core/agent_skills.ts";
import { Capabilities, CAPABILITIES_DIR } from "../core/capabilities.ts";
import { inspectPlugin } from "../core/plugins.ts";
import { assert, assertEquals } from "./assert.ts";
import { CONTROLS, hubWith, ROOT, SIM, type TestHub } from "./helpers.ts";
import { pretendModel, type Reply, results, says, type Sent, uses } from "./pretend_model.ts";

const EXPLAIN = `${ROOT}/plugins/explain-a-change`;

/** A skill in a folder of its own, with whatever it says it needs. */
async function skillIn(
  root: string,
  id: string,
  usesWhat: Record<string, string>,
  text = `# ${id}\n\nDo the job carefully.\n`,
): Promise<string> {
  const dir = `${root}/${id}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    `${dir}/plugin.json`,
    JSON.stringify({
      kind: "skill",
      id,
      name: `The ${id} skill`,
      description: "A skill written for a test.",
      version: "1.2.3",
      contract: "1",
      entry: "SKILL.md",
      uses: usesWhat,
    }),
  );
  await fs.writeFile(
    `${dir}/SKILL.md`,
    `---\nname: ${id}\ndescription: Use when asked to do the ${id} job.\n---\n\n${text}`,
  );
  return dir;
}

/** A hub with a board, three skills, an agent that sees the board, and a pretend model. */
async function withSkills(reply: (sent: Sent, nth: number) => Reply | Promise<Reply>) {
  const root = await fs.mkdtemp(`${await fs.realpath(Deno.env.get("TMPDIR") ?? "/tmp")}/skills-`);
  const setting = await skillIn(root, "set-levels", { console: "write" });
  const planning = await skillIn(root, "read-the-plan", { plan: "read" });
  const model = pretendModel(reply);
  const hub = await hubWith(
    [{ dir: SIM, mode: "act" }, { dir: CONTROLS }, { dir: EXPLAIN }, { dir: setting }, { dir: planning }],
    ":memory:",
    { engine: { againMs: 10 } },
  );
  const by = hub.owner.id;
  const role = hub.accounts.saveRole(by, { name: "Sees all", grants: { controls: ["watch"] } }, () => true);
  assert(role.ok);
  const made = hub.agent.make(by, "Robin");
  assert(made.ok);
  assert(hub.accounts.setRoles(by, made.person.id, [role.role.id]).ok);
  assert(hub.agent.setKey(by, "sk-test-NEVER-SEEN").ok);
  assert(hub.agent.set(by, { address: model.address }).ok);
  assert(hub.agent.turn(by, true).ok);
  return {
    hub,
    model,
    robin: hub.accounts.person(made.person.id)!,
    owner: hub.accounts.person(by)!,
    async done() {
      await hub.stop();
      await model.stop();
      await fs.rm(root, { recursive: true });
    },
  };
}
const toolNames = (sent: Sent) => sent.body.tools.map((x: { name: string }) => x.name);
const looked = (hub: TestHub) =>
  hub.log.read({ limit: 500 }).filter((e) => e.type === "skillfully.agent.looked").map((e) => e.data);

Deno.test("the agent is offered the skills it can use, reads one, and what it read is on the record", async () => {
  const t = await withSkills((_sent, nth) =>
    nth === 1
      ? [says("Input 1 is called Input 1.")]
      : nth === 2
      ? [uses("skills")]
      : nth === 3
      ? [uses("read_skill", { id: "explain-a-change" }), uses("read_skill", { id: "set-levels" })]
      : [says("Nobody moved it.")]
  );
  const { hub, model, owner } = t;
  try {
    // A skill that needs the log is not for an agent that may not read the log, and one that changes
    // things is not for a run that only looks. With none it can use, the agent is told of none.
    const first = await hub.engine.ask(owner, "What is input 1 called?");
    assert(first.ok, JSON.stringify(first));
    assertEquals(toolNames(model.sent[0]).filter((n: string) => /skill/.test(n)), []);
    assert(!/skills/.test(model.sent[0].body.system), "nothing is said about skills when there are none");

    // Let read the log, it is offered the one skill that needs the log.
    assert(hub.agent.set(hub.owner.id, { readsLog: true }).ok);
    const r = await hub.engine.ask(owner, "Why did input 1 jump?");
    assert(r.ok, JSON.stringify(r));
    const [, listing, reading, last] = model.sent;
    assertEquals(toolNames(listing).filter((n: string) => /skill/.test(n)), ["skills", "read_skill"]);
    // The hub says, in its own words, what a skill is and what it cannot do. No word of a skill is there.
    const system: string = listing.body.system;
    assert(/This hub keeps skills/.test(system) && /cannot let you see or change anything/.test(system));
    assert(!/Explain a change|explain-a-change|set-levels/.test(system));
    // The list: what each is called and what it is for, from the skill's own opening lines.
    const listed = JSON.parse(results(reading)[0].content);
    assertEquals(listed.skills.map((s: { id: string; name: string }) => [s.id, s.name]), [
      ["explain-a-change", "Explain a change"],
    ]);
    assert(/^Explain why a value on a Skillfully hub changed/.test(listed.skills[0].for));
    // Read whole, without its opening lines. One that this run cannot use is not there to be read.
    const [explained, refused] = results(last);
    assert(/^# Explain a change\n/.test(explained.content) && /You only read\./.test(explained.content));
    assert(!/^---/.test(explained.content));
    assertEquals([explained.is_error ?? false, refused.is_error], [false, true]);
    assert(/no skill with that id/.test(refused.content));
    assertEquals(r.looked, [
      "Looked at the skills: 1",
      "Read the skill Explain a change",
      "Looked for a skill that is not there",
    ]);
    // On the record: that it looked, which skill it read, and which version. Not what the skill said.
    const notes = looked(hub).filter((d) => /skill/.test(String(d.tool)));
    assertEquals(notes.map((d) => [d.tool, d.skill ?? null, d.version ?? null, d.found ?? null]), [
      ["skills", null, null, 1],
      ["read_skill", "explain-a-change", "0.1.0", null],
      ["read_skill", null, null, 0],
    ]);
    assert(!/You only read/.test(JSON.stringify(hub.log.read({ limit: 500 }))));
  } finally {
    await t.done();
  }
});

Deno.test("a skill is offered only to a run that can already do what the skill needs", async () => {
  const t = await withSkills(() => [says("ok")]);
  const { hub, robin, owner } = t;
  try {
    const ids = (l: Parameters<typeof offered>[0], acts: boolean) =>
      offered(l, acts).map((s) => s.manifest.id);
    // Nothing needs the log yet, and the hub has no device that holds a plan.
    let l = hub.engine.looking(robin, owner);
    assertEquals([ids(l, false), ids(l, true)], [[], ["set-levels"]]);
    assertEquals([skillTools(l, false).length, skillTools(l, true).length], [0, 2]);
    assert(hub.agent.set(hub.owner.id, { readsLog: true }).ok);
    l = hub.engine.looking(robin, owner);
    assertEquals([ids(l, false), ids(l, true)], [["explain-a-change"], ["explain-a-change", "set-levels"]]);
    // Asked by someone else, the agent reads the log only as far as that person may, and the skill that
    // needs the log is for their run only if it can.
    const sam = hub.accounts.person((await hub.member("Sam")).id)!;
    l = hub.engine.looking(robin, sam);
    assertEquals(ids(l, true).includes("explain-a-change"), l.readsLog);
    assert(ids(l, true).includes("set-levels"));
    assertEquals(ids({ ...l, readsLog: false }, true), ["set-levels"]);
    // An agent that sees no board has no use for a skill about boards.
    assert(hub.accounts.setRoles(hub.owner.id, robin.id, []).ok);
    l = hub.engine.looking(hub.accounts.person(robin.id)!, owner);
    assertEquals(ids(l, true), ["explain-a-change"]);
    // A tool that is not one of these is somebody else's to answer.
    assertEquals(await lookSkills(l, true, "devices", {}), null);
    const none = await lookSkills(l, true, "read_skill", { id: "set-levels" });
    assertEquals([none?.failed, none?.note.found], [true, 0]);
  } finally {
    await t.done();
  }
});

Deno.test("a skill opens with its name and what it is for, and is short enough to be read whole", async () => {
  assertEquals(parts("---\nname: a\ndescription: Use when asked.\n---\n\n# A\n"), {
    name: "a",
    description: "Use when asked.",
    body: "\n# A\n",
  });
  assertEquals(parts("---\r\nname: \"a b\"\r\ndescription: 'When.'\r\n---\r\nBody")?.name, "a b");
  for (
    const not of [
      "# A\n",
      "---\nname: a\n---\nBody",
      "---\ndescription: d\n---\n",
      "---\nname:\ndescription: d\n---\n",
    ]
  ) {
    assertEquals(parts(not), null, not);
  }
  const caps = await Capabilities.load(CAPABILITIES_DIR);
  const root = await fs.mkdtemp(`${await fs.realpath(Deno.env.get("TMPDIR") ?? "/tmp")}/skills-`);
  try {
    const fine = await skillIn(root, "fine", {}, "x".repeat(SKILL_MAX - 200));
    assertEquals((await inspectPlugin(fine, caps)).manifest.kind, "skill");
    const long = await skillIn(root, "long", {}, "x".repeat(SKILL_MAX));
    const said = await inspectPlugin(long, caps).then(() => "", (e) => String(e.message));
    assert(/SKILL\.md is \d+ bytes, and a skill can be 20000 at most/.test(said), said);
  } finally {
    await fs.rm(root, { recursive: true });
  }
});
