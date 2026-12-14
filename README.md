# Skillfully

A small hub that everything else plugs into. Devices, screens and agent skills are all plugins, and every
change goes into one log.

The first use is a band or production team: each person sets their own ear mix from a phone. Nothing in the
hub is written for that use. A soundboard is one definition file, a switch is another, and every screen is a
plugin.

This repository holds the hub, and the simulated devices its tests are written against. It holds no screens
and no skills. Those, and drivers for real equipment, live in the store,
[skillfully-plugins](https://github.com/wingsixaudio/skillfully-plugins), and a hub adds them from its own
settings page. Today the store has a Behringer X32 or Midas M32, a Behringer WING, Planning Center Services,
six screens and four skills.

A new hub still comes with something to use: five screens and one skill, named in
[`starter.json`](starter.json) by the exact package the store published for each. A release carries those
packages, so a hub works on its first day with no network. After that they are the store's like anything else:
a superuser is offered a newer one, and can remove one a team does not use. A
[Bitfocus Companion](https://bitfocus.io/companion) module runs as it is.

**Little of this has met real equipment yet.** The X32 driver has run against one real X32. The WING driver
has not run against a real WING. Much of the rest is proven only against simulated devices and stand-ins. Each
driver's README in the store says what has been tried.

## What is here

|                                                                               |                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Capabilities** (`capabilities/`)                                            | What each kind of device is, as data: a soundboard, a switch, a plan, a set of people, and a device described only in its own words. The hub's own tags, rules and device status are the same kind of data. Adding a kind of device is adding a file.                                                                                           |
| **A soundboard, on any make** (`capabilities/console.json`)                   | Inputs, buses and sends, and a board's mains, matrices, control groups and effects under the names the board has for them. Each says what kind of thing it is in words every board shares, where a send is taken, what goes to what, and which strips are stereo. A driver says which of these its board has.                                   |
| **Drivers** (`plugins/sim-console`, `plugins/sim-switch`, `plugins/sim-plan`) | Each runs as its own process, limited to the addresses a superuser allowed it. Its manifest only asks. A driver can ship notes on its own values: what each is, its unit and range, how it behaves on that device, and for a word with a look, such as a label's color or icon, the color and a small picture of it. These three are simulated. |
| **Team** (store, comes with a hub)                                            | The people of a team, the parts they play, and how each person's channels and ear mix are set, kept as profiles read from the board.                                                                                                                                                                                                            |
| **Canvas** (store, comes with a hub)                                          | Screens put together from JSON: buttons, switches, sliders, meters and readouts on a grid, each tied to any device. A slider can be a whole channel strip, with the label the device shows and a meter beside it. A person or an agent can write one.                                                                                           |
| **Controls** (store, comes with a hub)                                        | Every reading, value and action of a device as one plain list, with what its driver says each setting is and, where the driver says, what the word it holds looks like. It works with any kind of device, including ones nobody wrote a screen for.                                                                                             |
| **Ask** (store, comes with a hub)                                             | A screen for talking to the hub's agent, and having it do things after a yes, with a change of color or picture shown as well as said. It never reaches past the person asking.                                                                                                                                                                 |
| **One fader** (store, comes with a hub)                                       | One ear-mix fader. The smallest screen that proves the path from a thumb to a board and back.                                                                                                                                                                                                                                                   |
| **Skills** (the store; one comes with a hub)                                  | Instructions an agent reads when they help: why something changed, what is not ready before people arrive, why something cannot be heard. A skill adds no reach. A superuser reads the whole text before adding one.                                                                                                                            |
| **The agent** (`core/agent.ts`, `core/engine.ts`)                             | Someone on the team who is not a person: an account with roles like anyone's, and a key that is kept and never shown.                                                                                                                                                                                                                           |
| **Automations** (`core/automations/`)                                         | Rules the hub runs by itself: when something happens, if conditions hold, do a list of steps. Each is JSON that is checked before it runs and approved by a superuser.                                                                                                                                                                          |
| **Meters**                                                                    | How loud each strip is right now, sent to screens and not logged reading by reading. A rule can act on one, and the hub keeps a summary of each for 35 days.                                                                                                                                                                                    |
| **The hub** (`core/`)                                                         | Plugin processes, the write queue, people and sign-in, roles, the store, updates and the log. It names no capability.                                                                                                                                                                                                                           |
| **The contract** (`contract/`)                                                | Every manifest and message as JSON Schema, with a plain-language guide.                                                                                                                                                                                                                                                                         |
| **The conformance test** (`conformance/`)                                     | Proves any driver of any capability keeps the contract.                                                                                                                                                                                                                                                                                         |

## What it proves

| Foundation rule               | How it is proven here                                                                                                                                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One contract, one way in      | The hub checks every message in both directions against the schemas.                                                                                                                                                                |
| The hub is not about sound    | The same hub runs a soundboard and a switch. A test fails if the hub's code names either.                                                                                                                                           |
| The log from the first day    | Every request, confirmation, refusal, crash, sign-in problem and change of role is appended to an SQLite log in CloudEvents shape. Rows cannot be changed or deleted. People appear as IDs, and no PIN or password is ever written. |
| One list of people            | The hub owns people, sign-in and remembered devices. A new hub is claimed with a code shown only where it runs. PINs and passwords are stored unreadable, and five wrong tries start a growing wait.                                |
| Roles are data                | Plugins declare abilities the hub can enforce. A role is a set of them. Superuser is the only role built in, and a hub can never be left without one.                                                                               |
| Each person, their own things | An ability can be limited to a person's own values. A musician can adjust the sends into their own bus and is refused, and logged, on anyone else's.                                                                                |
| Enforced isolation, drivers   | A test driver tries 17 ways out and all are blocked. Imports are checked before any code runs.                                                                                                                                      |
| Enforced isolation, screens   | In a real browser, a screen tries 13 ways out and all are blocked, including reading the session and using the superuser's tools.                                                                                                   |
| Limits with teeth             | The hub watches each driver's memory, processor use and message rate, stops one that goes over, and after three times holds it until a superuser releases it.                                                                       |
| The device is the truth       | A write counts only when the device reads it back. The hub reports what the device holds, not what was asked for.                                                                                                                   |
| Failures stay small           | A driver that crashes, lies, floods or runs out of memory is logged and restarted. Everything else keeps working.                                                                                                                   |

## Run it

**On a Mac**, download
[Skillfully.dmg](https://github.com/wingsixaudio/skillfully/releases/latest/download/Skillfully.dmg), drag
Skillfully to Applications and open it. It starts the hub and opens it in your browser. When there is a newer
version, the hub says so and a superuser presses **Update**. `docs/mac.md` has the rest.

**From the source**, you need [Deno](https://deno.com) 2.2 or newer. Nothing else is installed.

```sh
deno task starter      # once: fetch the screens and the skill a hub comes with
deno task hub          # then open http://127.0.0.1:8080
deno task hub --lan    # lets a phone on the same network connect
```

The first time, the hub prints a short code. Open the address, enter the code, and you become its first
superuser. Under Screens, give each screen the connections it may use: until you do, a screen reaches nothing.
From the People page you add everyone else: add a name, give them a role, and hand them the invitation it
shows.

```sh
deno task test                             # every test
deno task check-plugin starter/one-fader   # what the hub would say about a plugin
deno task downstream                       # the store's own tests of its plugins, against this hub
deno task conformance plugins/sim-switch   # prove a driver keeps the contract
tests/browser/run.sh chromium              # the real-browser test (needs Python and Playwright)
tests/compat/kasa.sh                       # a real Companion module against a pretend plug (needs Node)
```

To add a device, open **Devices** in the admin and choose **Add a device**. A driver that knows how to find
its device on your network offers what it found, so nobody types an address. There are two ways in:

- **From the store.** The hub reads the list published by
  [skillfully-plugins](https://github.com/wingsixaudio/skillfully-plugins), downloads what you pick, and
  checks it against the store's checksum.
- **From a file.** Many devices have a [Bitfocus Companion](https://bitfocus.io/companion) module that is not
  in the store. Download that module's package (the `.tgz` file Companion itself installs) and choose it.

Either way the page shows what it is before anything is added, then asks for the settings the module itself
declares.

A device starts with no access to your network. When it tries to reach something, the page asks you first, in
plain words, the way a phone asks before an app uses the camera. Something from the store may come with a few
of those answers already given, such as "the address you type in". It also starts out listening: the hub
watches it and sends it nothing until you switch it to Act.

The same thing from a command line, for a hub with no screen:
`deno task add-module module.tgz --set
host=192.168.1.50`, then restart the hub.

The store signs its list, and the hub checks the signature before it believes any of it. When a device asks to
reach something, the page also shows what the store's reviewers say about it, if they have said anything. That
is advice. You still decide.

When the store has a newer version of a device you added from it, its card says so and offers **Update**. The
device keeps its name, settings, mode and everything you allowed.

Skills are added the same way, from the store or a file, under **Skills**. The page shows a skill's whole text
first.

So are screens, under **Screens**. Before one is kept the page shows what it can ever use, and the same page
is where you choose what it gets: its devices, which of your roles get each thing it offers, and whether to
make a role it suggests. It gets only what you choose there. With nothing chosen, only a superuser can open
it. When the store has a newer version of a screen or a skill, Home says so. The page shows what the newer one
could do that yours cannot before it takes its place, and whoever has the screen open is shown the new one by
itself. Removing a screen takes away its devices and what roles allowed on it, and keeps the documents people
saved with it. The screens a hub comes with are listed with the rest and work the same way. A newer hub brings
newer ones with it, and one that could do more than yours waits for your yes like any other.

`deno task hub --no-store` runs a hub that never looks at the store. `--store=<address>` points it at another
one, and `--store-key=<that store's public key>` says who signs its list. Without a key, a store's list is
nobody's word: you can add from it, and each thing asks you before it reaches anything.

The first run downloads one library (the JSON Schema validator). After that it runs offline.

### Config as text

What a superuser decides about each device is also written to `data/config/devices/<id>.json`: whether people
can control it, its settings, and what it may reach. The files are meant to be read, compared and edited, by a
person or an agent. Their shape is `contract/v1/config.device.schema.json`. No secret is ever written to one.

Editing a file is a proposal. Open **Hub** in the admin to see what your edit would change. **Apply** does the
changes that hand out nothing. A change that hands out power, such as letting people control a device or
letting it reach something, waits there for a superuser's yes, one by one. A hub can be made trusting, for an
hour or always, and then Apply does everything the files say.

Not from a file yet: adding a device, renaming one, changing its version, and anything about screens, roles or
people.

## Layout

```
apps/          What a team installs: the Mac app that starts the hub and keeps it running
capabilities/  What each kind of device is, as data
contract/      The contract: schemas (v1/), types, validators, and a plain-language guide
core/          The hub. Its own pages are ordinary files in core/web/
launcher/      The small fixed part that starts a hub and is not itself updated
runtimes/      What can run a driver: an ordinary program, or a Companion module
plugins/       The simulated devices. A plugin under development can be put here: one folder, with a plugin.json
starter.json   What a new hub comes with: screens and skills from the store, each by its package's checksum,
               and the change to the store their tests are taken from
starter/       Those packages, fetched by `deno task starter`. Not kept in this repository
sdk/           An optional helper for drivers written for Deno
themes/        Other colors for the hub, as data. One file each
tools/         What packs, signs and measures a release
mod.ts         What a tool outside this repository may import
testkit/       What a plugin's own tests are written with, here or in the store: a hub, people, a phone, a
               pretend model, and a real browser
conformance/   The conformance test for drivers
tests/         The test suite, with stand-in screens and misbehaving test plugins
docs/          Architecture, decisions and what is still open
```

To add something, read `CONTRIBUTING.md`. To see how it fits together, read `docs/architecture.md`.

## Warnings

- **There is no HTTPS yet.** Sign-in travels over the network unprotected. Run it on a network you trust, not
  on shared or guest Wi-Fi.
- **The conformance test writes to the device it tests.** It puts the values back, but never run it against
  equipment that is in use.
- **Memory and processor limits are checked a few times a second, not enforced by the operating system.** A
  driver can go over for a moment before it is stopped. On Windows they are not enforced, and the log says so.
- **The Mac app is not signed with an Apple developer account yet.** The first time it is opened, the Mac has
  to be told to open it anyway. `docs/mac.md` says how.
- **Windows is the least proven.** The tests pass on Linux, macOS and Windows on GitHub's machines. There is
  no Windows app yet, and nobody has run a hub on a real Windows computer.
- **Most of what a driver does has not met a real device.** See the top of this page.

## Not built yet

HTTPS, screens from the store, a Windows app, an Apple-signed Mac app, a board's EQ and dynamics in words
every board shares, and record and replay of driver traffic. `docs/decisions.md` ends with what is open.

## License

Skillfully is licensed under the [Apache License, Version 2.0](LICENSE). You may use it, change it and share
it, including commercially, under that license's terms. The name Skillfully and its logo are not covered by
the license.

The hub's typefaces are [Geist and Geist Mono](https://github.com/vercel/geist-font), by Vercel in
collaboration with basement.studio, and the letters of its name in
[Nunito](https://github.com/googlefonts/nunito), by the Nunito Project Authors. Their files in
`core/web/fonts/` are under the [SIL Open Font License 1.1](core/web/fonts/OFL.txt), not the Apache License.
