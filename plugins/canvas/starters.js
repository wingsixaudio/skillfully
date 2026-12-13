// Canvases to start from. Each is an ordinary canvas, the same JSON a person or an agent would write, and
// is offered when the screen has been given a device of the kind it is about.
globalThis.SkillfullyCanvasStarters = [
  {
    id: "my-ears",
    needs: "console",
    about: "Inputs 1–8 in your monitor mix. Shared by everyone: each person controls their own mix.",
    doc: {
      kind: "canvas",
      name: "My monitor mix",
      columns: 4,
      pages: [
        {
          name: "Mix",
          pieces: [
            {
              type: "group",
              at: [1, 1, 4],
              repeat: { as: "n", from: 1, to: 8 },
              pieces: [
                {
                  type: "slider",
                  at: [1, 1, 1, 4],
                  key: "console/input/{n}/bus/{ears}/level",
                  title: { key: "console/input/{n}/name" },
                  // The input's own label and how loud it is, where the board says: nothing shows where it does not.
                  tint: { key: "console/input/{n}/color" },
                  icon: { key: "console/input/{n}/icon" },
                  meter: { key: "console/input/{n}/meter" },
                },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: "channel-strips",
    needs: "console",
    about: "Inputs 1–16 to bus 1, with pan, on two pages.",
    doc: {
      kind: "canvas",
      name: "Channel strips",
      columns: 8,
      pages: [[1, 8], [9, 16]].map(([from, to]) => ({
        name: `${from} to ${to}`,
        pieces: [
          {
            type: "group",
            at: [1, 1, 8],
            title: "Bus 1",
            repeat: { as: "n", from, to },
            pieces: [
              {
                type: "slider",
                at: [1, 1, 1, 5],
                key: "console/input/{n}/bus/1/level",
                title: { key: "console/input/{n}/name" },
                tint: { key: "console/input/{n}/color" },
                icon: { key: "console/input/{n}/icon" },
                meter: { key: "console/input/{n}/meter" },
              },
              { type: "slider", at: [1, 6], key: "console/input/{n}/bus/1/pan", title: "Pan" },
            ],
          },
        ],
      })),
    },
  },
  {
    id: "input-meters",
    needs: "console",
    // Offered only when a device says it has this meter.
    meter: "console/input/1/meter",
    about: "Inputs 1–16 as meters, with their names, on two pages.",
    doc: {
      kind: "canvas",
      name: "Input meters",
      columns: 8,
      pages: [[1, 8], [9, 16]].map(([from, to]) => ({
        name: `${from} to ${to}`,
        pieces: [
          {
            type: "group",
            at: [1, 1, 8],
            repeat: { as: "n", from, to },
            pieces: [
              {
                type: "meter",
                at: [1, 1, 1, 6],
                key: "console/input/{n}/meter",
                title: { key: "console/input/{n}/name" },
                tint: { key: "console/input/{n}/color" },
                icon: { key: "console/input/{n}/icon" },
              },
            ],
          },
        ],
      })),
    },
  },
  {
    id: "power",
    needs: "switch",
    about: "Four outlets with on/off and brightness, plus a clock.",
    doc: {
      kind: "canvas",
      name: "Power and lights",
      columns: 4,
      pages: [
        {
          name: "Outlets",
          pieces: [
            { type: "clock", at: [1, 1, 4, 2] },
            {
              type: "group",
              at: [1, 3, 4],
              repeat: { as: "n", from: 1, to: 4 },
              pieces: [
                {
                  type: "toggle",
                  at: [1, 1, 2, 1],
                  key: "switch/outlet/{n}/on",
                  title: { key: "switch/outlet/{n}/name" },
                },
                {
                  type: "slider",
                  at: [3, 1, 2, 1],
                  key: "switch/outlet/{n}/brightness",
                  title: "Brightness",
                },
              ],
            },
          ],
        },
      ],
    },
  },
];
