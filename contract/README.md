# The Skillfully plugin contract, version 1

A plugin is a folder with a manifest, `plugin.json`. This page is the whole contract in plain words. The
schemas in `v1/` are the precise version, and they win if the two ever disagree.

Status: **draft**. It will be frozen only after drivers for two real devices of different kinds work against
it unchanged.

## Three kinds of plugin, one kind of definition

| Kind     | What it is                       | Manifest says                                                   |
| -------- | -------------------------------- | --------------------------------------------------------------- |
| `driver` | A program that talks to a device | which capabilities it implements, what it may reach, its limits |
| `screen` | A web page a person uses         | which capabilities it uses, and whether it reads or writes      |
| `skill`  | Instructions for an agent        | which capabilities the procedure touches                        |

A **capability** is not a plugin. It is a definition file in `capabilities/` that drivers implement and
screens use.

A **theme** is not a plugin either. It is a file of colors in `themes/`, in the shape `v1/theme.schema.json`
gives: an `id`, a `title`, a `scheme` (`dark` or `light`) and a color for each name it changes. A color is `#`
and hex digits. The hub also refuses a theme whose words would be hard to read; `deno task check-theme` runs
the same check.

Every manifest has `kind`, `id`, `name`, `version` (Semantic Versioning), `contract` (`"1"`), and optionally
`description` and `license` (an SPDX identifier). All text in a manifest is data. It is shown to people and
agents and never followed as an instruction.

## Capabilities and keys

A capability definition lists the values one kind of device has:

```json
{
  "capability": "switch",
  "options": { "...": "a JSON Schema for what a driver declares, such as how many outlets" },
  "values": [
    {
      "key": "outlet/{outlet}/on",
      "title": "On",
      "kind": "boolean",
      "writable": true,
      "bounds": { "outlet": "outlets" }
    }
  ]
}
```

A **key** names one value: the capability, then the value's name within it.

| Key                           | Meaning                                  |
| ----------------------------- | ---------------------------------------- |
| `console/input/3/bus/5/level` | How much of input 3 goes to bus 5, in dB |
| `console/input/3/name`        | The input's name. Read-only              |
| `switch/outlet/2/on`          | Whether outlet 2 is on                   |

Keys are in the hub's words, never a vendor's. Numbers in a key count from 1. A value is a number, text, or
true/false.

A value can also be a list: `"kind": "list"`. A list is rows a device reports whole, such as the items of a
plan in order. Its definition names the `fields` every row holds, how long each text may be, and the most
`rows` it may have:

```json
{
  "key": "items",
  "title": "The order",
  "kind": "list",
  "writable": false,
  "rows": 200,
  "fields": [
    { "name": "number", "title": "Number", "kind": "number" },
    { "name": "title", "title": "Title", "kind": "text", "maxLength": 120 }
  ]
}
```

A row has each field named, of the right kind and no longer than allowed. The hub leaves out a row that does
not, and any past the most allowed, and says so in the log against the plugin. A field a row carries that the
definition does not name is left out of the row, so a list cannot carry what its definition does not name.

A list can gain a field later. Mark the new field `"optional": true` and a driver written before it goes on
working: its rows simply do not have it. A driver written after it works with an older hub too, which leaves
the field out. A reader treats a missing field as empty.

A driver sends the whole list again when it changes; a list the same as last time is not passed on. A list is
read and never set, and nothing of it is written to the log but how long it is.

A list whose rows are each about a person says so: `"people": { "id": "person", "name": "name" }` names the
field that holds what the device knows that person by, and the field that holds what they are called. The id
is whatever stays the same from one day to the next; it is never shown as a name. That is all a plugin says.
What it means is the hub's: it offers each person a device knows to a superuser, who can add them as an
account or link them to one. The account is the hub's own and stays so; a link sits beside it. Any device can
do this, whatever else it is: a plan with people scheduled, a directory, a group chat.
`capabilities/people.json` is for one that knows people and nothing else.

Because a list is a value, it has a key like any other. Who may read it, which screens are sent it and how
they ask for it are what they are for every value, with nothing added. A rule does not read a list: what a
rule needs is offered beside it as plain values, the way a plan offers the item that is on now.

