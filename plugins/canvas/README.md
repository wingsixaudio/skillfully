# Canvas

Screens you put together yourself. A canvas is pages of pieces on a grid, and each piece is tied to a value or
an action of a device. If you can think of a sound, video or lighting screen you would want, the aim is that
you can build it here.

A canvas is a JSON document. A person can write one, an agent can write one, and the hub keeps each as a file:

```
<the hub's data folder>/config/screens/canvas/<id>.json
```

The name of the file is the canvas's id: lower-case letters, digits and dashes. The screen picks up a new file
the next time someone opens it or opens the list of canvases.

To a canvas, everything in the file is data. Every word is shown as text and nothing is run. What the person
in front of a canvas may see and change is decided by the hub from their roles, whatever the canvas has on it.

## A small one

```json
{
  "kind": "canvas",
  "name": "My ears",
  "columns": 4,
  "pages": [
    {
      "name": "Mix",
      "pieces": [
        {
          "type": "group",
          "at": [1, 1, 4],
          "repeat": { "as": "n", "from": 1, "to": 8 },
          "pieces": [
            {
              "type": "slider",
              "at": [1, 1, 1, 4],
              "key": "console/input/{n}/bus/{ears}/level",
              "title": { "key": "console/input/{n}/name" }
            }
          ]
        }
      ]
    }
  ]
}
```

Eight strips, four across, each named by the board. `{n}` is the input the group is repeating for. `{ears}` is
filled in from the person looking, so one canvas is everybody's own mix.

## The grid

- `columns` is how many columns the canvas has, 1 to 24. Left out, it is 4. Every row is the same height.
- `at` says where a piece is: `[column, row]`, or `[column, row, wide, tall]`. Counting starts at 1.
- On a narrow screen the columns get narrower. A canvas with many columns scrolls sideways before its pieces
  get too small to touch.
- On a wider screen, a computer or a tablet, the grid fills the screen: everything is drawn larger, the
  columns widen to the edges, and the rows grow to fill the height. Draw for a phone first; the same canvas
  fills a monitor in full screen, unless it has a desktop layout.

## Desktop and mobile

What is described above is the canvas's mobile layout. A canvas can also have a desktop layout, with its own
pages and pieces, for a computer or a monitor:

```json
{
  "kind": "canvas",
  "name": "Front of house",
  "columns": 4,
  "pages": [{ "name": "Mix", "pieces": [] }],
  "desktop": {
    "columns": 48,
    "rows": 27,
    "pages": [
      {
        "name": "Mix",
        "pieces": [
          { "type": "label", "at": [1, 1, 16, 2], "text": "Front of house", "size": "large" },
          { "type": "slider", "at": [1, 4, 3, 12], "key": "console/input/1/bus/1/level", "title": "In 1" },
          {
            "type": "button",
            "at": [1, 22, 6, 3],
            "key": "console/scene/recall",
            "value": 1,
            "title": "Scene 1"
          }
        ]
      }
    ]
  }
}
```

- The desktop grid is a whole screen of fine cells: `columns` 12 to 96 (48 when left out) and `rows` 6 to 64
  (left out, 9/16 of the columns: 27 for 48). Every row is there, and the whole grid is drawn as large as
  fits, so what is placed is what fills the monitor. Nothing scrolls, and nothing may reach past the last row.
- A desktop cell is about a quarter of a phone's column and half of its row. Sizes that read well: a button
  4×2 or larger, a toggle or stepper 6×2, a slider 3×8 to 3×12 standing or 12×2 lying down, a meter 8×2, a
  label 6×2, a clock or countdown 8×4.
- The two layouts share nothing but the canvas's name: a desktop layout can hold far more. A goto piece goes
  to a page of its own layout.
- A screen 900 pixels wide or more shows the desktop layout, when there is one, and a narrower one the mobile
  layout. Anyone can switch between Desktop and Mobile at the top of the canvas.

## The pieces

Every piece has `type` and `at`. A piece tied to a device has a `key`, and may name a `device`.

