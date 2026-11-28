// The rule editor's rows (see rules.js): a condition, a trigger, a step, and the lists that hold them. Each
// is drawn from one piece of the rule document and writes back into it.
//
// Uses the parts in rules-pieces.js and the editor's state and word lists from rules.js.
// deno-lint-ignore-file no-unused-vars

// --- Conditions ---

const compareOf = (c) => COMPARE_WORDS.map(([k]) => k).find((k) => k in c) || "is";
/** The fields of one condition, inside a row. */
function conditionFields(c) {
  const out = [];
  if ("time" in c) {
    out.push(
      word("Time is from"),
      timeOf(c.time.from, (v) => ((c.time.from = v), ruleChanged()), "From"),
      word("to"),
      timeOf(c.time.to, (v) => ((c.time.to = v), ruleChanged()), "To"),
      daysOf(c.time.days, (v) => (setOrDrop(c.time, "days", v), ruleChanged())),
    );
    return out;
  }
  const v = aboutOf(c);
  const how = compareOf(c);
  const exactOnly = !!v && (v.kind !== "number" || !!v.options);
  out.push(
    valueButton(c, "read", (picked) => {
      const ref = refOf(picked);
      delete c.device;
      Object.assign(c, ref);
      // What it was compared with may not be something the new value can hold.
      let keep = compareOf(c);
      const plainOnly = picked.kind !== "number" || !!picked.options;
      if (plainOnly && keep !== "is" && keep !== "is_not") {
        delete c[keep];
        keep = "is";
      }
      if (keep === "between") {
        if (!Array.isArray(c.between)) c.between = [0, 0];
      } else if (!isRef(c[keep]) && !fitsKind(picked, c[keep])) c[keep] = startValue(picked);
      ruleChanged(true);
    }),
    selectOf(
      COMPARE_WORDS.filter(([k]) => !exactOnly || k === "is" || k === "is_not"),
      how,
      (next) => {
        const was = c[how];
        delete c[how];
        c[next] = next === "between"
          ? [typeof was === "number" ? was : 0, typeof was === "number" ? was : 0]
          : Array.isArray(was)
          ? was[0]
          : was;
        ruleChanged(true);
      },
      "Comparison",
    ),
  );
  if (how === "between") {
    out.push(
      numberOf(c.between[0], (n) => ((c.between[0] = n ?? 0), ruleChanged()), "Low"),
      word("and"),
      numberOf(c.between[1], (n) => ((c.between[1] = n ?? 0), ruleChanged()), "High"),
    );
  } else if (isRef(c[how])) {
    // Compared with another value, read at that moment.
    out.push(
      valueButton(c[how], "read", (picked) => ((c[how] = refOf(picked)), ruleChanged(true))),
      removeButton("the value it is compared with", () => ((c[how] = startValue(v)), ruleChanged(true))),
    );
  } else {
    out.push(valueInput(v, c[how], (x) => ((c[how] = x), ruleChanged()), "Value"));
    const other = el("button", {
      type: "button",
      className: "small quiet rule-range",
      textContent: "Use a value",
      title: "Compare with another value instead of a fixed one",
    });
    other.onclick = () => pickValue("read", (picked) => ((c[how] = refOf(picked)), ruleChanged(true)));
    out.push(other);
  }
  out.push(
    word("for"),
    numberOf(c.for, (n) => (setOrDrop(c, "for", n), ruleChanged()), "For seconds", {
      min: 0,
      max: 3600,
      placeholder: "0",
      className: "rule-short",
    }),
    word("s"),
  );
  return out;
}
const newCondition = (
  kind,
) => (kind === "time" ? { time: { from: "08:00", to: "12:00" } } : { key: "", is: true });
/** A list of conditions, joined by all or any, kept in rule[part]. */
function conditionList(rule, part, what) {
  const box = el("div", { className: "rule-list" });
  box.dataset.list = part;
  const shown = conditionRows(rule[part]) || { join: "all", rows: [] };
  const rows = [...shown.rows];
  const write = (redraw) => {
    setOrDrop(rule, part, conditionOf({ join: shown.join, rows }));
    ruleChanged(redraw);
  };
  if (rows.length > 1) {
    box.append(
      selectOf(
        [["all", "All of these are true"], ["any", "Any of these is true"]],
        shown.join,
        (j) => ((shown.join = j), write(false)),
        "How the conditions combine",
      ),
    );
  }
  rows.forEach((c, i) => {
    box.append(
      el(
        "div",
        { className: "rule-row" },
        ...conditionFields(c),
        removeButton("condition", () => (rows.splice(i, 1), write(true))),
      ),
    );
  });
  box.append(
    addMenu("Add " + what, [["value", "A value"], ["time", "Time of day"]], (kind) => {
      rows.push(newCondition(kind));
      write(true);
    }, part),
  );
  return box;
}

