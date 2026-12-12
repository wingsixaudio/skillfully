// The page where a rule is written or changed: /admin/automations/new and /admin/automations/edit/<id>.
//
// A rule is one JSON document (core/automations/format.ts). This page edits that document through a form:
// triggers, conditions and steps are rows, and every blank in a row is filled from what the hub really
// has, so a rule made here names only values that exist and compares them only with what they can hold.
// The hub still checks everything when the rule is saved. Nothing here is trusted.
//
// The form covers the common shapes. A rule that uses more than the form can show (conditions inside
// conditions, a step that scales) opens as JSON instead, whole, so that editing never loses part of a rule.
//
// This file is the page: the editor's state, what the form can and cannot show, the form itself, and saving.
// Its parts are in rules-pieces.js (choosing a value, ranges, the blanks in a row) and rules-rows.js
// (conditions, triggers, steps). The three are loaded together and share one page.
//
// Uses $, el, call and say from hub.js, and ask, go and load from admin.js.
// deno-lint-ignore-file no-unused-vars

const ruleEd = {
  /** The address this was opened for, so that coming back to the same address keeps what was typed. */
  at: "",
  id: "",
  isNew: true,
  /** The rule being written: the document itself. The form is drawn from it and writes into it. */
  draft: null,
  json: false,
  /** What the hub said about each value the rule names, by device and name. */
  about: new Map(),
  idTyped: false,
  timer: 0,
  asked: 0,
};

const RULE_TYPES = [
  ["when", "When something happens"],
  ["while", "While a condition is true"],
  ["follow", "One value follows another"],
  ["link", "Link values together"],
];
const COMPARE_WORDS = [
  ["is", "is"],
  ["is_not", "is not"],
  [">", "is above"],
  [">=", "is at least"],
  ["<", "is below"],
  ["<=", "is at most"],
  ["between", "is between"],
];
const TRIGGER_WORDS = [
  ["becomes", "becomes"],
  ["changes", "changes"],
  ["rises_past", "rises above"],
  ["falls_past", "falls below"],
];
const DAY_WORDS = [
  ["sun", "Sun"],
  ["mon", "Mon"],
  ["tue", "Tue"],
  ["wed", "Wed"],
  ["thu", "Thu"],
  ["fri", "Fri"],
  ["sat", "Sat"],
];
const MODE_WORDS = [
  ["single", "Ignore the new trigger"],
  ["restart", "Restart from the first step"],
  ["queue", "Run again after this run"],
];

// --- What the form can show ---

const isRef = (v) => !!v && typeof v === "object" && !Array.isArray(v) && typeof v.key === "string";
/** One row: a time of day, or one value compared with something. */
const isPlain = (c) =>
  !!c && typeof c === "object" && (("time" in c) || (isRef(c) && !("all" in c || "any" in c || "not" in c)));
/** A condition as rows: none, one, or one list of them joined by all or any. Null when it is more than that. */
function conditionRows(c) {
  if (c === undefined) return { join: "all", rows: [] };
  if (isPlain(c)) return { join: "all", rows: [c] };
  for (const join of ["all", "any"]) {
    if (c && Array.isArray(c[join]) && !("for" in c) && c[join].every(isPlain)) {
      return { join, rows: c[join] };
    }
  }
  return null;
}
const conditionOf = ({ join, rows }) =>
  rows.length === 0 ? undefined : rows.length === 1 ? rows[0] : { [join]: rows };
