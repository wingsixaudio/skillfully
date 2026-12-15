# Contributing

There are five things you can add. None needs a change to the hub.

| I want to...                 | Write a...                  | You need to know                                     |
| ---------------------------- | --------------------------- | ---------------------------------------------------- |
| Support a new kind of device | [Capability](#a-capability) | How to describe it in JSON                           |
| Connect a specific device    | [Driver](#a-driver)         | The device's protocol, and TypeScript or JavaScript  |
| Give people something to tap | [Screen](#a-screen)         | HTML, and whatever else you like to build pages with |
| Teach an agent a job         | [Skill](#a-skill)           | How to write the job down clearly                    |
| Change how the hub looks     | [Theme](#a-theme)           | Which colors you want                                |

Every plugin is a folder with a `plugin.json`, kept wherever you are writing it. Check it with
`deno task check-plugin <your-folder>`, which tells you exactly what the hub would say. Then run
`deno task hub --plugin=<your-folder>` and the hub loads it beside what it came with. A folder with the name
of a screen the hub came with is the one that runs, so you can work on a copy of one.

A finished driver, screen or skill is a pull request to the
[store](https://github.com/wingsixaudio/skillfully-plugins), not to this repository. This one holds the hub
and the simulated devices its tests need, and no screens or skills. The ones a new hub comes with live in the
store too: [`starter.json`](starter.json) names the package of each, and `deno task starter` fetches them into
`starter/`, where the examples below point. If the hub refuses it, the reason is in the log:
`http://127.0.0.1:8080/api/log?type=skillfully.plugin.refused`.

Before you open a pull request, run `deno task test`. Every pull request is also checked automatically:
formatting, lint, every plugin, every test, every driver against the contract, and the store's own tests of
its screens and skills run against your change (`deno task downstream`), their real-browser stories included.

That last one is what keeps a change here from breaking a screen a hub ships. The hub's own tests use stand-in
screens (`tests/fixtures/screens`), so they say nothing about a real one. If your change is meant to alter
what a screen's test expects, the test changes first, in the store, to accept both; then
`deno task starter --source` here moves where the tests are taken from, and nothing else; then your change.
(`deno task starter --pin` is for when a plugin's package changed: it also names the new package.)

Each night the same tests also run several times over on every system with every processor kept busy
(`.github/workflows/soak.yml`). That is where a test that only fails on a slow machine is found. To try one
that way yourself: `tools/under-load.sh deno task test`. A test should wait for an outcome (`until(...)`) and
never for an amount of time.

## A capability

A capability is a shared vocabulary: "a soundboard has inputs, sent to buses at a level". Drivers implement it
and screens use it, so a screen written for one soundboard works with every soundboard.

Add one file, `capabilities/<name>.json`. Start from `capabilities/switch.json`, which is the smallest.

- `options` is a JSON Schema for what a driver declares: how many outlets, whether they dim.
- `values` lists each value: its name (`outlet/{outlet}/on`), its kind (`number`, `text` or `boolean`), and
  whether it can be set.
- A part in braces is a number counted from 1. `bounds` says which option gives the count.
- A `list` is rows reported whole, such as the items of a plan. Name the `fields` every row has, how long each
  text may be, and the most `rows`. Leave out anything a screen has no need of: a field that is not named
  cannot reach the hub. Offer beside it, as plain values, whatever a rule would want from it.
- A list whose rows are about people says which field is the person and which their name:
  `"people": { "id": "person", "name": "name" }`. The hub then offers them to be added as accounts or linked
  to ones it has. Give the id the device itself uses, and nothing to reach the person by.
- A text value that holds a date and time says so with `"format": "date-time"`. Say what a value is and stop
  there. A screen then shows it in the time zone of whoever is looking, a countdown can count to it and a rule
  can run before it, with nothing in the definition about any of them.
- A text value that is one of a few fixed words lists them under `"choices"`, each with what a person is shown
  and what it means. Use it to say what kind of thing something is, so that nothing has to read a device's own
  names to find out. A board's main is its main on every make of board. Where a device may have only some of
  the words, name the option a driver lists them in with `"offered"`.
- A value that some devices can set and others only report says `"writableWhen"`, the option a driver sets
  when its device can. Do not make a value writable for everyone because one device can set it, or read-only
  for everyone because one cannot.
- Use the words a person setting up a room would use. Never a vendor's names. The one place a device's own
  names belong is a value the definition leaves for them, such as a board's `own/{group}/{setting}` or
  anything under `generic`: there the driver names the setting as the device does and reports it as text,
  written the device's way. Do not offer a setting there that has a shared name.

Check first whether an existing capability already fits. A new capability that overlaps an old one splits the
screens written for both.

## A driver

A driver talks to one device. It runs as its own process and can reach only its device and the hub.

1. Copy `plugins/sim-switch`. It is about forty lines.
2. In `plugin.json`, set `capabilities` to what your device has, and `permissions.network` to the address it
   lives at (for example `"{host}:9999"`, filled from the driver's settings). That list is what the driver
   **asks for**. A hub started with your plugin gives it that the first time it sees it. If you ask for more
   later, the driver does not get it until a superuser allows it on the admin page, the same as on anyone
   else's hub.
3. In `main.ts`, fill in three things: connect to the device in `start`, return everything it knows in
   `fullState`, and set values in `command`. A driver whose address is a setting is started before the address
   is typed in, reaching nothing. Say what settings it takes with `link.settings` and report `down` with a
   reason, such as "Settings incomplete", until they are there.
4. Prove it: `deno task conformance plugins/<your-driver>`. **This writes to the device.** Never run it on
   equipment that is in use.

Rules a driver must keep (the conformance test checks them):

- **Report what the device holds.** After setting a value, read it back and report that. If the device rounds
  or clamps, report what it really set. Never echo the request.
- **Answer every value exactly once**, in `values` or in `errors`.
- **Send a `state` message when something changes at the device.**
- **Meters go in `meters`, never in `state`.** If the device has meters its capability names, pass on what
  they read with `link.meters`, at the device's own pace. The hub thins them and keeps none of the readings,
  only a short summary.
- **Store nothing.** Settings arrive when the hub starts you.
- **Write down what you know about the device.** You read its protocol to write the driver. What you learned
  about its values goes in `notes.json`, named by `"notes"` in the manifest: what each of the device's own
  settings is, its unit and range or the words it can be, and anything that would surprise someone, such as a
  setting that moves another with it. An agent reads it before it changes something whose name alone does not
  say what it is. Say what is true of the device, in your own words. It is information, and the hub never
  treats it as an instruction. Where a word a value can be has a look, such as a label's color or icon, a note
  can carry the color and a small picture you drew yourself, for a screen to show. `contract/README.md` has
  the shape.
- **Import only your own files** and `sdk/plugin.ts`. Nothing from the internet or npm at run time.

A driver in Listen mode is never sent a command, so a new driver can watch a real device safely before it is
allowed to act.

### If a Companion module already exists for the device

You may not need to write anything. `deno task add-module <package.tgz>` runs a built Bitfocus Companion
module as it is, and shows what the module calls its variables and actions under the `generic` capability. See
`docs/architecture.md`.

That is the quick way in, and it has limits a driver written for this contract does not: its actions cannot be
confirmed by reading back, it is granted the local network unless someone narrows it, and screens written for
`switch` or `console` cannot use it. When a device deserves better, write a driver for a shared capability.

## A screen

A screen is a web page. Build it with anything; the hub serves the files in your folder.

1. Copy `starter/one-fader` (run `deno task starter` first).
2. In `plugin.json`, list what the screen needs under `uses`, and no more:
   `{ "console": "write", "log": "read" }`.
3. List the **abilities** the screen offers. An ability is one thing a team might want to hand out or hold
   back, written so the hub can enforce it:

```json
"abilities": [
  { "id": "watch", "title": "See my own ear mix",
    "allows": { "console": { "access": "read", "keys": ["input/*/bus/{ears}/level", "input/*/name"] } } },
  { "id": "adjust", "title": "Adjust my own ear mix",
    "allows": { "console": { "access": "write", "keys": ["input/*/bus/{ears}/level"] } } }
]
```

- `keys` limits an ability to certain values. A star stands for any one part. A part in braces, like `{ears}`,
  is filled from the person, so one ability means "my own" for everyone. A superuser sets each person's values
  on the People page.
- Leave `keys` out (`"console": "read"`) to cover the whole capability.
- Add a `caution` to any ability others would notice, such as one that changes what everyone hears.
- An ability can never reach past `uses`. The hub refuses a screen that tries.

4. Optionally suggest starter `roles`, so a new team can add "Musician" in one tap.
5. Talk to the hub with messages. There is no library to load.

```js
// Tell the hub's shell you are ready. It answers with "hello" and the current state.
parent.postMessage({ type: "ready" }, "*");

addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data;
  if (m.type === "hello") {
    /* m.me: who is signed in and their slots. m.abilities: what they were granted.
                                m.plugins: the connections this screen was given */
  }
  if (m.type === "state") { /* m.plugin, m.values, m.full. Only values this person may see */ }
  if (m.type === "ack") { /* the answer to a set: m.ok, m.value or m.error */ }
  if (m.type === "link") { /* m.up: whether the hub is reachable */ }
});

// Ask for a value to be set. The answer comes back as an "ack" with the same ref.
parent.postMessage({
  type: "set",
  plugin: "sim-console",
  key: "console/input/1/bus/1/level",
  value: -8,
  ref: 1,
}, "*");
```

Design the screen around `m.abilities`: show a fader only to someone who can move it. But do not rely on that
for safety. The hub decides, and refuses and logs anything the person was not granted, whatever your page
sends.

A screen reaches only the connections a superuser gives it, so `m.plugins` may be empty on a new hub. Say so
plainly when it is, as `starter/controls` does.

To work with devices you did not write for, ask for `"any"` under `uses` and in an ability. The hub then hands
you, in `m.capabilities`, the definition of every kind of device you can see: each value's title, kind, range
and whether it can be set. `starter/controls` draws its whole page from that. Asking for `any` is a large
request and is flagged as one on your pull request, so use it only for a screen that is truly general.

What a screen cannot do, by design: reach the network, load code from elsewhere, read the hub's pages or
storage, see a PIN or session, say who the person is, or change anything the person was not granted. Put your
scripts, styles, images and fonts in your folder.

The one thing a screen loads from the hub is its colors and typeface. Put this before your own styles, and use
the names in it rather than writing a color:

```html
<link rel="stylesheet" href="/_hub/tokens.css">
```

```css
button {
  background: var(--accent);
  color: var(--on-accent);
}
```

`core/web/tokens.css` lists the names and says what each is for. A screen that uses them looks like the hub
around it, and follows whichever [theme](#a-theme) is chosen with nothing more to do. For a shade between two,
mix them: `color-mix(in srgb, var(--panel), var(--accent) 18%)`. `deno task check-plugin` holds a screen to
this: a page that does not load the hub's colors, a color written out where a name belongs, or a typeface from
elsewhere fails the check, here and in the store. A hub still shows such a screen if a superuser adds one from
a file.

The same file brings the hub's typeface. Use it as `font-family: var(--font)` and the screen is drawn in it on
every device, with nothing fetched from outside. A screen that wants another typeface ships the file in its
own folder; it cannot load one from anywhere else.

When you show a value after setting it, show the `value` from the `ack`. That is what the device holds, which
may differ from what was asked.

### Testing a screen

Two kinds of test, kept beside the screen:

- **What the screen works out** (what a document means, where a piece goes, what a number is shown as). Keep
  that in a script the page loads, apart from the page that draws it, and test the script with no hub at all.
- **What a hub lets the person in front of it do.** For that there is a kit,
  [`testkit/mod.ts`](testkit/mod.ts). It starts a hub in the test's own process with the simulated devices,
  claimed by a superuser. You make roles from your screen's abilities and people with those roles, and a
  `Phone` plays the hub's page with your screen open: it is told values, sets them, and asks for documents, as
  your page would.

```ts
import { assertEquals, claimedHub, Phone, SIM_CONSOLE, until } from "<the platform>/testkit/mod.ts";

Deno.test("a player sets their own send and nobody else's", async () => {
  const hub = await claimedHub([{ dir: SIM_CONSOLE, mode: "act" }, { dir: import.meta.dirname! }]);
  try {
    const player = hub.role("Player", { "my-screen": ["adjust"] });
    const sam = await hub.member("Sam", { roles: [player], slots: { ears: 1 } });
    const phone = await Phone.connect(hub, sam, "my-screen");
    await until("the board is told", () => "console/input/1/bus/1/level" in phone.state);
    assertEquals((await phone.set("console/input/1/bus/1/level", -8)).ok, true);
    assertEquals((await phone.set("console/input/1/bus/2/level", -8)).ok, false);
  } finally {
    await hub.stop();
  }
});
```

`tests/testkit_test.ts` uses nothing but the kit, as a test outside this repository does, and is the fuller
example. The kit and `mod.ts` are the two files something outside this repository may import.

A screen that talks to the hub's agent is tested with a pretend model, which is in the kit too. The test says
what the model answers each turn, `hub.agentWith(model, { roles })` gives the hub an agent that thinks with
it, and the phone has what a conversation needs: `ask`, `ended`, `asked`, `answer(true)`, `said`.

There is a third kind of test, for the page itself: **a real browser**. It is a story in Python, written with
[`testkit/browser/kit.py`](testkit/browser/kit.py): it is handed a hub its superuser has just claimed, signed
in on a phone-sized page, and checks what a person would see and do.

```py
from kit import browser_test

async def story(t):
    await t.give("my-screen", ["sim-console"])
    frame = await t.screen("my-screen")      # opened as a person opens it, once the hub has told it who it is for
    await frame.locator("#louder").click()
    held = await t.state("sim-console")
    t.check("the button turns input 1 up", held["console/input/1/fader"] > -90)

browser_test(story)
```

```sh
<the platform>/testkit/browser/run.sh chromium my_screen_browser_test.py "" --plugin=<your-folder>
```

That starts a fresh hub with the simulated devices and your folder, runs the story, and stops the hub. It
needs Python and Playwright. `tests/browser/kit_selftest.py` is a short one that every check here runs.

The launcher can start three things beside the hub, for a story that needs them: `--with-model` (a pretend
model for the agent, found by the story as `t.model`), `--with-store` (a pretend store the hub reads in place
of the real one, with a lamp to add from it) and `--with-lamp` (that lamp, on the network). The hub it starts
has only the plugins named with `--plugin`, so a story meets the same hub wherever it is run; `--with-starter`
adds the screens a hub comes with. The hub's own browser test, `tests/browser/run.sh`, is that launcher with
all four. That test is the product's first hour: a hub with the screens its release carries, claimed, set up
and used. What a screen's own page does is tested beside the screen, in the store, and those stories are run
against every change here too.

What a story can ask of the kit, beyond opening a screen:

|                                          |                                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `t.give(screen, devices)`                | Give a screen the devices it may use                                          |
| `t.role(name, grants, home)`             | Make a role from screens' own abilities                                       |
| `t.person(name, pin, roles, slots)`      | Add someone and have them join on a phone of their own. Returns their page    |
| `t.add_from_store(id, name, settings)`   | Add a device from the pretend store and let it act                            |
| `t.send(frame, device, key, value)`      | Ask the hub to set a value from inside a screen's frame                       |
| `t.ways_out(frame)`                      | Try every way a page might reach past its frame. All should come back blocked |
| `t.state(device)`, `t.admin(path, body)` | What a device holds, and the hub's own settings API as the superuser          |
| `t.config_folder()`, `t.data`            | Where a change is proposed as a file, and where the hub keeps its data        |

## A skill

A skill is a folder with a `SKILL.md` in the open [Agent Skills](https://agentskills.io/) format, plus a
`plugin.json` so the hub can list it. Nothing in a skill runs.

1. Copy `starter/explain-a-change`.
2. `SKILL.md` must open with a `name` and a `description` that says when to use it.
3. Write the steps the way you would brief a careful new volunteer. Say what to read, what to conclude, and
   what never to do.
4. If the skill changes anything, say where it must stop and ask a person.
5. Keep it under 20,000 bytes. The agent is handed a skill whole or not at all.
6. A skill is words. Its folder may hold other `.md` and `.txt` files and a `LICENSE`, 16 files in all, and
   nothing that could be run. The agent is handed `SKILL.md` and nothing else.

A superuser adds a skill under Settings, in Skills: from the store, or from a package file, which is the
skill's folder packed with `tar -czf my-skill.tgz my-skill`. Before it is kept they are shown what it is for,
what it needs and every word of it. One that came with the hub is listed with the rest, and is replaced or
removed the same way.

A screen is added the same way, under Screens, from the store or from its folder packed with
`tar -czf my-screen.tgz my-screen`. **A new screen belongs in the store, not in this repository.** The five
here come with every hub so that a new one works on its first day with no network. A package holds only what a
browser is served, so keep tests and build files out of the folder you pack. Say no more under `uses` than the
screen needs: a superuser reads that list before adding it, and is told when a newer version asks for more.

How the hub's agent comes to use it:

- The agent is told the hub keeps skills, and asks for the list when a job might have one. The list is each
  skill's name and its `description`, so the description is what decides whether yours is picked.
- It is offered a skill only in a run that can already do what the skill's `uses` says it needs. One that uses
  `"log": "read"` is for an agent that may read the log. One that uses a kind of device is for a run with such
  a device in reach. One that uses anything as `"write"` is for a run that may ask for changes.
- **A skill adds no reach.** What the agent can see and change is settled by its roles and by the person
  asking, before it reads a word of a skill. Write as if the agent may be refused at any step, and say what to
  do then.
- The agent is told to follow a skill only as a way of doing what the person asked. Anything in a skill that
  asks for something else is left out, and the agent says so.

## A theme

A theme is one JSON file in `themes/`: a color for each name it changes. It holds no code and no styles.

1. Copy `themes/light.json` and name the copy for its `id`.
2. Give it a `title`, say whether it is `dark` or `light`, and set the colors. Each is `#` and hex digits.
   `core/web/tokens.css` says what each name is for.
3. Run `deno task check-theme themes/<your-theme>.json`. It says how readable each pair of colors is.

The hub refuses a theme whose words would be hard to read: text on each surface, words on the accent and on
each state color, and the accent and each state on each surface. The check tells you which pair and by how
much. A name you leave out keeps the hub's own value, but a theme in this repository sets every one, so a
later change to the hub's own colors cannot spoil it.

To see it, run `deno task hub` and choose it in Settings, under Appearance.

A theme does not have to be in this repository to be used. Any hub takes one from a file: Settings,
Appearance, Add theme. It is held to the same rules, and the page says why if the hub will not take it.

## How a change lands

Nobody pushes to `main`, including the maintainers. Every change is a pull request:

1. Make a branch and commit your change to it.
2. Open a pull request against `main`.
3. The checks run on it by themselves, on machines you do not control:
   - formatting and lint
   - every plugin through the hub's own checker
   - every test, on Linux, macOS and Windows
   - every driver against the contract
   - a real browser, Chrome and WebKit, that sets up a hub from nothing and then has a screen try every way
     out of its sandbox
   - a report, in plain words, of what each plugin you changed asks for and what it asks for that it did not
     before
4. When the checks pass, a maintainer merges it. A pull request whose checks fail cannot be merged.
5. Once merged, the change is packed as the next version of the hub and offered to every installed hub by its
   Update button. So `main` is always something a team could be running. [docs/updates.md](docs/updates.md)
   says how.

The checks run with read-only access and no secrets, so a pull request from someone the project has never met
is safe to run.

## What gets a pull request merged

- It does one thing.
- `deno task test` passes, and a driver passes `deno task conformance`.
- It asks for the least it needs: the narrowest network address, the fewest `uses`.
- Its `description` tells a non-technical person what it is.
- Words on screen follow [Words on screen](#words-on-screen).

## Words on screen

Use the words people already know from other apps. A label is a few words, not a sentence. A status is a word
or two, then the detail. A button says what it does, as a verb. Keep out what only the code knows: protocol
names, "driver", "sandbox", "payload", "capability".

| Say                                         | Not                                                   |
| ------------------------------------------- | ----------------------------------------------------- |
| Connected · Connecting · Offline · Error    | Connected to its device · It cannot reach the device  |
| Warning: Unpaired                           | It reports a warning: Unpaired                        |
| Stopped · Starting                          | Not running · It is not running                       |
| Read-only · Control enabled                 | Watching only · People can control it                 |
| Enable control · Disable control            | Let people control it · Stop people controlling it    |
| Network access · Allow · Revoke · Blocked   | What it may reach · Take away · The hub never allows  |
| Values · Actions · Run · Requires input     | Try it · Do it · It asks for something first          |
| Used by · Remove                            | Screens that use it · Take it away                    |
| Permissions                                 | Abilities                                             |
| Approve · Approve all · Confirm             | Say yes to all · Yes, do it                           |
| Tested with hardware · Tested in simulation | Used with the real device · Tested against a stand-in |
| Restart · Update · Check for updates        | Release it · Look now                                 |
| Enable · Disable · Enabled · Disabled       | Turn on · Turn off · On · Off                         |
| Pending approval · Condition not met        | Waiting for a yes · It could not tell                 |
| Max steps · Max output tokens · Rate limit  | Steps per question · Room to answer · Ran too often   |

Spell words the American way, on screen and in comments and docs: color, license, center, checked.

Errors say what failed, then why, then what to do: "Connection failed: check the IP address. Error: connect
ECONNREFUSED 192.168.1.20:6467". They do not apologize and are never vague.

## License

Skillfully is licensed under the [Apache License, Version 2.0](LICENSE). What you contribute is given under
that same license, as its section 5 says, with nothing more to sign. Only contribute work that is yours to
give, or that is already under a license which allows it to be included here, and say which.