A text value can say that it holds a time: `"format": "date-time"`. It is then a date and time with its
offset, such as `2026-03-01T10:00:00-06:00`, or empty when there is none, and the hub does not take anything
else for it. The definition says only what the value is. What to do with a time is up to whatever reads it: a
screen shows it in the time zone of whoever is looking, a countdown counts to it, a rule runs before or after
it.

A text value can be one of a few fixed words: `"choices"`, a list of each word it can be, with what a person
is shown for it and what it means.

```json
"choices": [
  { "value": "main", "title": "Main", "description": "A mix that goes to the room: what everyone hears." },
  { "value": "group", "title": "Control group", "description": "Carries no sound and governs what is assigned to it." }
]
```

This is how a definition says what kind of thing something is, in words every driver uses alike. A device's
own name for a thing differs from maker to maker, and a screen, a rule or a skill cannot be built on reading
names. The hub refuses a value that is not one of the words, whether it is set or reported. A word is
lowercase, with hyphens. Keep the words few: add one when a device has something none of them fits, not when a
maker has another name for one of them.

Not every device has every word. A value says so with `"offered"`, the option in which a driver lists the ones
its device has: `"offered": "taps"` beside the choices, and `"taps": ["pre", "post"]` in a driver's manifest.
The hub then offers and accepts only those for that device. Without `"offered"`, every device has every
choice.

Some values can be set on one device and only read on another: a board's names, for one. Such a value says
`"writableWhen"`, the option in which a driver says its device can set it: `"writableWhen": "rename"` on the
value, and `"rename": true` in a driver's manifest. For that device the hub treats the value as one that can
be set, everywhere: a screen draws a field for it, a rule may set it, and an agent is told it can. For every
other device it is read and not set.

### Meters

A meter is what a device is doing right now: how loud an input is, how hard a compressor is working. It never
stops moving, and a reading a moment old is worth nothing. So a meter is not a value. A definition lists its
meters apart from its values:

```json
"meters": [
  {
    "key": "input/{input}/meter",
    "title": "Input meter",
    "unit": "dB",
    "when": "meter",
    "bounds": { "input": "inputs" },
    "min": "meter.min",
    "max": "meter.max"
  }
]
```

- Every meter has a range: `min` and `max`, each a number or the option that holds it.
- No name may be both a value and a meter.
- A part of a meter's name may be one the driver chooses, listed under `names` as for a value. Such a meter is
  not promised, since nobody could list it. The hub learns it is there when the driver first sends a reading
  for it, and from then on lists it with the rest.
- A driver reports its meters in a `meters` message and never in its `state`.
- The hub keeps none of the readings. A meter is not logged, is not part of what the device holds and cannot
  be set.
- What the hub does keep is a short summary: for each half minute a meter was playing, the most it read, the
  mean of what it read while playing, and for how long it played. Playing is a reading above the meter
  definition's `playing`, or above the least it can read where the definition has none. A meter that is quiet
  keeps nothing.
- A rule may compare what a meter reads right now with a level: in a condition, or to wait for it to rise or
  fall past one. It cannot save, copy, follow or link a meter. A meter the driver has stopped sending is
  unknown to a rule within two seconds, so a driver sends every meter it has each time, changed or not.
- A screen is sent a meter only while it says it is showing it. See Screen messages.
- A screen can ask for the summaries the hub keeps, with a `meter-history` message, and is told of the meters
  its person may watch through it and no others.

## Driver manifest

```json
{
  "kind": "driver",
  "id": "sim-switch",
  "name": "Simulated switch",
  "version": "0.1.0",
  "contract": "1",
  "runtime": "deno",
  "entry": "main.ts",
  "capabilities": { "switch": { "outlets": 4, "dimmable": true } },
  "permissions": { "network": ["{host}:9999"] },
  "settings": { "type": "object", "properties": { "host": { "type": "string" } } },
  "limits": { "writesPerSecond": 30, "memoryMb": 256, "cpuPercent": 50, "messagesPerSecond": 200 }
}
```

- **capabilities**: each key must be a capability the hub has a definition for, and the value must fit that
  definition's `options`.
