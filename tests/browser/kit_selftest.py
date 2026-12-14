"""The browser kit, used the way a plugin's test in the store uses it: a story against a hub that run.sh
started with one screen from a folder.

    testkit/browser/run.sh chromium tests/browser/kit_selftest.py "" --plugin=tests/fixtures/screens/one-fader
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
    t.check("the page inside the frame has no way to the hub but through it", await frame.evaluate("() => self.origin") == "null")
    await t.shot("kit-selftest")
    # Someone else's browser has a sign-in of its own: none.
    other = await t.page()
    await other.goto(t.base + "/admin")
    t.check("another browser is not signed in", "/admin" not in other.url or await other.locator("#secret, #pin, input[type=password]").count() > 0, other.url)
    refused = await t.admin("/admin/api/screen/connections", {"id": "one-fader", "drivers": []})
    t.check("the superuser's own yes is still asked for", refused.get("ok") is not True, str(refused))
    assert OWNER_PIN


browser_test(story)
