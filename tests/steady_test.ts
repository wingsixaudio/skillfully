// The admin page asks the hub how things are every few seconds, and draws itself again only when the answer
// changed: a button built again while a finger is on it never hears the tap. That holds only while the
// answer stays the same when nothing has happened, which is what this keeps.

import { assertEquals } from "./assert.ts";
import { hubWith, ROOT, SIM, until } from "./helpers.ts";

Deno.test("what the admin page is told stays the same while nothing happens", async () => {
  // A plan that counts every second is running, so anything that changed with the clock would show here.
  const hub = await hubWith([{ dir: SIM, mode: "act" }, { dir: `${ROOT}/plugins/sim-plan`, mode: "act" }]);
  const told = async () => await (await hub.get("/admin/api/all")).text();
  try {
    // The board has a meter the hub learns of when it is first sent. That is something happening, once.
    await until(
      "the board's meters have been heard",
      () => hub.hosts.get("sim-console")!.metersHeard().length > 0,
    );
    const first = await told();
    await new Promise((r) => setTimeout(r, 2500));
    assertEquals(await told(), first);
    assertEquals(
      await (await hub.get("/admin/api/config")).text(),
      await (await hub.get("/admin/api/config")).text(),
    );
    // And it does change when something does, so the page still follows the hub.
    await hub.member("Sam");
    assertEquals((await told()) === first, false);
  } finally {
    await hub.stop();
  }
});