// --- Triggers ---

const triggerKind = (
  t,
) => ("at" in t
  ? "at"
  : "holds" in t
  ? "holds"
  : TRIGGER_WORDS.map(([k]) => k).find((k) => k in t) || "becomes");
function triggerRow(t, remove) {
  const row = el("div", { className: "rule-row" });
  const kind = triggerKind(t);
  if (kind === "at") {
    row.append(
      word("At"),
      timeOf(t.at, (v) => ((t.at = v), ruleChanged()), "Time"),
      daysOf(t.days, (v) => (setOrDrop(t, "days", v), ruleChanged())),
    );
  } else if (kind === "holds") {
    row.append(
      ...conditionFields(t.holds).slice(0, -3),
      word("stays so for"),
      numberOf(t.for, (n) => (setOrDrop(t, "for", n), ruleChanged()), "For seconds", {
        min: 0,
        max: 3600,
        placeholder: "0",
        className: "rule-short",
      }),
      word("s"),
    );
  } else {
    const v = aboutOf(t);
    const numeric = !v || (v.kind === "number" && !v.options);
    row.append(
      valuePair(t, "read", (picked) => {
        rename(t)(refOf(picked));
        const marks = picked.kind === "number" && !picked.options;
        if (!marks && (kind === "rises_past" || kind === "falls_past")) {
          delete t[kind];
          t.becomes = startValue(picked);
        } else if (kind === "becomes" && !fitsKind(picked, t.becomes)) t.becomes = startValue(picked);
        ruleChanged(true);
      }, rename(t)),
      selectOf(
        TRIGGER_WORDS.filter(([k]) => numeric || k === "becomes" || k === "changes"),
        kind,
        (next) => {
          const was = t[kind];
          delete t[kind];
          t[next] = next === "changes"
            ? true
            : next === "becomes"
            ? (fitsKind(v, was) && was !== true ? was : startValue(v))
            : typeof was === "number"
            ? was
            : 0;
          ruleChanged(true);
        },
        "What it does",
      ),
    );
    if (kind === "becomes") {
      row.append(valueInput(v, t.becomes, (x) => ((t.becomes = x), ruleChanged()), "Value"));
    } else if (kind !== "changes") {
      row.append(numberOf(t[kind], (n) => ((t[kind] = n ?? 0), ruleChanged()), "Value"));
    }
  }
  row.append(removeButton("trigger", remove));
  return row;
}
const newTrigger = (kind) =>
  kind === "at"
    ? { at: "09:00" }
    : kind === "holds"
    ? { holds: { key: "", is: true }, for: 5 }
    : { key: "", becomes: true };

// --- Steps ---

const stepKind = (s) =>
  "wait_until" in s
    ? "until"
    : "save" in s
    ? "save"
    : "restore" in s
    ? "restore"
    : "then" in s
    ? "if"
    : "together" in s
    ? "together"
    : "wait" in s
    ? "wait"
    : "toggle" in s
    ? "toggle"
    : "from" in s
    ? "copy"
    : "add" in s || "multiply" in s
    ? "change"
    : "value" in s
    ? "set"
    : "run";