/** Why this rule has to be edited as JSON, or nothing when the form shows all of it. */
function notInForm(rule) {
  for (const part of ["if", "while", "cancel_when"]) {
    if (part in rule && !conditionRows(rule[part])) return "conditions inside conditions";
  }
  for (const t of rule.when || []) {
    if (t && "holds" in t && !isPlain(t.holds)) return "a trigger with several conditions";
    if (t && "within" in t) return "a trigger with a time limit";
    if (t && ("before" in t || "after" in t)) return "a trigger before or after a time";
  }
  const inSteps = (list) => {
    for (const s of list || []) {
      if (!s) continue;
      if ("scale" in s) return "a step that scales";
      if ("range" in s && "from" in s) return "a copy over a range";
      if ("wait_until" in s && !isPlain(s.wait_until)) return "a wait for several conditions";
      if ("then" in s && !isPlain(s.if)) return "an if with several conditions";
      const inner = inSteps([...(s.then || []), ...(s.else || []), ...(s.together || [])]);
      if (inner) return inner;
    }
    return "";
  };
  if (rule.for_each) return "a copy for each of several numbers (for_each)";
  const why = inSteps([...(rule.do || []), ...(rule.otherwise || [])]);
  if (why) return why;
  return "";
}
const typeOf = (rule) =>
  "link" in rule ? "link" : "follow" in rule ? "follow" : "while" in rule ? "while" : "when";

// --- What the hub knows about the values a rule names ---

const refId = (r) => (r.device || "") + "\n" + r.key + (r.range ? "\n" + JSON.stringify(r.range) : "");
const aboutOf = (r) => (isRef(r) ? ruleEd.about.get(refId(r)) : undefined);
/** A value as a rule names it: with its device only where another device has one of the same name. */
const refOf = (v) => (v.only ? { key: v.key } : { key: v.key, device: v.device });
function refsIn(node, out = []) {
  if (Array.isArray(node)) { for (const x of node) refsIn(x, out); }
  else if (node && typeof node === "object") {
    if (typeof node.key === "string") {
      out.push({
        key: node.key,
        ...(node.device ? { device: node.device } : {}),
        ...(node.range ? { range: node.range } : {}),
      });
    }
    for (const v of Object.values(node)) refsIn(v, out);
  }
  return out;
}
async function learnValues(rule) {
  const refs = refsIn(rule).filter((r) => !ruleEd.about.has(refId(r)));
  if (!refs.length) return;
  const r = await call("/admin/api/automation/values", { refs });
  if (!r.ok) return;
  // Each answer says which of the names asked about it is for.
  for (const v of r.values) if (refs[v.asked]) ruleEd.about.set(refId(refs[v.asked]), v);
}
/** A rule as it is sent to the hub: with what the form leaves empty for convenience taken out. */
const tidy = (rule) =>
  JSON.parse(
    JSON.stringify(
      rule,
      (k, v) => ((k === "else" || k === "otherwise") && Array.isArray(v) && !v.length ? undefined : v),
    ),
  );

// --- The form ---

