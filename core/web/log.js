// The log, for a superuser to read: /admin/log, and the last few lines of it on Home.
//
// The hub puts each entry into a few words (core/log_view.ts). This page sets them out newest first, a day
// under its date, narrows them to a kind, a device, an automation or one request, and opens any line to show
// the entry itself. It keeps itself current while it is looked at and never moves a line someone has open.
// The address says what is shown, so a narrowed log can be linked to and gone back to.
const LOG_KINDS = [
  ["all", "All"],
  ["changes", "Changes"],
  ["problems", "Problems"],
  ["automations", "Automations"],
  ["devices", "Devices"],
  ["people", "People"],
  ["agent", "Agent"],
];
/** What is on the page: the lines, where the next older page starts, and what was asked for to get them. */
let logHas = { lines: [], before: undefined, asked: "" };
/** Lines someone opened, by their place in the log. They stay open when the page is drawn again. */
const logOpened = new Set();

/** What the address asks to be shown. */
function logAsked() {
  const q = new URLSearchParams(location.search);
  const kind = q.get("kind") || "all";
  return {
    kind: LOG_KINDS.some(([k]) => k === kind) ? kind : "all",
    device: q.get("device") || "",
    rule: q.get("rule") || "",
    trace: q.get("trace") || "",
  };
}
/** The address that shows this. */
function logAt(asked = {}) {
  const q = new URLSearchParams();
  for (const k of ["kind", "device", "rule", "trace"]) {
    if (asked[k] && !(k === "kind" && asked[k] === "all")) q.set(k, asked[k]);
  }
  const said = q.toString();
  return "/admin/log" + (said ? "?" + said : "");
}
const logQuery = (asked, more = {}) =>
  "/admin/api/log?" +
  new URLSearchParams({ ...Object.fromEntries(Object.entries(asked).filter(([, v]) => v)), ...more });

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** A day as a heading: Today, Yesterday, or its date. */
function logDay(at) {
  const now = new Date(), before = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(at, now)) return "Today";
  if (sameDay(at, before)) return "Yesterday";
  return at.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
const logClock = (at) =>
  at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });

/** One line. Closed, it is the entry in words. Opened, it is the entry itself. */
function logLine(l) {
  const at = new Date(l.time);
  const line = el("details", { className: "logline" + (l.problem ? " bad" : "") });
  line.dataset.seq = l.seq;
  const who = [l.by, l.through].filter(Boolean).join(" · ");
  line.append(
    el(
      "summary",
      {},
      el("time", { dateTime: l.time, textContent: logClock(at) }),
      el("b", { textContent: l.title }),
      el(
        "span",
        { className: "log-what" },
        ...(l.about ? [el("span", { className: "log-about", textContent: l.about })] : []),
        ...(l.detail ? [el("span", { className: "log-detail", textContent: l.detail })] : []),
      ),
      el("span", { className: "log-who", textContent: who }),
    ),
  );
  // What is inside is made when it is first opened: a page of closed lines is most of what is ever looked at.
  const fill = () => {
    if (line.dataset.filled) return;
    line.dataset.filled = "1";
    const fact = (name, ...value) => el("div", {}, el("dt", { textContent: name }), el("dd", {}, ...value));
    const facts = el(
      "dl",
      {},
      fact("Time", at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })),
      fact("Type", l.type),
      fact("Entry", String(l.seq)),
    );
    // Everything that came of one request, in order: what was asked, and what became of it.
    if (!logAsked().trace) {
      facts.append(fact("Request", link(logAt({ trace: l.trace }), "Show this request")));
    }
    line.append(
      el(
        "div",
        { className: "logbody" },
        facts,
        el("pre", { textContent: JSON.stringify(l.data, null, 2), tabIndex: 0 }),
      ),
    );
  };
  line.addEventListener("toggle", () => {
    if (line.open) (fill(), logOpened.add(l.seq));
    else logOpened.delete(l.seq);
  });
  if (logOpened.has(l.seq)) (fill(), line.open = true);
  return line;
}

/** Set the lines out, newest first, each day under its date. */
function drawLogLines() {
  const box = $("logLines");
  box.innerHTML = "";
  box.removeAttribute("aria-busy");
  let day = "";
  for (const l of logHas.lines) {
    const on = logDay(new Date(l.time));
    if (on !== day) box.append(el("h3", { className: "logday", textContent: day = on }));
    box.append(logLine(l));
  }
  const asked = logAsked();
  const narrowed = asked.kind !== "all" || asked.device || asked.rule || asked.trace;
  $("logNone").hidden = logHas.lines.length > 0;
  $("logNone").textContent = narrowed ? "No entries match." : "Nothing has been logged yet.";
  $("logOlder").hidden = logHas.before === undefined;
}