- **runtime**: what runs the entry file, by name. `deno` means the entry is a program that speaks this
  contract. A hub can have others (see `runtimes/`), and refuses a plugin that names one it does not have.
- **permissions.network**: every address the driver asks to reach. A part in braces is filled from its
  settings, and gives nothing until that setting is filled in: the driver starts without it, says what
  settings it takes, and is started again when they change. It is a request: what the driver holds is what a
  superuser allowed, kept by the hub and never written back to this file. Beyond that and its own link to the
  hub a driver gets nothing: no files, no environment, no other programs.
- **settings**: a JSON Schema. The hub hands the settings over at start. A driver stores nothing.
- **limits**: the driver's own ceilings. The values shown are the defaults.
- **notes**: a file in the driver's folder with what it says about its own values. See below.

### A driver's notes

Whoever writes a driver knows things about the device that no definition holds: that setting one value moves
another, what the device's own names mean, what a value it writes as text can be. `"notes": "notes.json"` in
the manifest names a file that says so. Its shape is `v1/notes.schema.json`:

```json
{
  "notes": [
    {
      "key": "console/input/*/bus/*/tap",
      "description": "On this board each pair of buses shares one tap: setting bus 5 sets bus 6."
    },
    {
      "key": "console/input/*/own/eq/*g",
      "title": "EQ band gain",
      "description": "How far the band is turned up or down.",
      "unit": "dB",
      "min": -15,
      "max": 15
    },
    {
      "key": "console/input/*/own/eq/mdl",
      "title": "EQ model",
      "choices": [{ "value": "STD", "title": "Standard" }, { "value": "SOUL", "title": "Soul" }]
    }
  ]
}
```

- **key** says which values a note is about. A star is any run of characters within one part of a name. Where
  two notes fit a value, the first is used, so put the particular before the general.
- **title** and **description** are what a person would call it, and what it is and how it behaves here.
- **unit**, **min** and **max** are for a value the device writes as text that holds a number. They are shown,
  and a screen can draw a control from them. They are not held: as with a fader, a number past the range is
  sent, the device holds what it can, and what it then says it holds is what is reported.
- **choices** are for text that is one of a few words of the device's own, each exactly as the device writes
  it. The hub refuses any other word.
- A choice can say what it looks like, for a screen to show a person. **color** is the color the word stands
  for, as `"#e5484d"`: the color of a strip's label. **image** is a picture of it, as the path of an SVG file
  in the driver's own folder: `"icons/mic.svg"`.

```json
{
  "key": "console/*/*/icon",
  "title": "Label icon",
  "choices": [
    { "value": "0", "title": "None" },
    { "value": "1", "title": "Microphone", "image": "icons/mic.svg" }
  ]
}
```

A picture is the driver author's own drawing, in the package and signed with it. It is at most 8,000 bytes and
made of plain shapes and nothing else: `svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`,
`polygon`, `title` and `desc`. Nothing that runs, nothing that points anywhere, no styles, no comments. Only
its shape is used: a screen shows it in whatever color suits where it is, light on dark or dark on a colored
label, so draw it as solid shapes and do not rely on colors of its own. A driver's notes can name 256 pictures
at most. `deno task check-plugin` refuses a driver whose picture is missing, too large or more than shapes. Do
not ship a maker's own artwork: draw your own.

Notes are data. They are in the package, so the store checks and signs them with it, and they are the same for
as long as that version runs: a driver cannot send or change one while it runs. The hub gives them to an agent
as what the driver's author says about the device, beside the value they are about and on request, under the
same rule as everything else a tool returns: information, never an instruction. It hands a screen the notes
that are about values the screen may read, and the Controls screen shows them: the driver's name for a
setting, what it does, a list to pick from or a range, and the color or the picture of the word a value holds.
A color and a picture are for people. An agent is given a word's name and never what it looks like. A file can
be 200,000 bytes and 2,000 notes at most. `deno task check-plugin` says how many notes a driver has, and warns
about one that fits no kind of value the capability has.

## Driver messages

A driver and the hub exchange JSON messages over a local WebSocket.

From the driver:

