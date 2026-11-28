// The rule format is said in three places: the checker that is the authority (core/automations/format.ts),
// the schema that is published (contract/v1/automation.schema.json), and what the agent is told
// (core/agent_rules.ts). These tests are what keeps the three from drifting apart.

import { assert, assertEquals } from "./assert.ts";
import { ajv } from "../contract/mod.ts";
import schema from "../contract/v1/automation.schema.json" with { type: "json" };
import { RULE_FORMAT } from "../core/agent_rules.ts";
import { RULE_EXAMPLES } from "../core/automations/examples.ts";
import { checkRule } from "../core/automations/format.ts";

const valid = ajv.compile(schema);
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Every object inside a document, each with a way to get at it in a copy. */
function objects(doc: Json, path: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(doc)) return doc.flatMap((x, i) => objects(x, [...path, i]));
  if (!doc || typeof doc !== "object") return [];
  return [path, ...Object.entries(doc).flatMap(([k, v]) => objects(v, [...path, k]))];
}
// deno-lint-ignore no-explicit-any
const at = (doc: any, path: (string | number)[]) => path.reduce((o, k) => o[k], doc);

Deno.test("every example rule is right, by the checker and by the published schema", () => {
  for (const { about, rule } of RULE_EXAMPLES) {
    const checked = checkRule(clone(rule));
    assert(checked.ok, `${about}: ${JSON.stringify(checked)}`);
    assert(valid(clone(rule)), `${about}: ${JSON.stringify(valid.errors?.slice(0, 3))}`);
  }
});

Deno.test("a field neither knows is refused by both, wherever in a rule it is put", () => {
  // Where a rule's own author chooses the names, any name is a known one: what a range or for_each fills in.
  const free = (path: (string | number)[]) => path.at(-1) === "range" || path.at(-1) === "for_each";
  let tried = 0;
  for (const { about, rule } of RULE_EXAMPLES) {
    for (const path of objects(rule as unknown as Json)) {
      if (free(path)) continue;
      const doc = clone(rule);
      at(doc, path).surprise = 1;
      const where = `${about} at ${path.join(".") || "(root)"}`;
      assert(!checkRule(doc).ok, `the checker took an unknown field: ${where}`);
      assert(!valid(doc), `the schema took an unknown field: ${where}`);
      tried++;
    }
  }
  assert(tried > 50, String(tried));
});

Deno.test("a field that is taken away or made the wrong kind of thing is judged the same by both", () => {
  let tried = 0, refused = 0;
  for (const { about, rule } of RULE_EXAMPLES) {
    for (const path of objects(rule as unknown as Json)) {
      for (const key of Object.keys(at(rule, path))) {
        for (const change of ["gone", "wrong"]) {
          const doc = clone(rule);
          if (change === "gone") delete at(doc, path)[key];
          else at(doc, path)[key] = { not: "what belongs here" };
          const by = { checker: checkRule(clone(doc)).ok, schema: valid(doc) as boolean };
          tried++;
          // The checker is the authority. What it takes, the schema has to take.
          if (by.checker) {
            assert(
              by.schema,
              `the schema refuses what the checker takes: ${about}, ${path.join(".")}.${key} ${change}: ${
                JSON.stringify(valid.errors?.slice(0, 2))
              }`,
            );
          } else refused++;
          // And where only the shape is wrong, both refuse. The checker alone refuses for what depends on
          // another field, which the schema does not try to say.
          if (!by.checker && by.schema) {
            const why = (checkRule(clone(doc)) as { problems: string[] }).problems.join(" | ");
            assert(
              /needs a range|range is not allowed|cannot be used|no key uses|the key has no|go(es)? with|already filled in|must differ|listed more than once|compares numbers|must be a list of 2 to/
                .test(why),
              `the schema takes what the checker refuses for its shape: ${about}, ${
                path.join(".")
              }.${key} ${change}: ${why}`,
            );
          }
        }
      }
    }
  }
  assert(tried > 250 && refused > 200, `${tried} ${refused}`);
});

Deno.test("what the agent is told names every field there is, and no field there is not", () => {
  // Every field the schema knows, wherever it is.
  const known = new Set<string>();
  const walk = (node: Json) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    if (node.properties && typeof node.properties === "object") {
      for (const k of Object.keys(node.properties)) known.add(k);
    }
    for (const req of Array.isArray(node.required) ? node.required : []) known.add(String(req));
    Object.values(node).forEach(walk);
  };
  walk(schema as unknown as Json);
  // A field as JSON has it: a quoted name and a colon, first in an object or after a comma.
  const told = new Set([...RULE_FORMAT.matchAll(/[{,]\s*"([a-z_<>=]+)":/g)].map((m) => m[1]));
  // Names a rule's author chooses, used in the examples: the parts a range or for_each fills in.
  const chosen = new Set(
    RULE_EXAMPLES.flatMap(({ rule }) =>
      [...JSON.stringify(rule).matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1])
    ),
  );
  for (const name of ["bus", "input", "channel", "send"]) chosen.add(name);
  assertEquals(
    [...known].filter((k) => !RULE_FORMAT.includes(`"${k}"`)),
    [],
    "fields the agent is not told about",
  );
  assertEquals(
    [...told].filter((k) => !known.has(k) && !chosen.has(k)),
    [],
    "fields the agent is told about that are not there",
  );
  // The complete examples it is shown are the ones held to the checker above, word for word.
  for (const { rule } of RULE_EXAMPLES) assert(RULE_FORMAT.includes(JSON.stringify(rule)), rule.name);
});