const section = (title, help, ...kids) =>
  el(
    "div",
    { className: "rule-part" },
    el("h3", {}, title, ...(help ? [el("span", { textContent: help })] : [])),
    ...kids,
  );
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
/** Change which of the three kinds of rule this is, keeping what the kinds share. */
function retype(rule, to) {
  const keep = { kind: "automation", name: rule.name };
  for (const k of ["note", "group"]) if (rule[k]) keep[k] = rule[k];
  const steps = Array.isArray(rule.do) ? rule.do : [];
  const cond = rule.if !== undefined ? rule.if : rule.while;
  if (to === "follow") {
    return { ...keep, follow: { key: "" }, set: { key: "" }, ...(cond !== undefined ? { if: cond } : {}) };
  }
  if (to === "link") {
    return { ...keep, link: [{ key: "" }, { key: "" }], ...(cond !== undefined ? { if: cond } : {}) };
  }
  // What stops a run in the middle goes with the steps, whichever way they are set off.
  const stop = rule.cancel_when !== undefined ? { cancel_when: rule.cancel_when } : {};
  if (to === "while") {
    return {
      ...keep,
      while: cond !== undefined ? cond : { key: "", is: true },
      do: steps,
      otherwise: [],
      ...stop,
    };
  }
  return { ...keep, when: [], ...(cond !== undefined ? { if: cond } : {}), do: steps, ...stop };
}
function drawRuleForm() {
  const box = $("ruleForm");
  if (!box) return;
  const rule = ruleEd.draft;
  // Where the keyboard was, so that drawing the form again does not take it away.
  const stops = () => [...box.querySelectorAll("input, select, textarea, summary, button")];
  const was = stops().indexOf(document.activeElement);
  box.innerHTML = "";
  const name = el("input", {
    id: "ruleName",
    type: "text",
    value: rule.name || "",
    maxLength: 60,
    required: true,
  });
  name.oninput = () => {
    rule.name = name.value;
    if (ruleEd.isNew && !ruleEd.idTyped) {
      ruleEd.id = slug(name.value);
      if ($("ruleId")) $("ruleId").value = ruleEd.id;
    }
    ruleChanged();
  };
  const top = el(
    "div",
    { className: "rule-top" },
    el("div", {}, el("label", { htmlFor: "ruleName", textContent: "Name" }), name),
  );
  box.append(top);
  if (ruleEd.isNew) {
    const id = el("input", {
      id: "ruleId",
      type: "text",
      value: ruleEd.id,
      maxLength: 64,
      required: true,
      pattern: "[a-z0-9][a-z0-9-]*",
    });
    id.oninput = () => {
      ruleEd.id = id.value.trim();
      ruleEd.idTyped = true;
    };
    top.append(
      el("div", {}, el("label", { htmlFor: "ruleId", textContent: "ID (cannot be changed later)" }), id),
    );
  }

  if (ruleEd.json) {
    const text = el("textarea", { id: "ruleText", rows: 18, spellcheck: false });
    text.value = JSON.stringify(tidy(rule), null, 2);
    text.oninput = () => {
      try {
        const parsed = JSON.parse(text.value);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
        ruleEd.draft = parsed;
        ruleEd.badJson = false;
        name.value = typeof parsed.name === "string" ? parsed.name : "";
      } catch {
        ruleEd.badJson = true;
      }
      ruleChanged();
    };
    box.append(el("label", { htmlFor: "ruleText", textContent: "Rule (JSON)" }), text);
  } else {
    const type = typeOf(rule);
    const kind = el("div", { className: "rule-types", id: "ruleType" });
    kind.setAttribute("role", "radiogroup");
    kind.setAttribute("aria-label", "Type");
    for (const [to, words] of RULE_TYPES) {
      const b = el("button", { type: "button", className: "quiet", textContent: words });
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(to === type));
      b.dataset.type = to;
      b.onclick = () => {
        if (to === type) return;
        ruleEd.draft = retype(rule, to);
        ruleChanged(true);
      };
      kind.append(b);
    }
    box.append(el("label", { textContent: "Type" }), kind);

    if (type === "when") {
      if (!Array.isArray(rule.when)) rule.when = [];
      const triggers = el("div", { className: "rule-list" });
      triggers.dataset.list = "when";
      rule.when.forEach((t, i) =>
        triggers.append(triggerRow(t, () => (rule.when.splice(i, 1), ruleChanged(true))))
      );
      triggers.append(
        addMenu("Add trigger", [
          ["value", "A value changes"],
          ["at", "A time of day"],
          ["holds", "A condition stays true for a time"],
        ], (k) => {
          rule.when.push(newTrigger(k));
          ruleChanged(true);
        }, "when"),
      );
      box.append(
        section(
          "When",
          rule.when.length > 1
            ? "Runs when any one of these happens."
            : rule.when.length
            ? ""
            : "With no trigger, it runs only from Run now, a button, or another automation.",
          triggers,
        ),
        section(
          "Only if",
          "Optional. Checked each time a trigger fires.",
          conditionList(rule, "if", "condition"),
        ),
        section("Do", "", stepList(rule, "do")),
      );
    } else if (type === "while") {
      box.append(
        section("While", "", conditionList(rule, "while", "condition")),
        section("When it becomes true", "", stepList(rule, "do")),
        section(
          "When it stops being true",
          "Optional.",
          // What is read from a meter comes and goes many times a second. Held, it has to stay gone this long.
          el(
            "div",
            { className: "rule-row rule-hold" },
            word("Hold for"),
            numberOf(
              rule.hold,
              (n) => (setOrDrop(rule, "hold", n || undefined), ruleChanged()),
              "Hold seconds",
              {
                min: 0,
                max: 3600,
                placeholder: "0",
                className: "rule-short",
              },
            ),
            word("s after it stops"),
          ),
          stepList(rule, "otherwise"),
        ),
      );
    } else if (type === "link") {
      if (!Array.isArray(rule.link)) rule.link = [{ key: "" }, { key: "" }];
      const linked = el("div", { className: "rule-list" });
      linked.dataset.list = "link";
      rule.link.forEach((m, i) => {
        const row = el(
          "div",
          { className: "rule-row" },
          valuePair(
            m,
            "write",
            (picked) => ((rule.link[i] = refOf(picked)), ruleChanged(true)),
            (next) => (rule.link[i] = next),
          ),
        );
        // A link is two values or more, and one name with a range may be all of them.
        if (rule.link.length > 1) {
          row.append(removeButton("value", () => (rule.link.splice(i, 1), ruleChanged(true))));
        }
        linked.append(row);
      });
      const add = el("button", {
        type: "button",
        className: "small quiet rule-add",
        textContent: "+ Add value",
      });
      add.onclick = () =>
        pickValue("write", (picked) => {
          ruleEd.focusList = "link";
          rule.link.push(refOf(picked));
          ruleChanged(true);
        });
      linked.append(add);
      const keep = el("input", { type: "checkbox", id: "ruleRelative", checked: !!rule.relative });
      keep.onchange = () => {
        if (keep.checked) rule.relative = true;
        else delete rule.relative;
        ruleChanged(true);
      };
      const relative = el(
        "label",
        { className: "rule-check rule-option", htmlFor: "ruleRelative" },
        keep,
        " Keep the distances between them (numbers only)",
      );
      box.append(
        section(
          "Linked values",
          rule.relative
            ? "Change any one and the others move by the same amount."
            : "Change any one and the others are set to match.",
          linked,
          relative,
        ),
        section("Only while", "Optional.", conditionList(rule, "if", "condition")),
      );
    } else {
      const scaled = !!rule.scale;
      const scale = el("div", { className: "rule-row" });
      const toggle = el("input", { type: "checkbox", id: "ruleScale", checked: scaled });
      toggle.onchange = () => {
        if (toggle.checked) rule.scale = { in: [0, 100], out: [0, 100] };
        else delete rule.scale;
        ruleChanged(true);
      };
      scale.append(el("label", { className: "rule-check", htmlFor: "ruleScale" }, toggle, " Scale"));
      if (scaled) {
        const end = (side, i, label) =>
          numberOf(rule.scale[side][i], (n) => ((rule.scale[side][i] = n ?? 0), ruleChanged()), label, {
            className: "rule-short",
          });
        scale.append(
          word("from"),
          end("in", 0, "Source low"),
          word("to"),
          end("in", 1, "Source high"),
          word("onto"),
          end("out", 0, "Target low"),
          word("to"),
          end("out", 1, "Target high"),
        );
      }
      box.append(
        section(
          "Keep in sync",
          "",
          el(
            "div",
            { className: "rule-row" },
            valueButton(rule.set, "write", (picked) => ((rule.set = refOf(picked)), ruleChanged(true))),
            word("follows"),
            valueButton(rule.follow, "read", (picked) => ((rule.follow = refOf(picked)), ruleChanged(true))),
          ),
          scale,
          el(
            "div",
            { className: "rule-row" },
            word("Min"),
            numberOf(rule.min, (n) => (setOrDrop(rule, "min", n), ruleChanged()), "Min", {
              placeholder: "None",
              className: "rule-short",
            }),
            word("Max"),
            numberOf(rule.max, (n) => (setOrDrop(rule, "max", n), ruleChanged()), "Max", {
              placeholder: "None",
              className: "rule-short",
            }),
          ),
        ),
        section("Only while", "Optional.", conditionList(rule, "if", "condition")),
      );
    }

    // What most rules leave as it is.
    const more = el("details", { className: "rule-more", open: !!ruleEd.moreOpen });
    more.ontoggle = () => (ruleEd.moreOpen = more.open);
    more.append(el("summary", { textContent: "Options" }));
    const field = (id, label, input) =>
      more.append(el("label", { htmlFor: id, textContent: label }), Object.assign(input, { id }));
    const group = el("input", {
      type: "text",
      value: rule.group || "",
      maxLength: 40,
      pattern: "[a-z0-9][a-z0-9-]*",
      placeholder: "None",
    });
    group.oninput = () => (setOrDrop(rule, "group", group.value.trim()), ruleChanged());
    field("ruleGroup", "Group (automations in a group can be paused together)", group);
    const note = el("input", { type: "text", value: rule.note || "", maxLength: 300 });
    note.oninput = () => (setOrDrop(rule, "note", note.value), ruleChanged());
    field("ruleNote", "Note", note);
    if (type !== "follow" && type !== "link") {
      field(
        "ruleMode",
        "If triggered again while running",
        selectOf(
          MODE_WORDS,
          rule.mode || (type === "while" ? "restart" : "single"),
          (m) => ((rule.mode = m), ruleChanged()),
          "If triggered again while running",
        ),
      );
      more.append(
        el("label", { textContent: "Stop a run in progress when" }),
        conditionList(rule, "cancel_when", "stop condition"),
      );
    }
    box.append(more);
  }

  const save = el("button", { type: "button", id: "ruleSave", textContent: "Save" });
  save.onclick = () => busy(save, saveRule);
  const cancel = el("button", {
    type: "button",
    className: "quiet",
    id: "ruleCancel",
    textContent: "Cancel",
  });
  cancel.onclick = () => closeRuleEditor();
  const flip = el("button", {
    type: "button",
    className: "quiet",
    id: "ruleFlip",
    textContent: ruleEd.json ? "Edit as form" : "Edit as JSON",
  });
  flip.onclick = () => {
    if (ruleEd.json) {
      if (ruleEd.badJson) return say("ruleMsg", "Invalid JSON.", "bad");
      const why = notInForm(ruleEd.draft);
      if (why) {
        return say(
          "ruleMsg",
          "The form cannot show this rule: it has " + why + ". Keep editing it as JSON.",
          "bad",
        );
      }
    }
    ruleEd.json = !ruleEd.json;
    say("ruleMsg", "");
    learnValues(ruleEd.draft).then(drawRuleForm);
  };
  box.append(
    el(
      "div",
      { className: "rule-summary" },
      el("h3", { textContent: "Summary" }),
      el("p", { id: "ruleSentence" }),
      el("div", { id: "ruleProblems" }),
    ),
    el("div", { className: "row" }, save, cancel, el("span", { style: "flex:1" }), flip),
    el("p", { className: "msg", id: "ruleMsg", role: "status" }),
    el("p", {
      className: "help",
      textContent:
        "Saved rules are not enabled. Each is listed for approval with a description of what it does.",
    }),
  );
  drawPreview(ruleEd.preview);
  const rows = ruleEd.focusList
    ? box.querySelectorAll('[data-list="' + ruleEd.focusList + '"] > .rule-row')
    : [];
  ruleEd.focusList = "";
  const next = rows.length
    ? rows[rows.length - 1].querySelector("input, select, button")
    : was >= 0
    ? stops()[Math.min(was, stops().length - 1)]
    : null;
  if (next) next.focus();
}