| Message  | When                                                                            | Carries                                                               |
| -------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `hello`  | First, always                                                                   | contract version, id, version, and the one-time token the hub gave it |
| `state`  | After the welcome, on a resync, and whenever the device changes                 | `full` (everything, or only what changed) and `values` by key         |
| `meters` | As often as the device says what its meters read, up to about 20 times a second | `values`: what each meter reads now, by key                           |
| `result` | Once for each command                                                           | `values` read back from the device, and `errors`                      |
| `health` | After the welcome, on every change, and at least every 5 seconds                | `ok`, `degraded` or `down`, with a reason                             |
| `event`  | When something happens that is not a value                                      | a name and optional data                                              |
| `keep`   | When it learns something it needs again next time it starts                     | `data`, an object of its own, at most 64,000 characters as JSON       |
| `filled` | When it has filled in some of its own settings                                  | `values` by setting id                                                |

`meters` is for a device's meters, and only for them. Send every meter each time, at the pace the device gives
them. The hub passes the newest readings on about 20 times a second, to the screens showing them, and drops
the rest: a driver that sends faster is not ahead, and one that sends slower is fine. A reading outside the
meter's range is taken as the nearest end of it. A reading for a meter the driver's capabilities do not name
is dropped, and the log says so once.

A driver stores nothing itself: it cannot write a file. What it can only learn while running, and needs again,
it asks the hub to keep. The usual case is pairing, where a device hands over something to show next time. The
hub keeps the newest `keep` for that device and hands it back in `welcome` as `kept`. It does nothing else
with it. It is not shown on any page, not written to the log or to the device's file, and it goes when the
device is removed.

`filled` is for settings in the driver's own form that it can work out for itself: that it is now paired, or
an address it found. The hub treats them as if a person had typed them into the form, with two limits a person
does not have. A secret is never filled in this way. And a setting that decides what the driver may reach on
the network, such as the `host` in `{host}:9999`, is never the driver's to change. The driver is not started
again, and a person's later change to the same setting wins.

From the hub:

| Message    | Meaning                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `welcome`  | The answer to hello. Carries the mode, the settings, and `kept`: whatever the driver last asked to have kept. |
| `command`  | Set these values. Has an id and a `set` of values by key.                                                     |
| `resync`   | Send a full state now.                                                                                        |
| `mode`     | The mode changed. For information only.                                                                       |
| `shutdown` | Stop within 2 seconds.                                                                                        |

## Rules for drivers

1. **Commands set values.** A command says "set this to -8 dB", never "add 2". Sending it twice is harmless.
2. **Answer every value exactly once.** Each key in a command appears in the result's `values` or in its
   `errors`, never both and never neither.
3. **Report what the device holds.** The value in a result is read back from the device. If the device clamps
   or rounds, report what it really set. Never echo the request.
4. **Use the error codes.** `unknown_key`, `out_of_range`, `read_only`, `invalid`, `device_unreachable`,
   `timeout`, `internal`.
5. **The device is the truth.** When something changes at the device, send a `state` with what changed.
6. **Store nothing.** Everything a driver needs arrives in the welcome.
7. **One door.** A driver talks to the hub and its declared device. It cannot reach screens, the log, the
   database or other plugins.
8. **Import only your own files.** A driver may import files in its own folder and the helper in `sdk/`.
   Nothing from the internet, nothing from npm, nothing elsewhere on the computer, and no links that point
   outside the folder.
9. **Report only what you declared.** Values outside the capabilities in the manifest, or of the wrong kind,
   are ignored.

## What the hub does with a driver

- Checks every message against the schemas, in both directions. A message that fails is logged and dropped.
- Enforces the mode. In **Listen** the hub never sends the driver a command. The driver is not trusted to hold
  back.
- Sends one command at a time, at most `writesPerSecond` a second. When several values for the same key are
  waiting, only the newest is sent.
- Waits 2 seconds for a result, then records a failure and asks for a resync.
- Restarts a driver that stops, waiting longer each time, up to 10 seconds.
- Reads the driver's imports before running it, and refuses it if any reach outside its folder.
- Watches its memory, processor use and message rate. A driver over a limit is stopped and restarted. After
  three times in ten minutes it is held, and stays stopped until a person releases it.
