# Team

A screen for the people of a team, the parts they play, and how each of their channels sounds.

- **Parts** are a tree: Guitars, and inside it Electric, Acoustic and Bass.
- **People** are whoever is ever on the team.
- A **profile** is a save slot under a person, tagged with a part: "White Schecter" is one person's, tagged
  Electric. It holds what is theirs on the board for that part, read from the board: the settings of one input
  or several; if their mix is kept with it, the bus or buses they hear, with how each bus itself is set and
  the send from every input into it; and any other section of the board that is theirs, such as an effect. It
  can be put back where it was read from or anywhere else of the same kind. A person can have several for one
  part, and one of them is their usual.

The tree is shown two ways, from the same facts. **By part** has each part, then every person with a profile
tagged with it, then those profiles. **By person** has each person and all of their profiles together.

**Who is on** is a checkbox on a person or a profile. Checking a person under a part queues their usual
profile for that part. One person has at most one profile on for a part, so checking another of theirs takes
its place. Each queued profile is headed for as many inputs, buses and other sections as it holds: the ones it
was read from, until someone chooses others.

The **lineup** lists what is queued. **Preview all** asks the board what putting every one of them on would
change, and sends nothing. **Apply** then sends it, one profile after another, and **Undo all** puts it back.
An input, a bus or another section that more than one thing is headed for is pointed out.

**Compare all** goes the other way: it reads what the board has now for everyone who is on, says which
profiles differ from what is saved, and keeps each of those as a new version in one step. That is how a
rehearsal's changes are kept. It changes nothing on the board.

- **Reading** takes whatever the board reports for the inputs you pick: mute, fader, sends and preamp, and
  every setting of the board's own, in the groups the board puts them in. Pick the bus or buses a person hears
  as well, and the send from every input into them is read too. You choose which groups to keep. Reading
  changes nothing on the board.
- **A mix goes with its person, and so does everyone in it.** The sends from a profile's own inputs into its
  own buses move with it: put the profile on input 13 and bus 6, and that is where they go. The send from any
  other input is kept against whoever the lineup has on that input when the mix is read, and goes back to the
  input that person is on now. Someone new to a part starts from what was last kept for that part. A send from
  an input nobody is on is kept by the input's number. So read a mix with the lineup as it really is.
- **Saving a mix again does not forget who is away.** What was kept for people who are not on this time stays
  in the new version, for when they are next on.
- **One setting at a time.** Any single setting a profile holds can be unchecked. It is still kept and shown,
  and is not put back.
- **Changing a value by hand.** Press a value to type over it, or press a switch to turn it over. Changes
  wait, marked, until **Save as new version** keeps them or **Discard** drops them. Preview and Apply go by
  what was last saved. A version made this way says it was changed by hand.
- **Copying.** **Copy** on a group, or **Copy all** on an input, a bus or another section, holds those
  settings. **Paste** then appears on every place of the same kind, in this profile and any other: an input's
  settings go on an input, an effect's on an effect of the same sort. What is pasted waits to be kept like any
  other change by hand.
- **Where a setting lives.** Hover over a setting's name for the hub's name for where it would go on the
  board.
- **Preview.** Before anything is sent, the screen shows each setting that would change, what it is now and
  what it would become, which cannot be set and why, and which the board says need care, such as phantom
  power. This works on a board that is read-only, which is the way to try a profile against a real board.
- **Apply** sends what the preview showed, as one act in the hub's log.
- **Undo** puts back what those settings were before.

The screen does not know what any setting means. It shows them under the names the board gives them.

## Filling the lineup from a plan

Give the screen a device that follows a plan, and the lineup shows the next occasion with **Fill from the
plan**. That shows, for each position the plan has someone down for, the profile that would be put on: that
person's usual profile for the part the position stands for. Someone down for two positions gets two. Nothing
changes until **Use this lineup** is pressed, and nothing is sent to the board by either.

- A part stands for the positions listed on its page, **On the plan as**. With none listed, a position with
  the same name as the part is taken to be it.
- A person is who the plan says once that is chosen on their page. Until then, someone on the plan with the
  same name is taken to be them.