// --- What it would do, in words, as it is written ---

function drawPreview(r) {
  if (!$("ruleSentence")) return;
  const said = r && r.sentence ? r.sentence : "";
  $("ruleSentence").textContent = said ||
    (r && r.problems && r.problems.length ? "" : "A description appears here once every row has a value.");
  $("ruleSentence").className = said ? "" : "dim";
  const box = $("ruleProblems");
  box.innerHTML = "";
  for (const p of (r && r.problems) || []) box.append(el("p", { className: "msg bad", textContent: p }));
}
/** A rule with nothing chosen for one of its values is not ready to be described. */
const unfinished = (rule) => refsIn(rule).some((r) => !r.key);
async function previewRule() {
  if (!ruleEd.draft) return;
  // What was said about an earlier state of the rule is not left standing beside this one.
  const none = (r) => {
    ruleEd.asked++;
    ruleEd.preview = r;
    drawPreview(r);
  };
  if (ruleEd.json && ruleEd.badJson) return none({ problems: ["Invalid JSON."] });
  if (unfinished(ruleEd.draft)) return none(null);
  const mine = ++ruleEd.asked;
  const r = await call("/admin/api/automation/preview", { id: ruleEd.id, rule: tidy(ruleEd.draft) });
  if (mine !== ruleEd.asked || !r.ok) return;
  ruleEd.preview = r;
  drawPreview(r);
}
async function saveRule() {
  say("ruleMsg", "");
  if (ruleEd.json && ruleEd.badJson) return say("ruleMsg", "Invalid JSON.", "bad");
  const rule = ruleEd.draft;
  if (!rule.name || !rule.name.trim()) return say("ruleMsg", "Enter a name.", "bad");
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(ruleEd.id)) {
    return say("ruleMsg", "Invalid ID: use lowercase letters, numbers and dashes.", "bad");
  }
  if (unfinished(rule)) return say("ruleMsg", "Choose a value for every row, or remove the row.", "bad");
  const r = await call("/admin/api/automation/save", { id: ruleEd.id, rule: tidy(rule) });
  if (!r.ok) return say("ruleMsg", r.message, "bad");
  closeRuleEditor();
}
function closeRuleEditor() {
  ruleEd.at = "";
  ruleEd.draft = null;
  go("/admin/automations");
  load();
}

