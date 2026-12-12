# Skillfully

A small hub that everything else plugs into. Devices, screens and agent skills are all plugins, and every
change goes into one log.

The first use is a band or production team: each person sets their own ear mix from a phone. Nothing in the
hub is written for that use. A soundboard is one definition file, a switch is another, and the ear-mix screen
is a plugin that happens to be the home screen for musicians.

This repository holds the foundation. **Nothing here talks to a real device yet**: it runs against a simulated
soundboard and a simulated switch.

## What is here

|                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Capabilities** (`capabilities/`)                                            | What a soundboard is, what a switch is and what a plan is, as data. Adding a kind of device is adding a file.                                                                                                                                                                                                                                                                                                                                                              |
| **Drivers** (`plugins/sim-console`, `plugins/sim-switch`, `plugins/sim-plan`) | Each runs as its own process, limited to the addresses a superuser allowed it. Its manifest only asks.                                                                                                                                                                                                                                                                                                                                                                     |
| **A screen** (`plugins/one-fader`)                                            | One ear-mix fader. A web page in a sandbox that can reach the hub only by asking, and only for what the person using it was granted.                                                                                                                                                                                                                                                                                                                                       |
| **Canvas** (`plugins/canvas`)                                                 | Screens put together from JSON: buttons, switches, sliders and readouts on a grid, each tied to any device. A person or an agent can write one.                                                                                                                                                                                                                                                                                                                            |
| **Ask** (`plugins/ask`)                                                       | A screen for talking to the hub's agent, and having it do things after a yes. It opens beside whatever screen you are on. Who may is a role's to give. It never reaches past the person asking.                                                                                                                                                                                                                                                                            |
| **A skill** (`plugins/explain-a-change`)                                      | Instructions that teach an agent to answer "why did that change?" from the log.                                                                                                                                                                                                                                                                                                                                                                                            |
| **The agent** (`core/agent.ts`, `core/engine.ts`)                             | Someone on the team who is not a person: an account with roles like anyone's, and a key that is kept and never shown. Asked something, it looks. Its model is asked through Anthropic's Messages API or through Chat Completions, which OpenAI and many others use. A hub can have several: one is the default, and a superuser can give a person a different one, with its own key and model. Whichever answers, a person is shown only what they may see for themselves. |
| **Automations** (`core/automations/`)                                         | Rules the hub runs by itself: when something happens, if conditions hold, do a list of steps. Each is JSON that is checked before it runs, approved by a superuser, and shown as a sentence.                                                                                                                                                                                                                                                                               |
| **The hub** (`core/`)                                                         | Plugin processes, the write queue, people and sign-in, roles, and the log. It names no capability.                                                                                                                                                                                                                                                                                                                                                                         |
| **The contract** (`contract/`)                                                | Every manifest and message as JSON Schema, with a plain-language guide.                                                                                                                                                                                                                                                                                                                                                                                                    |
| **The conformance test** (`conformance/`)                                     | Proves any driver of any capability keeps the contract.                                                                                                                                                                                                                                                                                                                                                                                                                    |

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
Skillfully to Applications and open it. It starts the hub, opens it in your browser and keeps it up to date.
`docs/mac.md` has the rest.

**From the source**, you need [Deno](https://deno.com) 2.2 or newer. Nothing else is installed.

```sh
deno task hub          # then open http://127.0.0.1:8080
deno task hub --lan    # lets a phone on the same network connect
```

The first time, the hub prints a short code. Open the address, enter the code, and you become its first
superuser. Under Screens, give each screen the connections it may use: until you do, a screen reaches nothing.
From the People page you add everyone else: add a name, give them a role, and hand them the invitation it
shows.

```sh
deno task test                             # every test
deno task check-plugin plugins/one-fader   # what the hub would say about a plugin
deno task conformance plugins/sim-switch   # prove a driver keeps the contract
tests/browser/run.sh chromium              # the real-browser test (needs Python and Playwright)
tests/compat/kasa.sh                       # a real Companion module against a pretend plug (needs Node)
```

To add a device, open **Devices** in the admin and choose **Add a device**. There are two ways in:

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
runtimes/      What can run a driver: an ordinary program, or a Companion module
plugins/       Drivers, screens and skills. One folder each, with a plugin.json
sdk/           An optional helper for drivers written for Deno
themes/        Other colors for the hub, as data. One file each
mod.ts         The only file a tool outside this repository may import
conformance/   The conformance test for drivers
tests/         The test suite, with misbehaving test plugins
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
- **Run on Linux and on a Mac so far.** Windows very likely does not work yet.

## Not built yet

The team roster and saved mixes, HTTPS, record and replay of driver traffic, and meters on a screen. See
`docs/architecture.md` and `docs/decisions.md`.

## License

Skillfully is licensed under the [Apache License, Version 2.0](LICENSE). You may use it, change it and share
it, including commercially, under that license's terms. The name Skillfully and its logo are not covered by
the license.

The hub's typefaces are [Geist and Geist Mono](https://github.com/vercel/geist-font), by Vercel in
collaboration with basement.studio, and the letters of its name in
[Nunito](https://github.com/googlefonts/nunito), by the Nunito Project Authors. Their files in
`core/web/fonts/` are under the [SIL Open Font License 1.1](core/web/fonts/OFL.txt), not the Apache License.
