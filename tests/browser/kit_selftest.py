"""The browser kit, used the way a plugin's test in the store uses it: a story against a hub that run.sh
started with one screen from a folder.

    testkit/browser/run.sh chromium tests/browser/kit_selftest.py "" --plugin=tests/fixtures/screens/one-fader \\
      --with-store --with-lamp
"""
from kit import browser_test, OWNER_PIN

LEVEL = "console/input/1/bus/1/level"
SET = """([plugin, key, value]) => new Promise((res) => {
  const ref = "kit-" + Math.random();
  addEventListener("message", (e) => { if (e.data.type === "ack" && e.data.ref === ref) res(e.data); });
  parent.postMessage({ type: "set", plugin, key, value, ref }, "*");
  setTimeout(() => res({ timeout: true }), 1500);
})"""


async def story(t):
    t.check("the story is handed a hub its superuser has just claimed", t.owner.url.endswith("/admin"), t.owner.url)
    all_of_it = await (await t.owner_ctx.request.get(t.base + "/admin/api/all")).json()
    mine = next((o for o in all_of_it["offered"] if o["plugin"] == "one-fader"), None)
    t.check("the screen named with --plugin is the one that runs, and not a copy the hub came with", mine is not None and mine["from"] == "hub" and mine["version"] == "1.0.0", str(mine))
    # Until it is given a device, a screen reaches nothing.
    frame = await t.screen("one-fader")
    t.check("the screen opens in a frame of its own", frame is not None)
    before = await frame.evaluate(SET, ["sim-console", LEVEL, -8])
    t.check("with no device given to it, a change from the page is refused", before.get("ok") is False, str(before))
    given = await t.give("one-fader", ["sim-console"])
    t.check("the superuser gives it the board", given.get("ok") is True, str(given))
    frame = await t.screen("one-fader")
    after = await frame.evaluate(SET, ["sim-console", LEVEL, -8])
    t.check("and then a change from the page is made", after.get("ok") is True, str(after))
    held = await t.state("sim-console")
    t.check("and the board holds it", held.get(LEVEL) == -8, str(held.get(LEVEL)))
    out = await t.ways_out(frame)
    t.check("the page inside the frame has no way out but through the hub's page: every one it tries is blocked", out.pop("origin") == "null" and len(out) >= 10 and all(v == "blocked" for v in out.values()), str(out))
    # The frame was sent elsewhere by the last of those, and stayed. Opened again, it is the screen it was.
    frame = await t.screen("one-fader")
    # Someone who is not a superuser, with a role made from the screen's own abilities, on a phone of their own.
    player = await t.role("Player", {"one-fader": ["watch", "adjust"]}, home="one-fader")
    theirs, who = await t.person("Sam", roles=[player], slots={"ears": 2})
    t.check("someone added joins on their own phone and lands on their home screen", theirs.url.endswith("/s/one-fader") and who.startswith("p_"), f"{theirs.url} {who}")
    their_frame = await t.screen("one-fader", page=theirs)
    own = await t.send(their_frame, "sim-console", "console/input/1/bus/2/level", -6)
    other = await t.send(their_frame, "sim-console", LEVEL, -6)
    t.check("they move what is theirs and are refused what is not", own.get("ok") is True and other.get("ok") is False, f"{own} {other}")
    # A device from the store the launcher started, and the folder where a change is proposed as a file.
    lamp = await t.add_from_store("skillfully-test-lamp", "Stage lamp", {"host": "127.0.0.1", "port": int(t.lamp_port)}, holds="generic/reading/power")
    t.check("a device is added from the pretend store and answers", (await t.state(lamp)).get("generic/reading/power") in ("on", "off"), str(await t.state(lamp))[:200])
    import os
    folder = await t.config_folder()
    t.check("the hub says where its configuration is kept as files", bool(folder) and os.path.isdir(os.path.join(folder, "devices")) and folder.startswith(t.data), str(folder))
    await t.shot("kit-selftest")
    # Someone else's browser has a sign-in of its own: none.
    other = await t.page()
    await other.goto(t.base + "/admin")
    t.check("another browser is not signed in", "/admin" not in other.url or await other.locator("#secret, #pin, input[type=password]").count() > 0, other.url)
    refused = await t.admin("/admin/api/screen/connections", {"id": "one-fader", "drivers": []})
    t.check("the superuser's own yes is still asked for", refused.get("ok") is not True, str(refused))
    assert OWNER_PIN


browser_test(story)
