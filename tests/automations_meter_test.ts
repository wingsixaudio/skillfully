// A rule that reads a meter: how loud something is right now.
//
// A meter is not a value. The hub holds none of what one reads, so a rule can do one thing with it: compare
// it. What is loud comes and goes many times a second, so the form that acts while something is loud can
// hold on until it has been quiet for a while.

import { assert, assertEquals } from "./assert.ts";
import { checkRule, type Rule } from "../core/automations/format.ts";
import { board, hubWith, ofType, SIM, sleep, type TestHub, until } from "./helpers.ts";

const who = { actor: "p_test", via: "test" };
/** A rule's "second" is 20 ms here, so a test can wait for one. */
const FAST = { automations: { secondMs: 20 } };
const TALK = "console/input/1", MUSIC = "console/input/3/fader";
const METER = `${TALK}/meter`;

async function rule(hub: TestHub, id: string, r: Omit<Rule, "kind" | "name">) {
  const proposed = await hub.rules.propose(id, { kind: "automation", name: id, ...r }, who);
  assert(proposed.ok, JSON.stringify(proposed));
  const approved = await hub.rules.approve(id, proposed.hash, who, hub.automations.check);
  assert(approved.ok, JSON.stringify(approved));
  assert(hub.rules.setState(id, "on", who).ok);
}
const fired = (hub: TestHub, id: string) =>
  ofType(hub, "skillfully.automation.fired").filter((e) => e.subject === `hub:automation/enabled/${id}`);
const music = (hub: TestHub) => board(hub).state.get(MUSIC);
/** The pretend board's meter reads 18 under the fader while the strip is open, and nothing while it is muted. */
const talking = async (hub: TestHub, on: boolean) =>
  assert((await board(hub).set(`${TALK}/mute`, !on, who)).ok);

Deno.test("a rule turns one thing down while a meter shows another is loud, and holds on through the gaps", async () => {
  // The board takes a moment to answer, as a real one does: a fade's last step is still on its way back when
  // the next fade of the same level begins.
  const hub = await hubWith([{ dir: SIM, mode: "act", settings: { answerDelayMs: 40 } }], ":memory:", FAST);
  try {
    await talking(hub, false);
    assert((await board(hub).set(`${TALK}/fader`, 0, who)).ok);
    assert((await board(hub).set(MUSIC, -10, who)).ok);
    await rule(hub, "duck", {
      while: { key: METER, ">": -45 },
      // 100 of a rule's seconds: two real seconds here, which a busy machine cannot mistake for a gap.
      hold: 100,
      do: [{ save: [{ key: MUSIC }], as: "music-before" }, { key: MUSIC, value: -60, over: 5 }],
      otherwise: [{ restore: [{ key: MUSIC }], saved_as: "music-before", over: 40 }],
    });
    const view = hub.automations.views().find((v) => v.id === "duck")!;
    assertEquals(view.problems, []);
    assert(
      /Input meter \(input 1\)/.test(view.sentence) && view.sentence.includes("is above -45"),
      view.sentence,
    );
    assert(view.sentence.includes("When that has ended for 100 seconds"), view.sentence);

    // Quiet, and known to be: nothing happens, not when the rule is turned on and not once its hold is up.
    await sleep(2600);
    assertEquals([fired(hub, "duck").length, music(hub)], [0, -10]);

    await talking(hub, true);
    await until("the music is down", () => music(hub) === -60);
    assertEquals(fired(hub, "duck").length, 1);
    // What it read is in the line that says it fired, and nowhere else: a reading is never a value.
    const read = (fired(hub, "duck")[0].data as { read: Record<string, number> }).read;
    const level = read[`sim-console:${METER}`];
    assert(typeof level === "number" && level > -45 && level <= -14, JSON.stringify(read));
    assert(!board(hub).state.has(METER));
    const naming = hub.log.read({ limit: 1000 }).filter((e) => JSON.stringify(e).includes(METER));
    assert(
      naming.every((e) => !e.type.startsWith("skillfully.plugin.")),
      JSON.stringify(naming.map((e) => e.type)),
    );

    // A gap shorter than the hold is not the end of it.
    await talking(hub, false);
    await sleep(400);
    await talking(hub, true);
    await sleep(2600);
    assertEquals([fired(hub, "duck").length, music(hub)], [1, -60]);

    // Quiet for good. Half a second in, it still holds on. Then the music comes back to where it was.
    await talking(hub, false);
    await sleep(500);
    assertEquals([fired(hub, "duck").length, music(hub)], [1, -60]);
    await until("the music has started back", () => (music(hub) as number) > -60);
    assertEquals(fired(hub, "duck").length, 2);

    // Talking again before it is back: where it was going is what is saved, not where it had got to. And
    // the fade down is not ended by the last step of the fade up coming back from the board.
    assert((music(hub) as number) < -10, String(music(hub)));
    await talking(hub, true);
    await until("the music is down again", () => music(hub) === -60);
    await talking(hub, false);
    await until("the music is back where it began", () => music(hub) === -10, 8000);
    assertEquals(fired(hub, "duck").length, 4);
  } finally {
    await hub.stop();
  }
});