| Type        | What it is                                                               | Its own words                                                                             |
| ----------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `label`     | Words on the canvas                                                      | `text`, `size` (`small`, `normal`, `large`)                                               |
| `readout`   | A value, shown                                                           | `key`, `device`, `title`                                                                  |
| `button`    | Triggers an action, or sets a value to one thing. With `steps`, several  | `key`, `device`, `title`, `value`, `lit`, `color`, `steps`                                |
| `toggle`    | A switch between two values                                              | `key`, `device`, `title`, `on`, `off`, `color`                                            |
| `slider`    | A value you drag. Taller than wide it stands up, otherwise it lies down  | `key`, `device`, `title`, `min`, `max`, `step`, `sends`, `shows`, `tint`, `icon`, `meter` |
| `stepper`   | A number with a button each side, down and up by a step                  | `key`, `device`, `title`, `min`, `max`, `step`, `sends`, `shows`                          |
| `choice`    | One of a few, in a row, with the one in use lit                          | `key`, `device`, `title`, `options`, `sends`, `shows`, `color`                            |
| `meter`     | A number shown as a bar, for looking at. Taller than wide it stands up   | `key`, `device`, `title`, `min`, `max`, `color`, `tint`, `icon`                           |
| `light`     | Lit while a value is one thing: on air, recording, live, muted           | `key`, `device`, `title`, `is`, `color`                                                   |
| `goto`      | A button that goes to another page of this canvas                        | `page`, `title`, `color`                                                                  |
| `countdown` | Counts down to a time of day or to a time a device holds, then counts up | `until`, `title`                                                                          |
| `list`      | A list a device holds, a row to a line, with one row marked              | `key`, `device`, `title`, `show`, `mark`                                                  |
| `clock`     | The time                                                                 | `title`, `seconds`                                                                        |
| `group`     | Pieces placed together, which can repeat                                 | `title`, `pieces`, `repeat`                                                               |

- **`key`** is a value or an action of a device, as the Controls screen lists them: the kind of device, a
  slash, then the value. `console/input/1/bus/2/level`, `switch/outlet/3/on`, `generic/ready/lamp_on`.
- **`device`** is the id of a device. Left out, it is the first device the screen has been given that has that
  kind of value. Name it when the screen has two of a kind.
- **`title`** and a label's **`text`** are words, or `{ "key": ... }` to show a value as words. A piece with
  no title uses what the device calls it.
- **`value`** is what a button sends. Left out, the button triggers. An object is the options of an action.
- **`lit`** lights a button while a value is something: `{ "key": "generic/reading/power", "is": "on" }`. This
  is how a row of sources shows which one is live.
- A button with **`steps`** does several things with one press, in order: "Movie night" turns the TV on,
  waits, and opens an app; "Walk-in" sets the house lights and starts the music. Each step is
  `{ "key": ..., "value": ... }` with an optional `device`, or `{ "wait": seconds }` (30 at most). 16 steps at
  most. Such a button has no `key`, `device` or `value` of its own, and needs a `title`. A step is sent once
  the hub has answered the one before, and the button stops at the first that fails and says which. Nothing is
  sent unless the person may do every step.

  ```json
  {
    "type": "button",
    "at": [1, 6, 2, 1],
    "title": "Movie night",
    "steps": [
      { "key": "generic/action/power", "value": { "power": "power_on" } },
      { "wait": 3 },
      { "key": "generic/action/launch_app", "value": { "app": "youtube" } }
    ]
  }
  ```

- **`on`** and **`off`** are the two values of a toggle. Left out, they are `true` and `false`.
- **`color`** is one of `orange`, `red`, `green`, `blue`, `yellow`, `white`.
- A slider takes its range from the device. `min`, `max` and `step` are for when the device does not say. A
  level in decibels gets the travel a fader has: most of it is the part people mix in.
- A slider can also be tied to **an action that takes a number**, which is how many devices take a volume or a
  level. Give the action as `key`, and in **`sends`** the id of the action's option the number goes in. The
  action is done once, with the number, when the slider is let go, not while it is moving. Give `min` and
  `max`, since an action has no range of its own. **`shows`** is the value that says where the slider rests,
  usually the device's own reading of what the action sets. A reading that is a number written as words still
  works.

  ```json
  {
    "type": "slider",
    "at": [1, 5, 4, 1],
    "key": "generic/action/volume",
    "sends": "volume",
    "min": 0,
    "max": 100,
    "shows": { "key": "generic/reading/volume_level" },
    "title": "Volume"
  }
  ```

