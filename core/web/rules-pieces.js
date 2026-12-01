// The rule editor's small parts (see rules.js): the list a value is chosen from, the dialog that makes one
// name stand for a range, and the blanks a row is made of. Nothing here knows what a trigger or a step is.
//
// Uses $, el, call and say from hub.js, ask and input from admin.js, and the editor's state from rules.js.
// deno-lint-ignore-file no-unused-vars

// --- Choosing a value ---

const shownNow = (v) =>
  v.now === undefined
    ? ""
    : v.now === true
    ? "On"
    : v.now === false
    ? "Off"
    : String(v.now) + (v.unit ? " " + v.unit : "");
/** A list of what the hub has, searched as it is typed in. `use` is read, write or run. */
function pickValue(use, picked) {
  let asked = 0, timer = 0;
  ask(use === "run" ? "Choose action" : "Choose value", (b) => {
    $("dlgOk").hidden = true;
    $("dlg").addEventListener("close", () => ($("dlgOk").hidden = false), { once: true });
    const find = el("input", {
      id: "pickFind",
      type: "search",
      placeholder: "Search by name or device",
      autocomplete: "off",
    });
    find.setAttribute("aria-label", "Search values");
    const device = el("select", { id: "pickDevice", hidden: true });
    device.setAttribute("aria-label", "Device");
    const list = el("div", { id: "pickList" });
    const note = el("p", { className: "help", id: "pickNote" });
    b.append(find, device, list, note);
    const draw = async () => {
      const mine = ++asked, sought = find.value;
      const r = await call("/admin/api/automation/values", { find: sought, device: device.value, use });
      if (mine !== asked || !list.isConnected || !r.ok) return;
      // What the list is showing the answer to, so that anything driving the page can tell when it has
      // caught up with what was typed.
      list.dataset.for = sought;
      if (!device.options.length) {
        device.append(el("option", { value: "", textContent: "All devices" }));
        for (const d of r.devices) device.append(el("option", { value: d.id, textContent: d.name }));
        device.hidden = r.devices.length < 2;
      }
      list.innerHTML = "";
      for (const v of r.values) {
        const row = el(
          "button",
          { type: "button", className: "line pick-row" },
          el(
            "span",
            {},
            el("b", { textContent: v.label }),
            el("small", { textContent: v.deviceName + " · " + v.key }),
          ),
          el("span", { className: "dim", textContent: shownNow(v) }),
        );
        row.onclick = () => {
          ruleEd.about.set(refId(refOf(v)), v);
          $("dlg").close();
          picked(v);
        };
        list.append(row);
      }
      note.textContent = !r.total
        ? use === "write"
          ? "No values that can be set match."
          : use === "run"
          ? "No actions match."
          : "No values match."
        : r.total > r.values.length
        ? "Showing " + r.values.length + " of " + r.total.toLocaleString("en-US") + ". Search to narrow."
        : "";
    };
    find.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(draw, 150);
    };
    device.onchange = draw;
    draw();
    setTimeout(() => find.focus(), 0);
  }, () => Promise.resolve({ ok: false, message: "Choose from the list." }));
}

// --- The pieces a row is made of ---

