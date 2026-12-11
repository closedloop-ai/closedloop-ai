export const EARLY_DECEMBER_RELEASES = [
  {
    version: "13.33.1",
    date: "2026-12-03",
    summary:
      "The Branches list Last Active Cell story no longer fails on daylight-saving change days (ISS-13510).",
    contents: [
      { level: "Primitives", entries: 11, stories: 59 },
      { level: "Composites", entries: 127, stories: 968 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 463 },
    ],
    changes: [
      "Composites/Artifacts/Branches/Branches List/Last Active Cell builds its rows from a fixed time instead of the real clock, so its labels read 30 min ago, 2 hours ago and 3 days ago in every time zone on every date. What the story shows is unchanged.",
      "A patch release: a story fix. No story is added, removed or renamed.",
    ],
  },
  {
    version: "13.33.0",
    date: "2026-12-02",
    summary: "Issues List adds Swipe to Slug (ISS-14493 IL-20).",
    contents: [
      { level: "Primitives", entries: 11, stories: 59 },
      { level: "Composites", entries: 127, stories: 968 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 463 },
    ],
    changes: [
      "A mobile Issues story shows the pinned Name at each end of a horizontal swipe.",
      "A minor release: one Surfaces story is added. Surfaces stays at 53 entries and goes from 462 to 463 stories.",
    ],
  },
];