/** The controls that narrow the log, drawn to match the address. */
function drawLogBar() {
  const asked = logAsked();
  const kinds = $("logKinds");
  kinds.innerHTML = "";
  for (const [kind, words] of LOG_KINDS) {
    const b = el("button", {
      type: "button",
      className: "chip" + (asked.kind === kind ? " on" : ""),
      textContent: words,
    });
    b.setAttribute("aria-pressed", String(asked.kind === kind));
    b.onclick = () => go(logAt({ ...asked, kind }));
    kinds.append(b);
  }
  const pick = $("logDevice");
  pick.innerHTML = "";
  pick.append(el("option", { value: "", textContent: "All devices" }));
  for (const d of drivers) pick.append(el("option", { value: d.id, textContent: d.name }));
  // A device that is gone still has its entries, and can still be asked for by an address.
  if (asked.device && !drivers.some((d) => d.id === asked.device)) {
    pick.append(el("option", { value: asked.device, textContent: asked.device }));
  }
  pick.value = asked.device;
  pick.onchange = () => go(logAt({ ...asked, device: pick.value }));

  // What else narrows it, each with a way to stop.
  const only = $("logOnly");
  only.innerHTML = "";
  const narrow = (words, without) => {
    const b = el("button", { type: "button", className: "chip on", title: "Show everything" });
    b.append(words, el("span", { textContent: "×", ariaHidden: "true" }));
    b.setAttribute("aria-label", words + ". Show everything");
    b.onclick = () => go(logAt(without));
    only.append(b);
  };
  if (asked.rule) {
    const known = (automationsKnown && automationsKnown.rules || []).find((r) => r.id === asked.rule);
    narrow("Automation: " + (known ? known.name : asked.rule), { ...asked, rule: "" });
  }
  if (asked.trace) narrow("One request", { ...asked, trace: "" });
  only.hidden = !only.childElementCount;
}

/** Ask for the log as the address says and draw it. `older` adds the next page to what is there. */
async function drawLog(older) {
  const asked = logAsked(), key = JSON.stringify(asked);
  if (!older) drawLogBar();
  $("logLines").setAttribute("aria-busy", "true");
  const r = await call(logQuery(asked, older && logHas.before ? { before: String(logHas.before) } : {}));
  // Asked for something else while this was on its way: that answer is the one to draw.
  if (key !== JSON.stringify(logAsked()) || here().page !== "log") return;
  if (!r.ok) return say("logMsg", r.message || "The log could not be read.", "bad");
  say("logMsg", "");
  logHas = { lines: older ? [...logHas.lines, ...r.lines] : r.lines, before: r.before, asked: key };
  drawLogLines();
  // What is on the page now answers this address. Until then it still shows what the last one asked for.
  $("secLog").dataset.shows = location.search;
}

/** Look for what has been logged since, and put it on top. Nothing that is there is drawn again. */
async function freshenLog() {
  const asked = logAsked(), key = JSON.stringify(asked);
  if (logHas.asked !== key) return drawLog();
  const r = await call(logQuery(asked));
  if (!r.ok || key !== JSON.stringify(logAsked()) || here().page !== "log") return;
  const newest = logHas.lines.length ? logHas.lines[0].seq : 0;
  const fresh = r.lines.filter((l) => l.seq > newest);
  if (!fresh.length) return;
  // More than a page arrived at once: what is between is fetched by "Load older" from a fresh start.
  if (fresh.length === r.lines.length && logHas.lines.length) {
    logHas = { lines: r.lines, before: r.before, asked: key };
  } else logHas.lines = [...fresh, ...logHas.lines];
  drawLogLines();
}

/** The last few lines, on Home: enough to see that the hub is doing what it should, and a way to the rest. */
async function drawHomeLog() {
  const r = await call("/admin/api/log?limit=6");
  if (!r.ok || here().page !== "") return;
  const box = $("homeLogLines");
  box.innerHTML = "";
  for (const l of r.lines) {
    const a = link(logAt({ trace: l.trace }), "", { className: "line logbrief" + (l.problem ? " bad" : "") });
    a.append(
      el("b", { textContent: l.title }),
      el("span", { className: "log-what", textContent: [l.about, l.detail].filter(Boolean).join(": ") }),
      el("time", { dateTime: l.time, textContent: logClock(new Date(l.time)) }),
    );
    box.append(a);
  }
  $("homeLog").hidden = !r.lines.length;
}

$("logOlder").onclick = () => busy($("logOlder"), () => drawLog(true));
// This script is read after the page first worked out where it is, so the first drawing is asked for here.
if (here().page === "log") drawLog();
else if (here().page === "") drawHomeLog();
// Entries arrive on their own time, so both keep themselves current while they are looked at.
setInterval(() => {
  if ($("dlg").open || document.visibilityState !== "visible") return;
  if (here().page === "log") freshenLog();
  else if (here().page === "") drawHomeLog();
}, 4000);