Deno.test("a meter can be compared and waited for, and cannot be set, saved, copied, followed or linked", async () => {
  const hub = await hubWith([{ dir: SIM, mode: "act" }], ":memory:", FAST);
  try {
    const check = (r: Omit<Rule, "kind" | "name">) =>
      hub.automations.check("x", { kind: "automation", name: "x", ...r });
    const set = [{ key: MUSIC, value: -20 }];
    // Compared: in a condition, against a number or another meter, timed or not, and passing a mark.
    for (
      const ok of [
        { when: [{ key: METER, rises_past: -30 }], do: set },
        { when: [{ key: METER, falls_past: -60 }], if: { key: METER, "<": -10 }, do: set },
        { when: [{ holds: { key: METER, between: [-40, -20] }, for: 5 }], do: set },
        { while: { key: METER, ">": { key: "console/bus/1/meter" }, for: 2 }, do: set },
        { when: [], do: [{ if: { key: METER, ">=": -30 }, then: set }] },
        { when: [], do: [{ wait_until: { key: METER, "<=": -80 }, timeout: 10 }, ...set] },
      ] as Omit<Rule, "kind" | "name">[]
    ) assertEquals(check(ok), [], JSON.stringify(ok));
    // Anything else is refused, and the reason says what a meter is for.
    for (
      const [bad, where] of [
        [{ when: [], do: [{ key: METER, value: -20 }] }, "do[0]"],
        [{ when: [], do: [{ save: [{ key: METER }], as: "loud" }] }, "do[0].save"],
        [{ when: [], do: [{ key: MUSIC, from: { key: METER } }] }, "do[0].from"],
        [{ follow: { key: METER }, set: { key: MUSIC } }, "follow"],
        [{ link: [{ key: METER }, { key: "console/input/2/meter" }] }, "link[0]"],
        [{ when: [{ key: METER, changes: true }], do: set }, "when[0]"],
        [{ when: [{ key: METER, becomes: -20 }], do: set }, "when[0]"],
      ] as [Omit<Rule, "kind" | "name">, string][]
    ) {
      const problems = check(bad);
      assert(
        problems.some((p) => p.startsWith(`${where}: Input meter (${METER}) is a meter. A rule can compare`)),
        `${JSON.stringify(bad)}: ${JSON.stringify(problems)}`,
      );
    }
    // A meter the board does not have is not a meter.
    assert(check({ when: [{ key: "console/input/999/meter", rises_past: 0 }], do: set })[0].includes("no "));

    // Holding on belongs to the while form, and is a number of seconds.
    const shaped = (more: Record<string, unknown>) =>
      checkRule({ kind: "automation", name: "x", do: set, ...more }).ok;
    assert(shaped({ while: { key: METER, ">": -45 }, hold: 3 }));
    assert(!shaped({ while: { key: METER, ">": -45 }, hold: 0 }));
    assert(!shaped({ while: { key: METER, ">": -45 }, hold: "3" }));
    assert(!shaped({ when: [{ key: METER, rises_past: -45 }], hold: 3 }));

    // Where someone chooses what a rule reads, the meters are offered, marked as what they are. Where they
    // choose what it sets, none is.
    const offered = hub.automations.values({ find: "input meter", use: "read", device: "sim-console" });
    assert(offered.total >= 8, String(offered.total));
    const one = offered.values.find((v) => v.key === METER)!;
    assertEquals(
      [one.label, one.kind, one.writable, one.meter, one.unit, one.pattern],
      ["Input meter (input 1)", "number", false, true, "dB", "console/input/{input}/meter"],
    );
    assertEquals(hub.automations.values({ find: "meter", use: "write" }).total, 0);
    // A meter under a name the board chose is offered too, once the board has sent it, and a rule may
    // compare it like any other.
    const MAIN = "console/section/main/1/meter";
    await until(
      "the board's meters have been heard",
      () => hub.hosts.get("sim-console")!.metersHeard().includes(MAIN),
    );
    const main = hub.automations.values({ find: "section meter", use: "read", device: "sim-console" })
      .values.find((v) => v.key === MAIN)!;
    assertEquals([main.label, main.meter, main.unit], ["Section meter (main 1)", true, "dB"]);
    assert(shaped({ while: { key: MAIN, ">": -6 }, hold: 3 }));
    const named = hub.automations.values({ refs: [{ key: METER }] }).values;
    assertEquals([named.length, named[0]?.meter, named[0]?.asked], [1, true, 0]);
  } finally {
    await hub.stop();
  }
});