/** The buttons at the end of a step: up, down, remove. */
function stepEnd(list, i, redraw) {
  const move = (by, text, label) => {
    const b = el("button", { type: "button", className: "small quiet rule-x", textContent: text });
    b.setAttribute("aria-label", label);
    b.disabled = i + by < 0 || i + by >= list.length;
    b.onclick = () => {
      [list[i], list[i + by]] = [list[i + by], list[i]];
      redraw();
    };
    return b;
  };
  return el(
    "span",
    { className: "rule-end" },
    move(-1, "↑", "Move step up"),
    move(1, "↓", "Move step down"),
    removeButton("step", () => (list.splice(i, 1), redraw())),
  );
}
/** A step that holds steps of its own: the two sides of an if, or steps done at the same time. */
function stepBlock(list, i, redraw, name) {
  const s = list[i];
  const box = el("div", { className: "rule-block" });
  const nest = (inner, as, within) => {
    const steps = stepsOf(inner, name + "." + i + "." + as, within);
    steps.classList.add("rule-nest");
    return steps;
  };
  if ("together" in s) {
    box.append(
      el("div", { className: "rule-row" }, word("At the same time"), stepEnd(list, i, redraw)),
      nest(s.together, "together", "together"),
    );
  } else {
    if (!Array.isArray(s.then)) s.then = [];
    if (!Array.isArray(s.else)) s.else = [];
    box.append(
      el(
        "div",
        { className: "rule-row" },
        word("If"),
        ...conditionFields(s.if).slice(0, -3),
        stepEnd(list, i, redraw),
      ),
      nest(s.then, "then", "if"),
      el("div", { className: "rule-word rule-else", textContent: "Otherwise" }),
      nest(s.else, "else", "if"),
    );
  }
  return box;
}
function stepRow(list, i, redraw, name) {
  const s = list[i];
  const row = el("div", { className: "rule-row" });
  const kind = stepKind(s);
  if (kind === "if" || kind === "together") return stepBlock(list, i, redraw, name);
  const v = aboutOf(s);
  // A copy keeps to one value: what it copies from would have to be a range to match.
  const target = (use, after) =>
    valuePair(s, use, (picked) => {
      rename(s)(refOf(picked));
      if (after) after(picked);
      ruleChanged(true);
    }, kind === "copy" ? undefined : rename(s));
  if (kind === "until") {
    row.append(
      word("Wait until"),
      ...conditionFields(s.wait_until).slice(0, -3),
      word("for up to"),
      numberOf(s.timeout, (n) => ((s.timeout = n ?? 0), ruleChanged()), "Timeout seconds", {
        min: 1,
        max: 600,
        className: "rule-short",
      }),
      word("s"),
    );
  } else if (kind === "save" || kind === "restore") {
    const saving = kind === "save";
    const refs = saving ? s.save : s.restore;
    row.append(word(saving ? "Save" : "Restore"));
    refs.forEach((r, j) => {
      row.append(
        valuePair(
          r,
          saving ? "read" : "write",
          (picked) => ((refs[j] = refOf(picked)), ruleChanged(true)),
          (next) => (refs[j] = next),
        ),
      );
      if (refs.length > 1) row.append(removeButton("value", () => (refs.splice(j, 1), ruleChanged(true))));
    });
    const more = el("button", {
      type: "button",
      className: "small quiet rule-add",
      textContent: "+ Add value",
    });
    more.onclick = () =>
      pickValue(saving ? "read" : "write", (picked) => (refs.push(refOf(picked)), ruleChanged(true)));
    const saved = el("input", {
      type: "text",
      className: "rule-name",
      value: (saving ? s.as : s.saved_as) || "",
      maxLength: 40,
      pattern: "[a-z0-9][a-z0-9-]*",
      placeholder: "name",
    });
    saved.setAttribute("aria-label", "Saved name");
    saved.oninput = () => ((s[saving ? "as" : "saved_as"] = saved.value.trim()), ruleChanged());
    row.append(more, word(saving ? "as" : "from"), saved);
    if (!saving) {
      row.append(
        word("over"),
        numberOf(s.over, (n) => (setOrDrop(s, "over", n || undefined), ruleChanged()), "Over seconds", {
          min: 0,
          max: 600,
          placeholder: "0",
          className: "rule-short",
        }),
        word("s"),
      );
    }
  } else if (kind === "wait") {
    row.append(
      word("Wait"),
      numberOf(s.wait, (n) => ((s.wait = n ?? 0), ruleChanged()), "Seconds", {
        min: 0,
        max: 600,
        className: "rule-short",
      }),
      word("seconds"),
    );
  } else if (kind === "run") {
    row.append(word("Run"), target("run"));
  } else if (kind === "toggle") {
    row.append(word("Toggle"), target("write"));
  } else if (kind === "copy") {
    row.append(
      word("Set"),
      target("write"),
      word("from"),
      valueButton(s.from, "read", (picked) => ((s.from = refOf(picked)), ruleChanged(true))),
    );
  } else if (kind === "change") {
    const op = "multiply" in s ? "multiply" : "add";
    row.append(
      word("Change"),
      target("write"),
      selectOf([["add", "by"], ["multiply", "times"]], op, (next) => {
        const n = s[op];
        delete s[op];
        s[next] = n;
        ruleChanged(true);
      }, "How it changes"),
      numberOf(s[op], (n) => ((s[op] = n ?? 0), ruleChanged()), "Amount", { className: "rule-short" }),
      numberOf(s.min, (n) => (setOrDrop(s, "min", n), ruleChanged()), "Min", {
        placeholder: "Min",
        className: "rule-short",
      }),
      numberOf(s.max, (n) => (setOrDrop(s, "max", n), ruleChanged()), "Max", {
        placeholder: "Max",
        className: "rule-short",
      }),
    );
  } else {
    row.append(
      word("Set"),
      target("write", (picked) => {
        if (!fitsKind(picked, s.value)) s.value = startValue(picked);
        if (picked.kind !== "number") delete s.over;
      }),
      word("to"),
      valueInput(v, s.value, (x) => ((s.value = x), ruleChanged()), "Value"),
    );
    if (v && v.kind === "number" && !v.options) {
      row.append(
        word("over"),
        numberOf(s.over, (n) => (setOrDrop(s, "over", n || undefined), ruleChanged()), "Over seconds", {
          min: 0,
          max: 600,
          placeholder: "0",
          className: "rule-short",
        }),
        word("s"),
      );
    }
  }
  row.append(stepEnd(list, i, redraw));
  return row;
}
const newStep = (kind) =>
  kind === "until"
    ? { wait_until: { key: "", is: true }, timeout: 30 }
    : kind === "save"
    ? { save: [{ key: "" }], as: "saved" }
    : kind === "restore"
    ? { restore: [{ key: "" }], saved_as: "saved" }
    : kind === "if"
    ? { if: { key: "", is: true }, then: [] }
    : kind === "together"
    ? { together: [] }
    : kind === "wait"
    ? { wait: 5 }
    : kind === "run"
    ? { key: "" }
    : kind === "toggle"
    ? { key: "", toggle: true }
    : kind === "copy"
    ? { key: "", from: { key: "" } }
    : kind === "change"
    ? { key: "", add: 1 }
    : { key: "", value: true };