/**
 * Open the page for the address it is at. `known` is what the hub last said about its rules: one being
 * edited is found there, the newer text first when a change to it is waiting for approval.
 */
async function openRuleEditor(id, known) {
  const at = location.pathname;
  if (ruleEd.at === at && ruleEd.draft) return;
  const isNew = !id;
  let rule = null;
  if (!isNew) {
    if (!known) return; // not heard from the hub yet: drawn when it has answered
    const found = known.proposed.find((p) => p.id === id && p.rule) || known.rules.find((v) => v.id === id);
    $("ruleGone").hidden = !!found;
    $("ruleForm").hidden = !found;
    if (!found) return;
    rule = JSON.parse(JSON.stringify(found.rule));
  } else {
    $("ruleGone").hidden = true;
    $("ruleForm").hidden = false;
  }
  Object.assign(ruleEd, {
    at,
    id: id || "",
    isNew,
    draft: rule || { kind: "automation", name: "", when: [], do: [] },
    json: false,
    idTyped: false,
    badJson: false,
    preview: null,
    moreOpen: false,
  });
  ruleEd.json = !!notInForm(ruleEd.draft);
  $("ruleTitle").textContent = isNew ? "New automation" : "Edit automation";
  await learnValues(ruleEd.draft);
  if (ruleEd.at !== at) return;
  drawRuleForm();
  if (ruleEd.json && !isNew) {
    say(
      "ruleMsg",
      "This rule has " + notInForm(ruleEd.draft) + ", which the form cannot show. It is open as JSON.",
    );
  }
  previewRule();
  if (isNew) $("ruleName").focus();
}
