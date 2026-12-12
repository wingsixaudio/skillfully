// Rules that are right, one for each thing the format can say.
//
// These are the examples the agent is shown (agent_rules.ts) and the ones the tests hold the checker and the
// published schema to (tests/automation_schema_test.ts). Because all three read this one list, an example
// cannot be left behind when the format changes: it stops passing, and a test says so.
//
// The device names are made up. A rule names values a hub really has, which only that hub can say.

import type { Rule } from "./format.ts";

export const RULE_EXAMPLES: { about: string; rule: Rule }[] = [
  {
    about: "Steps when something happens: triggers, a condition, and steps in order",
    rule: {
      kind: "automation",
      name: "Go live",
      note: "Raises the lights and opens the mix when the service starts.",
      group: "service",
      when: [
        { key: "tag/choice/phase", becomes: "music" },
        { key: "desk/channel/1/send/1/level", rises_past: -20, within: 2 },
        { at: "08:45", days: ["sun"] },
        { holds: { key: "tag/flag/doors-open", is: true }, for: 30 },
      ],
      if: {
        all: [
          { key: "tag/flag/live", is: false },
          {
            any: [{ time: { from: "08:00", to: "12:30", days: ["sun"] } }, {
              key: "tag/flag/rehearsal",
              is: true,
            }],
          },
          { not: { key: "desk/channel/1/send/1/level", between: [-90, -60] } },
          { key: "desk/channel/2/send/1/level", "<=": { key: "desk/channel/1/send/1/level" }, for: 5 },
        ],
      },
      do: [
        { key: "tag/flag/live", value: true },
        { key: "desk/channel/1/send/1/level", value: -5, over: 3 },
        { wait: 2 },
        { key: "desk/channel/2/send/1/level", add: 3, min: -60, max: 0 },
        { key: "desk/channel/3/send/1/level", multiply: 0.5 },
        {
          key: "desk/channel/4/send/1/level",
          from: { key: "tag/number/target" },
          scale: { in: [0, 100], out: [-60, 0] },
        },
        { key: "tag/flag/house-lights", toggle: true },
        { key: "strip/scene/1/recall" },
      ],
      mode: "restart",
      cancel_when: { key: "tag/choice/phase", is: "closed" },
    },
  },
  {
    about: "Steps that shape a run: wait until, save and restore, if and else, several at once",
    rule: {
      kind: "automation",
      name: "Announcement",
      do: [
        {
          save: [{ key: "desk/channel/{channel}/send/1/level", range: { channel: { from: 1, to: 8 } } }],
          as: "before-talk",
        },
        {
          key: "desk/channel/{channel}/send/1/level",
          range: { channel: { from: 1, to: 8 } },
          value: -40,
          over: 1,
        },
        { wait_until: { key: "tag/flag/talking", is: false }, timeout: 300 },
        {
          if: { key: "tag/flag/live", is: true },
          then: [{
            restore: [{ key: "desk/channel/{channel}/send/1/level", range: { channel: { from: 1, to: 8 } } }],
            saved_as: "before-talk",
            over: 2,
          }],
          else: [{
            together: [{ key: "tag/flag/house-lights", value: true }, {
              key: "tag/choice/phase",
              value: "closed",
            }],
          }],
        },
      ],
    },
  },
  {
    about: "Steps while a condition is true, and others when it stops",
    rule: {
      kind: "automation",
      name: "On-air light",
      while: { key: "tag/flag/live", is: true },
      do: [{ key: "strip/outlet/3/on", value: true }],
      otherwise: [{ wait: 5 }, { key: "strip/outlet/3/on", value: false }],
    },
  },
  {
    about:
      "Turn one thing down while a meter shows another is loud, and bring it back once that has been quiet a while",
    rule: {
      kind: "automation",
      name: "Music under the announcer",
      while: { key: "desk/channel/4/meter", ">": -40 },
      hold: 3,
      do: [
        { save: [{ key: "desk/channel/9/fader" }], as: "music-before" },
        { key: "desk/channel/9/fader", value: -30, over: 2 },
      ],
      otherwise: [{ restore: [{ key: "desk/channel/9/fader" }], saved_as: "music-before", over: 3 }],
    },
  },
  {
    about: "One value follows another",
    rule: {
      kind: "automation",
      name: "Light follows level",
      follow: { key: "desk/channel/1/send/1/level" },
      set: { key: "strip/outlet/2/brightness" },
      scale: { in: [-60, 0], out: [0, 100] },
      min: 10,
      max: 90,
      if: { key: "tag/flag/live", is: true },
    },
  },
  {
    about: "Values linked: change any one and the rest match. One name with a range stands for all of them",
    rule: {
      kind: "automation",
      name: "Pans together",
      link: [{
        key: "desk/channel/{channel}/send/{send}/pan",
        range: { channel: { from: 1, to: 8 }, send: [1, 2] },
      }],
    },
  },
  {
    about: "A relative link keeps the distances between its numbers",
    rule: {
      kind: "automation",
      name: "Band levels",
      link: [{ key: "desk/channel/1/send/1/level" }, {
        key: "desk/channel/2/send/1/level",
        device: "main-desk",
      }],
      relative: true,
    },
  },
  {
    about: "So long before a time that a value holds. The condition says which kind of time it is for",
    rule: {
      kind: "automation",
      name: "Before rehearsal",
      when: [{ key: "plan/time/next/starts", before: 360 }],
      if: { key: "plan/time/next/kind", is: "rehearsal" },
      do: [{ key: "tag/flag/stage-ready", value: true }],
    },
  },
  {
    about: "One rule, a copy for each number, every copy on its own",
    rule: {
      kind: "automation",
      name: "Pans, send by send",
      for_each: { send: { from: 1, to: 16 } },
      link: [{ key: "desk/channel/{channel}/send/{send}/pan", range: { channel: { from: 1, to: 8 } } }],
    },
  },
];