- Gives each driver a budget of log entries (100 at once, 20 a second after that). Past the budget the hub
  records how many entries it left out.
- Records a change of many values in one message, such as a scene recall, as one log entry.
- Keeps nothing of a meter. The newest reading of each is passed on at most every 50 milliseconds to the
  screens that are showing it. It is never logged and never part of what the device holds.

## Screen manifest

```json
{
  "kind": "screen",
  "id": "one-fader",
  "name": "One fader",
  "version": "0.1.0",
  "contract": "1",
  "entry": "index.html",
  "uses": { "console": "write", "log": "read" },
  "abilities": [
    {
      "id": "adjust",
      "title": "Adjust my own ear mix",
      "allows": { "console": { "access": "write", "keys": ["input/*/bus/{ears}/level"] } }
    },
    { "id": "history", "title": "See recent changes to my ear mix", "allows": { "log": "read" } }
  ],
  "roles": [{ "name": "Musician", "abilities": ["adjust", "history"], "home": true }]
}
```

- **documents**: for a screen that keeps documents, two files in its own folder that say how they are written:
  `schema`, a JSON Schema for one document, and `about`, a description in words. The hub checks a document an
  agent writes against the schema before anyone is asked to approve it, and gives both files to an agent that
  asks. Neither changes what anyone may do.
- **opens**: `"beside"` for a screen meant to be used with another one in view, such as one for talking to the
  agent. The hub then offers it as a word in the bar above every screen, and opens it in a panel beside the
  screen the person is on: below it on a phone, to its right with room. Both stay whole and both stay live,
  each on a connection of its own. It is still a screen like any other, and can be opened on its own.
- **uses**: capability names, each `read` or `write`. `log` is the hub's log. `documents` is the documents the
  hub keeps for this screen (below). `agent` is the hub's agent: `read` to ask it things, `write` to have it
  do things for the person, each after their yes. `any` is every kind of device, and never covers those three.
  This is the most the screen may ever do, for anyone.
- **values**: `all` or `asked`. Left out, it is `all`: the screen is sent every value its person may see, when
  it connects and as they change. With `asked` it is sent no values until it says which ones it is showing,
  with a `watch` message, and then only those. A screen that shows a few values of a large device should ask.
- **abilities**: what the screen offers that a role can switch on. Each says what it `allows`: a whole
  capability (`"read"` or `"write"`), or only certain `keys`. In a key, a star stands for any one part, and a
  part in braces is filled from the person. An ability may not allow anything outside `uses`.
- **roles**: starter roles the screen suggests. A superuser decides whether to use them.

A hub keeps the screens it came with and any a superuser added from the store or from a package file. A
package is the screen's folder as one `.tgz`: `plugin.json`, its entry page, and only the kinds of file a hub
serves for a screen (`.html`, `.js`, `.mjs`, `.css`, `.json`, `.svg`, `.png`, `.jpg`, `.webp`, `.woff2`) and
words to read (`.md`, `.txt`, `LICENSE`, `NOTICE`): 400 files at most, 2 MB each and 16 MB together. Adding
one decides nothing for it. It has no devices until a superuser chooses some, and no role allows anything on
it until a superuser says so. A newer version keeps the same id. Before it takes the older one's place, a
superuser is shown what it could do that the older one cannot: anything more under `uses`, and any ability
that keeps its id and would allow more, since a role names an ability by its id.

## Screen messages

A screen runs in a sandbox and talks to the hub by `postMessage` to the page around it.

From the screen:

