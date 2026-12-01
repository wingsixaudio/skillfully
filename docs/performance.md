# How the hub holds up under load

What was measured, what it showed, what was changed, and what is still true. Measured on a two-core Linux
machine with the hub in one process and the load coming from another. Every number here can be had again with
`deno task bench`.

## How to measure

```sh
deno task bench                                  # every scenario, against the 2,960-value simulated board
deno task bench --big -- connect faders          # against a 33,024-value board: 256 inputs into 64 buses
deno run -A tools/bench/micro.ts                 # what single steps cost
```

| Scenario     | What it does                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `connect`    | One Controls phone connects, then fifty at once, then one musician                              |
| `tap`        | One change after a quiet moment, sixty times: a button pressed, or a fader first touched        |
| `roundtrip`  | 1,500 changes, each sent when the one before is answered                                        |
| `faders`     | Sixteen musicians each moving their own fader 30 times a second for ten seconds, fifty watching |
| `faders+log` | The same, with each musician's screen asking for the recent log as the ear-mix screen does      |
| `docs`       | Twenty phones on Canvas, forty canvases kept, one more saved                                    |
| `admin`      | The admin page's own request for everything                                                     |

The hub reports, once a second, the longest its own loop was held up. That is the number that says whether
everyone else was kept waiting.

## What it showed, and what changed

| What a person feels                                     | At first       | Now         |
| ------------------------------------------------------- | -------------- | ----------- |
| A press after a quiet moment, until the device has it   | 21 ms          | 1.6 ms      |
| Sixteen faders moving, the slowest 1 in 20 changes      | 99 ms          | 37 ms       |
| The same, the slowest 1 in 100                          | 131 ms         | 58 ms       |
| Changes dropped because a newer one overtook them       | 1,474 of 4,711 | 70 of 4,720 |
| How often a watcher's screen is brought up to date      | 22 a second    | 30 a second |
| The hub's loop held up while sixteen faders move        | 80 ms          | 4 ms        |
| Log entries written while they move, for ten seconds    | about 9,200    | 64          |
| Fifty phones connecting at once, small board            | 197 ms         | 50 ms       |
| Fifty phones connecting at once, 33,024-value board     | 3.1 s          | 0.7 s       |
| A Canvas phone showing eight faders, 33,024-value board | 1.1 MB sent    | 2.3 kB sent |
| A musician on the ear-mix screen, same board            | 20 kB sent     | 1.3 kB sent |
| The hub's loop held up while they connect, large board  | 1.7 s          | 39 ms       |
| A musician connecting, large board                      | 58 ms          | 25 ms       |

The rows from "Sixteen faders" to "held up" are `faders+log`, which is what a room of musicians really does.

Seven changes did that:

1. **The newest of the log is answered from memory.** Every screen that shows what just happened asks for the
   recent log after every change. Each ask read a thousand rows from the database and unpacked them. With
   sixteen musicians that was the most expensive thing the hub did. The newest thousand entries are now also
   kept in memory, and that question never touches the database.
2. **Entries that belong together are written together.** Each entry was its own trip to the disk. Everything
   sent to a device in one go, and everything it answers in one go, is now one trip. Nothing about how safely
   an entry is kept has changed.
3. **The first change after a quiet moment goes at once.** A device is sent commands no faster than it said it
   can take them, thirty a second unless it says otherwise. That was done with a tick, so a press waited for
   the next tick even with nothing ahead of it. Now it goes at once and the pacing starts from it.
4. **People who may read the same things are told once.** What a phone is told was worked out and put into
   words separately for every phone. Fifty people with the same role now share one working-out. The whole of
   what a device holds, as sent to a phone that connects, is kept until the device changes.
5. **Checking whether a value is someone's to read makes nothing it does not need.** It is asked for every
   value, for every phone, on every change.

6. **A value on the move is written as where it started and where it came to rest.** A fader being dragged was
   sixty log entries a second. It is now its first step, written at once, and one closing entry when it has
   been still for half a second. `docs/decisions.md` says exactly what is and is not folded. Every step still
   reaches every phone: this is only about what is written down.