/** What can be added to a list of steps, by where the list is. */
const STEP_KINDS = [
  ["set", "Set a value"],
  ["change", "Change a value by an amount"],
  ["copy", "Copy one value to another"],
  ["toggle", "Toggle a value on or off"],
  ["run", "Run an action"],
  ["wait", "Wait"],
  ["until", "Wait until a condition is true"],
  ["save", "Save values"],
  ["restore", "Restore saved values"],
  ["together", "Do several steps at the same time"],
  ["if", "If / otherwise"],
];
const ACT_KINDS = ["set", "change", "copy", "toggle", "run"];
/** A list of steps. `within` is what holds it: nothing, one side of an if, or steps done at the same time. */
function stepsOf(list, name, within) {
  const box = el("div", { className: "rule-list" });
  box.dataset.list = name;
  const redraw = () => ruleChanged(true);
  list.forEach((_, i) => box.append(stepRow(list, i, redraw, name)));
  const kinds = STEP_KINDS.filter(([k]) =>
    within === "together" ? ACT_KINDS.includes(k) : within === "if" ? k !== "if" : true
  );
  box.append(
    addMenu("Add step", kinds, (kind) => {
      list.push(newStep(kind));
      redraw();
    }, name),
  );
  return box;
}
function stepList(rule, part) {
  if (!Array.isArray(rule[part])) rule[part] = [];
  return stepsOf(rule[part], part, "");
}