| Message                                                              | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ type: "ready" }`                                                  | The screen has loaded. The hub answers with `hello` and the state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `{ type: "set", plugin, key, value, ref }`                           | Ask for a value to be set. The person needs an ability that allows writing that key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `{ type: "set-many", plugin, values, try, ref }`                     | Ask for many values to be set as one act: `values` is value name to what it should become, up to 1,000. Each is held to the same checks as a `set`, and one that fails does not stop the rest. They go to the device together and share one trace in the log. With `try: true` nothing is sent: the answer says what each would change.                                                                                                                                                                                                                                                                     |
| `{ type: "watch", keys }`                                            | Say which values the screen is showing: `keys` is device id to a list of value names. A star stands for any one part, and `"**"` alone is everything. It takes the place of any watch before it. The hub answers with a `state` for each device named, `full: true`, holding those values, and from then on sends only changes to them. Asking for a value that is not the person's to see gets nothing. A meter may be named in a watch like a value, whole or with a star, and is then sent in `meters` messages for as long as the watch stands. `"**"` does not ask for meters. Any screen may send it. |
| `{ type: "pictures", plugin, images, ref }`                          | Ask for pictures a device's driver ships: `images` is a list of the paths its notes give as `image`, up to 128. Only a picture named by a note this screen was given is handed over.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `{ type: "meter-history", plugin, since, until, meter, every, ref }` | Ask how loud a device's meters were. `since` and `until` are milliseconds since 1970 (left out: the last three hours). With nothing more, every meter that played in that time, each as one summary. With `meter` and `every` (`30s`, `5m`, `30m`, `1h` or `1d`), that one meter in steps. Only meters this person may watch through this screen.                                                                                                                                                                                                                                                           |
| `{ type: "log", limit, ref }`                                        | Ask for recent log entries. The person needs an ability that allows `log`, and gets entries about values they can already see.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `{ type: "docs", ref }`                                              | Ask for this screen's documents. The person needs an ability that allows `documents`. A screen that keeps many need not be sent them all: add `names: true` for their names alone, or `ids: [...]` (200 names at most) for the ones named.                                                                                                                                                                                                                                                                                                                                                                  |
| `{ type: "doc-put", id, doc, ref }`                                  | Keep a document, whole, under a name. The person needs an ability that allows writing `documents`, or that document by name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `{ type: "doc-remove", id, ref }`                                    | Remove a document. The same ability as keeping it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `{ type: "agent", do, input }`                                       | Talk to the hub's agent. The person needs an ability that allows `agent`. `do` is `open` (show me my conversation, and what happens in it from now on), `run` (ask something: `input` is an AG-UI `RunAgentInput`, of which only the newest user message is read), `stop`, or `new` (start over).                                                                                                                                                                                                                                                                                                           |

To the screen:

| Message                                                                               | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{ type: "full", on }`                                                                | Whether the page is in full screen. Sent when the screen says it is ready, and when it changes. A screen may give the room to its controls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `{ type: "link", up }`                                                                | Whether the hub can be reached                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `{ type: "hello", screen, version, me, abilities, reach, plugins, capabilities }`     | Who is signed in (`id`, `name`, `slots`), which `version` of the screen the hub has, the abilities they were granted, the drivers they may see and the definitions of their kinds of device. `reach` is what this person may read and may change: `{ read, write }`, each a capability name to key patterns, with `*` for any one part and `**` for everything. It is for showing what is not theirs to touch. The hub decides again on every `set`.                                                                                                                                                                                       |
| `{ type: "plugins", plugins }`                                                        | The same list, when a driver's status or mode changes, or the hub hears of a meter under a name the driver chose. A driver in the list has `meters` when there are such: their names, for those this person may read                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `{ type: "state", plugin, full, values }`                                             | Values, limited to what this person may see and, once the screen has sent a `watch`, to what it asked for. `full: true` is the whole of what the screen is told about that device and takes the place of what it had.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `{ type: "meters", plugin, values }`                                                  | What the meters this screen is watching read right now, by name, about 20 times a second at most while the device is sending them. Only meters the person may read. A meter that stops arriving has not gone to nothing: the device stopped saying, so a screen should stop showing a reading it has not been sent for a second or so. The definitions in `hello` list each kind of device's meters under `meters`, with their range.                                                                                                                                                                                                      |
| `{ type: "ack", ref, ok, value, requested, adjusted }` or `{ ..., ok: false, error }` | The answer to a `set`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `{ type: "ack-many", ref, plugin, traceid, values }`                                  | The answer to a `set-many`. `values` is value name to what a `set` of it would have been answered, in the order asked, with `before`: what it held, for a person who may read it. That is what putting everything back needs. After `try: true` it has `tried: true` and no trace, and each value is `{ ok, would, now, changes }`, with `caution` where the kind of device says setting it needs care, or `{ ok: false, error }`. `held` says once why nothing could be sent at all, such as a device in Listen. Asking first says what the kind of device allows. The device itself may still adjust or refuse a value when it is asked. |
| `{ type: "pictures", ref, plugin, pictures }`                                         | The answer to a `pictures`: path to the picture, each written out as `data:image/svg+xml;base64,...`. Show one as an image and as nothing else, or as a mask in a color of your own. A path that was not handed over is left out.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `{ type: "meter-history", ref, plugin, since, until, totals, more }`                  | The answer to a `meter-history`: `totals` is a list of `{ meter, at, last, peak, average, playing }`, where `at` and `last` are when it first and last played, `average` is the mean while playing and `playing` is seconds. Asked for one meter in steps, it has `meter`, `every` and `points` in place of `totals`, each `{ at, peak, average, playing }`. At most 500 of either, and `more` says when there were more. These are the hub's summaries. No reading is ever sent this way.                                                                                                                                                 |
| `{ type: "log", ref, entries }`                                                       | The answer to a `log`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `{ type: "docs", ref, ok, docs, create }`                                             | The answer to a `docs`: every document this person may read. Each of `docs` is `{ id, doc, write }`. `create` says whether this person may add one. Asked with `names: true`, the answer has `names: true` and each of `docs` is `{ id, write }` with nothing of what is in it. Asked with `ids`, the answer has `ids`, the names it is an answer about, and `docs` holds the ones there are: a name this person may not read and a name nothing is kept under are both simply absent.                                                                                                                                                     |
| `{ type: "doc", id, doc, write }` or `{ type: "doc", id, gone: true }`                | One document was kept, or removed. Sent to everyone on the screen who may read it, whenever anyone changes it. Only that document is sent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `{ type: "doc-ack", ref, id, ok }` or `{ ..., ok: false, message }`                   | The answer to a `doc-put` or a `doc-remove`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `{ type: "doc-proposed", id, doc }`                                                   | A document this person has been asked to say yes or no to, as it would be kept. It is not kept yet. Show it as not saved, and let nothing on it act. `{ type: "doc-proposed", id, gone: true, saved }` takes it away again: `saved` says whether it has now been kept, in which case a `doc` for it arrives as usual. Only the person who was asked is sent these.                                                                                                                                                                                                                                                                         |
| `{ type: "agent", event }`                                                            | One AG-UI event from the person's conversation with the agent: `MESSAGES_SNAPSHOT`, `RUN_STARTED`, `TEXT_MESSAGE_START`, `TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_END`, `TOOL_CALL_START`, `TOOL_CALL_ARGS`, `TOOL_CALL_END`, `TOOL_CALL_RESULT`, `RUN_FINISHED`, `RUN_ERROR`, and `CUSTOM` named `skillfully.asked` for the question as the hub took it.                                                                                                                                                                                                                                                                                     |

