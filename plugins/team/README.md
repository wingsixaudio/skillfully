# Team

A screen for the people of a team, the parts they play, and how each of their channels sounds.

- **Parts** are a tree: Guitars, and inside it Electric, Acoustic and Bass.
- **People** are whoever is ever on the team.
- A **profile** is a save slot under a person, tagged with a part: "White Schecter" is one person's, tagged
  Electric. It holds the settings of an input, read from the board, and can be put back on that input or any
  other. A person can have several for one part, and one of them is their usual.

The tree is shown two ways, from the same facts. **By part** has each part, then every person with a profile
tagged with it, then those profiles. **By person** has each person and all of their profiles together.

**Who is on** is a checkbox on a person or a profile. Checking a person under a part queues their usual
profile for that part. One person has at most one profile on for a part, so checking another of theirs takes
its place. Each queued profile is headed for an input: the one it was read from, until someone chooses
another.

The **lineup** lists what is queued. **Preview all** asks the board what putting every one of them on would
change, and sends nothing. **Apply** then sends it, one profile after another, and **Undo all** puts it back.
Two profiles headed for the same input are pointed out.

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

## How the team is written

The team is one document, named `team`.

| Field    | What it holds                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------- |
| `kind`   | Always `team`.                                                                                    |
| `parts`  | The tree: each part has an `id`, a `name`, and `parts` inside it.                                 |
| `people` | Each has an `id` and a `name`, and may have `usual`: part id to the name of the profile document. |
| `queue`  | Who is on: each entry is a `profile` (its document's name) and the `input` it is headed for.      |

Ids are made by the screen and never change. Renaming a part or a person changes nothing else.

## How a profile is written

A profile is one document. Its name starts with `profile-`.

| Field      | What it holds                                                                           |
| ---------- | --------------------------------------------------------------------------------------- |
| `kind`     | Always `profile`.                                                                       |
| `name`     | What people call it.                                                                    |
| `part`     | The id of the part it is tagged with. Optional: one with none is shown as not placed.   |
| `person`   | The id of the person it belongs to. Optional in the same way.                           |
| `device`   | The id of the board it was read from.                                                   |
| `versions` | What was read, newest first, five at most. The first is the one in use.                 |
| `undo`     | What the last recall changed and what each value was before. Removed once it is undone. |

A version has `at` (when), `by` (who, as an ID), `from` (the input), an optional `label`, `values` and
`left_out`. In `values` each setting is under its name without the input: `mute`, `fader`, `bus/3/level`,
`preamp/gain`, `own/eq/1g`. A setting whose name starts with `own/` is one of the board's own and its value is
text, exactly as the board wrote it. `left_out` lists the settings that are kept and not put back.

A profile holds only what a board reported. Do not write a setting into one that the board does not have.