function ruleChanged(redraw) {
  if (redraw) drawRuleForm();
  clearTimeout(ruleEd.timer);
  ruleEd.timer = setTimeout(previewRule, 300);
}
const word = (text) => el("span", { className: "rule-word", textContent: text });
function selectOf(options, value, onChange, label) {
  const s = el("select", {}, ...options.map(([v, text]) => el("option", { value: v, textContent: text })));
  s.value = value;
  s.setAttribute("aria-label", label);
  s.onchange = () => onChange(s.value);
  return s;
}
function numberOf(value, onChange, label, props = {}) {
  const i = el("input", { type: "number", step: "any", value: value ?? "", ...props });
  i.setAttribute("aria-label", label);
  i.oninput = () => onChange(i.value === "" ? undefined : Number(i.value));
  return i;
}
/** The button that names a value. Pressing it opens the list to choose from. */
function valueButton(ref, use, onPick) {
  const v = aboutOf(ref);
  const has = isRef(ref) && ref.key;
  const b = el(
    "button",
    { type: "button", className: "quiet rule-value" + (has ? "" : " empty") },
    el("span", {
      textContent: !has ? (use === "run" ? "Choose action" : "Choose value") : v ? v.label : ref.key,
    }),
  );
  if (has) b.title = (v ? v.deviceName + " · " : "") + ref.key;
  b.onclick = () => pickValue(use, onPick);
  return b;
}
/** One number, a span such as 1-8, or a list such as 1, 2, 5, as a range holds it. Nothing when it is none. */
function spanOf(text) {
  const t = text.trim();
  const m = /^(\d+)\s*(?:-|to)\s*(\d+)$/.exec(t);
  if (/^\d+$/.test(t)) return Number(t);
  if (m) return { from: Number(m[1]), to: Number(m[2]) };
  if (/^\d+(\s*,\s*\d+)+$/.test(t)) return t.split(",").map((x) => Number(x.trim()));
  return undefined;
}
/** Make one name stand for several values: each numbered part of it one number, a span or a list. */
function rangeDialog(ref, v, setRef) {
  const title = (name) => name.charAt(0).toUpperCase() + name.slice(1);
  ask("Range", (b) => {
    b.append(
      el("p", {
        className: "help",
        textContent:
          "Apply this to several at once. For each part, enter one number, a span such as 1-8, or a list such as 1, 2, 5.",
      }),
    );
    for (const p of v.parts) {
      const now = ref.range && ref.range[p.name];
      input(b, "range-" + p.name, title(p.name), {
        type: "text",
        required: true,
        autocomplete: "off",
        value: !now ? String(p.at) : Array.isArray(now) ? now.join(", ") : now.from + "-" + now.to,
      });
    }
  }, async () => {
    const range = {};
    let key = v.pattern;
    for (const p of v.parts) {
      const span = spanOf($("range-" + p.name).value);
      if (span === undefined) {
        return {
          ok: false,
          message: title(p.name) + ": enter a number, a span such as 1-8, or a list such as 1, 2, 5.",
        };
      }
      if (typeof span === "number") key = key.replace("{" + p.name + "}", String(span));
      else range[p.name] = span;
    }
    setRef({
      key,
      ...(ref.device ? { device: ref.device } : {}),
      ...(Object.keys(range).length ? { range } : {}),
    });
    await learnValues(ruleEd.draft);
    ruleChanged(true);
    return { ok: true };
  }, "Apply");
}
/**
 * The button that names a value and, where one name may stand for several, a way to say which: `setRef` puts
 * a new name in its place.
 */
function valuePair(ref, use, onPick, setRef) {
  const v = aboutOf(ref);
  const pair = el("span", { className: "rule-pair" }, valueButton(ref, use, onPick));
  if (setRef && v && v.parts && v.parts.length) {
    const b = el("button", {
      type: "button",
      className: "small quiet rule-range",
      textContent: v.ranged ? v.ranged + " values" : "Range",
    });
    b.setAttribute("aria-label", "Range");
    b.onclick = () => rangeDialog(ref, v, setRef);
    pair.append(b);
  }
  return pair;
}
/** Put a new name where a step, a trigger or a linked value has its own. */
const rename = (o) => (next) => {
  delete o.key;
  delete o.device;
  delete o.range;
  Object.assign(o, next);
};
/** What a value of this kind starts as when nothing has been typed for it yet. */
const startValue = (v) =>
  !v
    ? ""
    : v.options
    ? v.options[0]
    : v.kind === "boolean"
    ? true
    : v.kind === "number"
    ? (typeof v.now === "number" ? v.now : 0)
    : "";