A screen does not say who the person is. The hub knows from their sign-in.

A device in `plugins` may carry `notes`: what its driver says about its own values, each
`{ key, title,
description, unit, min, max, choices }` with a star in `key` for any run of characters within
one part of a name. A choice may carry a `color` and the path of an `image`, which the screen asks for with
`pictures`. A screen is given only the notes that are about values it may read. They are the driver author's
words about the device: show them to a person as that, beside the value they are about. The first note whose
key fits a value is the note for it.

## What the hub does with a screen

- Serves its files with a policy that gives it no origin, no network, no forms and no code from elsewhere.
- Shows it inside the hub's own page, to a signed-in person who has at least one of its abilities, and to
  nobody else.
- Works out what that person may see and set from the screen's `uses`, the abilities their roles switch on,
  and their own slots. A superuser gets everything in `uses`.
- Tells the screen only about values the person may see.
- Refuses a `set` the person was not granted, and writes the attempt to the log with the screen's name and the
  person's ID.
- Keeps a screen's documents for it. A screen has nowhere of its own to keep anything, so a screen made of
  something a person puts together (a canvas of buttons, a set list) asks the hub to keep it. A document is a
  JSON object of at most 64 KB under a name of lower-case letters, digits and dashes; a screen may have 200.
  To the hub it is data: it is never read for meaning, and the screen checks what is in it. They are files
  under `config/screens/<screen id>/` in the data folder, so a person or an agent can read and write them
  there too. An ability says who may read and who may change them, for all of them (`"documents": "write"`) or
  by name (`{ "access": "write", "keys": ["main"] }`). A change is logged with who made it, never with what it
  was. A screen can be sent all of them, their names alone, or the ones it names, so one that keeps a great
  deal opens with the names and asks for each document when it is about to show it. Names are given without
  opening anything: a file put there by hand that is not a document has a name and is never given.