7. **A screen says which values it is showing.** A phone was sent every value its person may see. A screen can
   now say `"values": "asked"` in its manifest and send a `watch` with what it is showing, and is sent those
   and nothing else. Canvas and the ear-mix screen do. Controls does not: it is the screen for seeing
   everything. This is only what the hub passes on. The device still tells the hub everything.

Saving a document also told every phone on the screen about every document the screen keeps. It now tells them
about the one that changed (`doc`, see the contract).

Opening a screen that keeps documents sent it all of them. A screen can now ask for the names alone and then
for the documents it is about to show (`docs` with `names` or `ids`, see the contract). The names are read
from the folder's listing, with no file opened.

## Automations

The rules engine listens to every change on every device, so it must cost a change almost nothing. It looks up
which rules read the value that changed, and only those rules look at it.

| With 500 rules switched on                                     | Each change takes |
| -------------------------------------------------------------- | ----------------- |
| A value no rule reads                                          | 0.3 µs            |
| A value one rule reads, where the rule looks and does not fire | 0.7 µs            |
| Approving, switching or removing one rule                      | 3 ms              |

Measured by `tests/automations_test.ts`, which fails if a change costs more than 50 µs. Each rule is settled
once, when it is approved or when what it could name changes, and never while values are moving.

## The agent, looking

The agent answers questions by looking through what the hub holds, inside the hub's own process. Measured on a
33,024-value board with `deno run -A tools/bench/agent.ts`. "Held" is the longest everything else on the hub
was kept waiting.

| What it does                                   | Held, before | Held, now | Takes  |
| ---------------------------------------------- | ------------ | --------- | ------ |
| List the devices and what each holds           | 40 ms        | 7 ms      | 9 ms   |
| Search a device's values by words              | 74 ms        | 8 ms      | 22 ms  |
| Read every value of one kind, by a star        | 17 ms        | 8 ms      | 30 ms  |
| Read two values by name                        | under 0.1 ms | the same  | 0.1 ms |
| Read the log, going back five thousand entries | 10 ms        | 5 ms      | 28 ms  |

Before, each went through everything in one go. Now what kind of value each name is gets worked out once and
kept, which screens reach a device is worked out once for each look and not once for each value, and whatever
goes through a lot stops every few thousandths of a second to let everything else have a turn. It takes a
little longer and holds nothing up. The model's own thinking is seconds and happens somewhere else, so none of
this is what a person waits for.

## What is still true

These are not fixed. They are in the order they would bite.

- **Controls is sent everything.** A technician's phone on Controls with a 33,024-value board is still sent
  1.1 MB when it connects. It shows a hundred and fifty rows and a search box. Sending it only what matches
  the search would need the hub to do the searching.
- **Every role change reconnects every phone.** It is simple and it is right: nobody keeps reach they no
  longer have. With a large board and many phones it is a burst of work, 0.7 s for fifty.
- **A device's whole state has to fit in one 8 MB message.** That is roughly 190,000 values.
- **Each device's memory and processor use is read by starting a small program, four times a second.** It is
  under 1% of the hub's time with two devices and grows with the number of devices. Twenty would be worth
  reading together.
- **The log has no end.** It used to grow by 2.5 MB for every minute one musician spent moving a fader. A move
  is now about 2 kB however long it lasts, so the log grows by what people do and not by how long a thumb is
  down. It is still never trimmed. A new file each month would give it an end, and is not done.
- **One hub is one process on one computer.** There is no second hub to take over. For one venue that is the
  right size. It does mean the hub's computer is the thing to keep healthy.

## Not measured

- A real board. Every number here has a simulated one that answers at once.
- Real phones on real wifi. The load came from the same computer.
- More than two devices at once, or any Companion module under load.
- A small computer such as a Raspberry Pi. Disk writes there are slower, which is what change 2 is for.
- More than 66 phones.
- The agent against a real model, beyond one try. The first real question found a fault no pretend model had:
  a model that thinks before it speaks sends its thinking as a block of its own, and it was sent back empty.
  That is fixed and tested. How long a real answer takes, and what it costs, is still not known.