- A **stepper** takes a number down or up by `step` (1 if left out) with each press, and stops at `min` and
  `max`. Two columns wide or more it has a button each side; one column wide it shows only its number, with
  the buttons under it. It is for what is set in small exact steps: a transpose, a channel number, a gain to
  the decibel. It can be tied to an action that takes a number with `sends` and `shows`, as a slider can.
- A **choice** is a row of `options`, each `{ "value": ..., "title": "..." }`: what pressing it sends, and its
  words. 2 to 12 of them. The one the value holds now is lit. Taller than wide, the options stand in a column.
  Tied to an action, `sends` is the option the value goes in and `shows` is what says which is in use. Without
  `shows`, the last one pressed is lit.

  ```json
  {
    "type": "choice",
    "at": [1, 3, 4, 1],
    "key": "generic/action/power",
    "sends": "power",
    "options": [{ "value": "power_on", "title": "On" }, { "value": "power_off", "title": "Off" }],
    "title": "Power"
  }
  ```
- A **meter** shows a number as a bar and changes nothing. Its range is the device's, or `min` and `max`, or 0
  to 100. A number a device reports as words still works.
- A meter can also be tied to **one of the device's own meters**, such as `console/input/3/meter`: how loud an
  input is right now. These are not values. They come many times a second and nothing keeps them. The bar
  jumps up to a reading and falls away from it, a line marks the highest of the last moment, and that highest
  is the number shown. When readings stop, the meter is empty again within two seconds, so a meter never looks
  live when it is not. A device that does not say it has the meter shows "No meter". Where the device's kind
  says a reading is high, and where it is too much, the bar is colored from there up: a warning color, then
  the color for trouble. `color` sets the color below that.
- A slider or a meter can be a **strip**, with the label the thing has on the device. **`tint`** is the value
  that holds the color of its label and **`icon`** the value that holds the picture on it, such as
  `console/input/3/color` and `console/input/3/icon`. The name is then written on that color, with that
  picture beside it, across the whole top of the piece. What a color or a picture looks like is the device's
  driver's to say: Canvas shows what the driver ships, and on a device whose driver says nothing the name is
  plain. On a slider, **`meter`** names a meter to stand beside the track under the same label, such as
  `console/input/3/meter`, so one piece is the fader and how loud the thing is. A meter the device does not
  have, or that is not this person's to see, is simply not drawn.
  ```json
  {
    "type": "slider",
    "at": [1, 1, 3, 12],
    "key": "console/input/3/fader",
    "title": { "key": "console/input/3/name" },
    "tint": { "key": "console/input/3/color" },
    "icon": { "key": "console/input/3/icon" },
    "meter": { "key": "console/input/3/meter" }
  }
  ```
  A slider or a meter added on the page takes all of these by itself, from the nearest thing above its value
  that has a name: a send's level takes its input's name, label and meter.
- A **light** is lit while its value is `is` (`true` if left out). In `red` it is an on-air light. Taller than
  one row, the light is larger and its name is under it.
- A **goto** button goes to the page named in `page`, as it is written in this canvas. It is how a canvas with
  a main page and pages behind it is got around: a "Lights" button on the main page, a "Back" button on the
  Lights page.
- A **readout** of a value that holds a date and time shows it as a time where the person is, such as "Sun
  9:00 AM", and the date when it is more than six days off. The whole date is there on hover. Which values
  hold a time comes from the device's definition; a canvas does not say.
- A **list** shows a list a device holds, such as `plan/items`, one row to a line, scrolling inside its own
  box. Give it room: four rows tall or more. `show` names which of a row's fields to show and in what order,
  such as `["title", "key", "length"]`; left out, every field is shown. The first is the main one and the rest
  sit quietly at the end of the line. `mark` is `{ "field": "number", "key": "plan/now/item/number" }`: the
  row whose field is the same as that value is highlighted and kept in view, which is how the item that is on
  now stands out. Which lists a device has, and the fields of each, are in its definition.