const fitsKind = (v, value) =>
  !v ||
  (v.options
    ? v.options.includes(value)
    : v.kind === "boolean"
    ? typeof value === "boolean"
    : v.kind === "number"
    ? typeof value === "number"
    : typeof value === "string");
/** A blank for a plain value, shaped by the value it is compared with or put into. */
function valueInput(v, value, onChange, label) {
  if (v && v.options) {
    return selectOf(v.options.map((o) => [o, o]), String(value), onChange, label);
  }
  if (v && v.kind === "boolean") {
    return selectOf(
      [["true", "On"], ["false", "Off"]],
      String(value === true),
      (x) => onChange(x === "true"),
      label,
    );
  }
  if ((v && v.kind === "number") || (!v && typeof value === "number")) {
    return numberOf(value, (n) => onChange(n ?? 0), label, {
      ...(v && v.min !== undefined ? { min: v.min } : {}),
      ...(v && v.max !== undefined ? { max: v.max } : {}),
    });
  }
  const i = el("input", { type: "text", value: value === undefined ? "" : String(value), maxLength: 200 });
  i.setAttribute("aria-label", label);
  i.oninput = () => onChange(i.value);
  return i;
}
function removeButton(what, fn) {
  const b = el("button", { type: "button", className: "small quiet rule-x", textContent: "×" });
  b.setAttribute("aria-label", "Remove " + what);
  b.onclick = fn;
  return b;
}
/** An "Add…" control: choosing one of its kinds adds a row of that kind. */
function addMenu(text, kinds, add, list) {
  const wrap = el("div", { className: "rule-adder" });
  const b = el("button", { type: "button", className: "small quiet rule-add", textContent: "+ " + text });
  b.setAttribute("aria-haspopup", "menu");
  b.setAttribute("aria-expanded", "false");
  const menu = el("div", { className: "rule-menu", hidden: true });
  menu.setAttribute("role", "menu");
  const away = (e) => {
    if (!wrap.contains(e.target)) close();
  };
  const close = () => {
    menu.hidden = true;
    b.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", away, true);
  };
  for (const [kind, words] of kinds) {
    const item = el("button", { type: "button", textContent: words });
    item.setAttribute("role", "menuitem");
    item.dataset.kind = kind;
    item.onclick = () => {
      close();
      // The row that is about to be made is where the person goes on from.
      ruleEd.focusList = list;
      add(kind);
    };
    menu.append(item);
  }
  b.onclick = () => {
    if (!menu.hidden) return close();
    menu.hidden = false;
    b.setAttribute("aria-expanded", "true");
    document.addEventListener("click", away, true);
    menu.firstChild.focus();
  };
  wrap.onkeydown = (e) => {
    if (menu.hidden) return;
    const items = [...menu.children], at = items.indexOf(document.activeElement);
    if (e.key === "Escape") {
      close();
      b.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
    }
  };
  wrap.append(b, menu);
  return wrap;
}
function daysOf(days, onChange) {
  const box = el("span", { className: "rule-days" });
  const on = new Set(days || []);
  for (const [d, text] of DAY_WORDS) {
    const b = el("button", {
      type: "button",
      className: "chip" + (on.has(d) ? " on" : ""),
      textContent: text,
    });
    b.setAttribute("aria-pressed", String(on.has(d)));
    b.onclick = () => {
      on.has(d) ? on.delete(d) : on.add(d);
      b.classList.toggle("on", on.has(d));
      b.setAttribute("aria-pressed", String(on.has(d)));
      const list = DAY_WORDS.map(([x]) => x).filter((x) => on.has(x));
      onChange(list.length ? list : undefined);
    };
    box.append(b);
  }
  return box;
}
const timeOf = (value, onChange, label) => {
  const i = el("input", { type: "time", value: value || "", required: true });
  i.setAttribute("aria-label", label);
  i.oninput = () => onChange(i.value.slice(0, 5));
  return i;
};
const setOrDrop = (o, k, v) => (v === undefined || v === "" ? delete o[k] : (o[k] = v));