- A profile already on for that person and part is kept, so a guitar swapped in by hand stays. So does where
  each profile is headed. What the plan does not have comes off.
- Someone who has declined is left out. Anyone the screen could not place is listed with what is missing.

## How the team is written

The team is one document, named `team`.

| Field    | What it holds                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`   | Always `team`.                                                                                                                                                   |
| `parts`  | The tree: each part has an `id`, a `name`, and `parts` inside it. It may have `positions`: the positions on a plan it stands for.                                |
| `people` | Each has an `id` and a `name`, and may have `usual`: part id to the name of the profile document. It may have `plan`: what a plan's keeper knows this person by. |
| `queue`  | Who is on: each entry is a `profile` (its document's name) and the `inputs` and `ears` it is headed for, as two lists of numbers.                                |

Ids are made by the screen and never change. Renaming a part or a person changes nothing else.

## How a profile is written

A profile is one document, with a name that starts with `profile-`, and the pages of any version too big to be
kept inside it.

| Field      | What it holds                                                                         |
| ---------- | ------------------------------------------------------------------------------------- |
| `kind`     | Always `profile`.                                                                     |
| `name`     | What people call it.                                                                  |
| `part`     | The id of the part it is tagged with. Optional: one with none is shown as not placed. |
| `person`   | The id of the person it belongs to. Optional in the same way.                         |
| `device`   | The id of the board it was read from.                                                 |
| `versions` | What was read, newest first, five at most. The first is the one in use.               |

A version has `at` (when), `by` (who, as an ID), `inputs` and `ears` (the inputs and the buses it was read
from, by number), `sections` (the other sections it was read from, each a `sort` and a `which` as the board
names them), an optional `label`, `edited` (true when it was changed by hand and not read as it is),
`left_out`, and either `values` or `pages`.

`pages` is there in place of `values` when the profile would otherwise be more than one document can hold. It
lists, in order, the names of documents that each have `kind` (always `values`), `profile` (the document they
belong to) and `values`. Put together, they are the version's values. A page is written once and not changed.

The screen does not ask for pages when it opens. It asks the hub for the names of its documents, then for
every one whose name does not start with `page-`, and for a profile's pages when that profile is opened or put
on the board. So a page's name must start with `page-`, and nothing else's may.

In `values` each setting is under a name that says which of the profile's inputs, buses or sections it belongs
to, by its place in those lists and not by its number on the board:

| Name                               | What it is                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| `in/1/mute`                        | A setting of the first input: `fader`, `preamp/gain`, `bus/3/level`.                 |
| `in/1/own/eq/1g`                   | One of the board's own settings of the first input. Its value is text.               |
| `in/2/ear/1/level`                 | The second input's send into the first bus in `ears`.                                |
| `ear/1/of/<person>/<part>/1/level` | Into the first bus in `ears`, the send from that person's first input for that part. |
| `ear/1/part/<part>/1/level`        | The same, as last kept for anyone on that part.                                      |
| `ear/1/from/12/level`              | Input 12's send into the first bus in `ears`, kept by number: nobody was on it.      |
| `ear/1/strip/fader`                | A setting of the first bus in `ears` itself: its `mute` or its `fader`.              |
| `ear/1/own/eq/1g`                  | One of the board's own settings of that bus.                                         |
| `sec/1/par/time`                   | One of the board's own settings of the first section in `sections`.                  |

`left_out` lists the settings that are kept and not put back, by the same names.

`<person>` and `<part>` are ids from the team document.

Where two settings would land on the same value when a profile is put somewhere else, the one that is more the
person's own stands: a send from one of the profile's own inputs into one of its own buses, then that input's
other settings, then a send kept for the person on another input, then one kept for their part, then one kept
by number.

## How the way back is written

What the last recall of a profile changed is one document, named `undo-` and then the profile's document name.
It has `kind` (always `undo`), `profile`, `at`, and `before` (or `pages`, in the same way as a version): each
value that changed, by its full name on the board, and what it was. It is removed once it is undone.

A profile holds only what a board reported. Do not write a setting into one that the board does not have.