- A number measured in seconds is shown as a length of time: `3:30`, not `210 s`.
- A **countdown** counts down to `until`, a time of day on a 24-hour clock such as `"10:30"`. It turns orange
  in the last five minutes and red once the time has passed, when it counts up. Two hours after the time, it
  is counting to the same time the next day. It is the same on every phone, because it is the time of day.

## Groups

A group places its pieces from its own corner, so a group can be moved as one thing. With a `title` it is
drawn as a card with that title on its first row. Left without a height, it is as tall as what is in it.

With `repeat`, the pieces inside are laid out once for each item, left to right, starting a new row when the
group's width runs out:

```json
{ "as": "n", "from": 1, "to": 8 }
{ "as": "cam", "each": ["left", "center", "right"] }
```

Inside, `{n}` or `{cam}` stands for the item, in a `key`, a `device`, a `title` or a label's `text`.

## Names in braces

A name in braces is filled in when the canvas is shown: first from the group a piece is inside, then from the
slots of the person looking (the same slots a superuser sets under People, such as `ears`). A piece whose key
needs a slot nobody has set for that person says so, and sends nothing.

## Arranging on the screen

The canvas's name at the top opens the list of canvases, and "New canvas" at the end of it for someone who may
add them, with "Blank canvas" and ready-made ones to start from. Someone who may arrange canvases has an Edit
button on each one; Edit works on the layout being shown; Desktop and Mobile switch between them while
arranging too. Choosing Desktop for a canvas with no desktop layout offers to create one.

`until` can also be a value that holds a date and time: `{ "key": "plan/time/next/starts" }` counts down to
the next time on a plan, and follows it when the plan changes. While the device holds no time it shows a dash.

- **Choose, then drag.** A first touch chooses a piece. Dragging a chosen piece moves it by whole cells, and
  dragging its corner sizes it. The arrow keys move it, and with Shift they size it.
- **Add** asks what the new piece is tied to, from a list of what the screen's devices have. Type to narrow
  it: "input 3 bus 2".
- **The sheet** for a chosen piece holds everything the file can say about it. A number in its key can be
  switched to "each item of the group" or "each person's own" without typing braces.
- **Put in a group**, then set the group to repeat, to turn one strip into eight.
- **Settings** holds the canvas's name, columns, pages, and Delete canvas, which asks twice.
- **Nothing is kept until Done.** Undo steps back one change at a time, and Cancel loses them all after
  asking. What Done keeps is checked first, and is the same file a person or an agent could have written.

While arranging, pieces show what the devices hold and do nothing when touched.

## Who can do what

| Ability                           | What it lets a person do                                        |
| --------------------------------- | --------------------------------------------------------------- |
| See canvases                      | Open them and see every value on the screen's connections       |
| Use everything on a canvas        | Press and drag anything, on any of the screen's connections     |
| See my own ear mix on a canvas    | Open them, and see input names and the sends into their own bus |
| Adjust my own ear mix on a canvas | Change the sends into their own bus, and nothing else           |
| Arrange canvases                  | Start a canvas, arrange what is on one, and remove one          |

A canvas does not widen anyone's reach. A piece that is not a person's to change is drawn dimmed and says why
when touched, and the hub refuses it whatever the screen sends.

A person is shown the canvases that have something of theirs on them. Someone who may add and remove canvases
is shown them all, including one that cannot be drawn, with what is wrong with it in words.

## Checking one

`canvas.schema.json` in this folder describes a canvas for editors and agents. `canvas.js` holds the checker
the screen itself uses, with no page in it:

```js
import "./canvas.js";
const problems = globalThis.SkillfullyCanvas.check(doc); // [] when it can be drawn
```

`tests/fixtures/canvas/` has five canvases the tests draw: an ear mix, eight channel strips over two pages, a
row of sources with the live one lit, camera presets, and a run sheet across three devices.

## What it cannot do yet

- **A label drawn the other way round.** Some boards can show a label as colored letters on a dark ground. A
  strip shows the label's color either way.
- **A label on other pieces.** Only a slider and a meter take `tint` and `icon`.
- **A button that acts on press and again on release**, for moving a camera while it is held.
- **Companion's own button feedback.** A button is lit from a reading, with `lit`.
- **Giving a role one canvas and not another.** Reach is set by the abilities above, for the whole screen.