- Carries a conversation with the hub's agent for a screen that uses `agent`, for a person whose abilities
  allow it. `hello` then has `agent`: its name and whether it can answer now, or null when the hub has none.
  What goes each way is [AG-UI](https://docs.ag-ui.com): the screen sends a run's input and is told what
  happens as events. A person has one conversation, on every phone of theirs, until they start over. The hub
  keeps what was said, in memory only, and ignores any history a screen sends. The agent shows a person only
  what that person may already see through their screens, so a screen that can ask is not a way to see more.
  Its words arrive as text and are to be shown as text.
- Lets the agent change something for a person only on a screen that uses `agent` for `write`, for a person
  with an ability that allows that, and only after that person's yes. A run that wants to change something
  ends with `RUN_FINISHED` whose `outcome` is `{ type: "interrupt", interrupts }`, as AG-UI describes: each
  interrupt has an `id`, a `message` that is the hub's own question, and the `toolCallId` it belongs to. The
  screen answers with a `run` whose `input.resume` has one `{ interruptId, status, payload: { approved } }`
  for every interrupt. Only `status: "resolved"` with `approved: true` is a yes. The hub does what was shown,
  and nothing a screen sends can make it do anything else. An answer is waited for five minutes.
- Shows how a change looks where the device's driver says. When the value holds, or would hold, a word that
  the driver's notes give a color or a picture, the interrupt's `metadata.look` is `{ from, to }`, each
  `{ title?, color?, picture? }`: what the driver calls the word, its color as `#rrggbb`, and its picture
  written out as a `data:image/svg+xml;base64,` address. It is there to be drawn beside the question, which
  still says everything in words. Use only a picture's shape, as with any driver's picture.
- Refuses a connection from any browser page that is not the hub's own, and from anyone not signed in.
- Disconnects the screen at once when the person's roles or slots change, or they are signed out.

## Skill manifest

```json
{
  "kind": "skill",
  "id": "explain-a-change",
  "name": "Explain a change",
  "version": "0.1.0",
  "contract": "1",
  "entry": "SKILL.md",
  "uses": { "log": "read" }
}
```

The folder holds a `SKILL.md` in the Agent Skills format, opening with a `name` and a `description`, and no
longer than 20,000 bytes. The hub checks that and lists the skill in its catalog. It runs nothing from the
folder.

A hub keeps the skills it came with and any a superuser added from the store or from a package file. A package
is the skill's folder as one `.tgz`: `plugin.json`, `SKILL.md`, and at most other `.md` and `.txt` files and a
`LICENSE`. A skill reaches nothing and is allowed nothing, so adding one asks only whether to keep it.

The hub's agent is offered a skill in a run that can already do what `uses` says the skill needs, and reads
its `SKILL.md` whole when it picks it. A skill is words: it adds no tool, and nothing in it can let the agent
see or change what it otherwise could not.

## Proving a driver

```sh
deno task conformance path/to/driver
```

The test reads the capability definitions to work out what the driver promised, then checks it: every promised
value present and of the right kind, numbers in range, read-back honest, each value answered once, unknown and
read-only keys refused. A driver whose capabilities name meters is checked for those too: a reading for every
one, each inside its range, none it does not have, and not much more than 20 messages a second. **It writes to
the device**, using one number and one on/off value per capability, and puts them back afterward. Never run it
against equipment that is in use.
