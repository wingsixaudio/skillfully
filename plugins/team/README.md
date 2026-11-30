# Team

A screen for keeping how a channel sounds, and putting it back.

A **profile** is the settings of one input of a board, read from the board and kept by the hub. It can be put
back on the input it came from or on any other, so a guitar's sound read on channel 12 this week can go on
channel 9 next week.

- **Reading** takes whatever the board reports for that input: its mute, fader, sends and preamp, and every
  setting of the board's own, in the groups the board puts them in. You choose which groups to keep. Reading
  changes nothing on the board.
- **One setting at a time.** Any single setting a profile holds can be unchecked. It is still kept and shown,
  and is not put back.
- **Preview.** Before anything is sent, the screen shows each setting that would change, what it is now and
  what it would become, which cannot be set and why, and which the board says need care, such as phantom
  power. This works on a board that is read-only, which is the way to try a profile against a real board.
- **Apply** sends what the preview showed, as one act in the hub's log.
- **Undo** puts back what those settings were before.

The screen does not know what any setting means. It shows them under the names the board gives them.

## How a profile is written

A profile is one document. Its name starts with `profile-`.

| Field      | What it holds                                                                           |
| ---------- | --------------------------------------------------------------------------------------- |
| `kind`     | Always `profile`.                                                                       |
| `name`     | What people call it.                                                                    |
| `part`     | What it is for, such as "Electric guitar". Optional.                                    |
| `person`   | Whose it is. Optional.                                                                  |
| `device`   | The id of the board it was read from.                                                   |
| `versions` | What was read, newest first, five at most. The first is the one in use.                 |
| `undo`     | What the last recall changed and what each value was before. Removed once it is undone. |

A version has `at` (when), `by` (who, as an ID), `from` (the input), an optional `label`, `values` and
`left_out`. In `values` each setting is under its name without the input: `mute`, `fader`, `bus/3/level`,
`preamp/gain`, `own/eq/1g`. A setting whose name starts with `own/` is one of the board's own and its value is
text, exactly as the board wrote it. `left_out` lists the settings that are kept and not put back.

A profile holds only what a board reported. Do not write a setting into one that the board does not have.
