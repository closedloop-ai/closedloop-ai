export const V11_RELEASES = [
  {
    version: "5.4.1",
    formerly: "12.2.0",
    date: "2026-10-24",
    summary: "Drag Preview Chip gets a Count story for a multi-row drag.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 91, stories: 676 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 328 },
    ],
    changes: [
      "Primitives/Data Display/Drag Preview Chip: new story Count, the chip with the moving rows' count after the title.",
      "Counts are measured from the story index.",
    ],
  },
  {
    version: "5.4.0",
    formerly: "12.1.0",
    date: "2026-10-23",
    summary:
      "Grid Table V2 Hover Select Rail gets its own story entry, and the bulk action menu gets two stories.",
    contents: [
      { level: "Primitives", entries: 8, stories: 44 },
      { level: "Composites", entries: 91, stories: 676 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 328 },
    ],
    changes: [
      "Primitives/Data Display/Tables/Grid Table V2 Hover Select Rail: new entry with the stories Default, Selected and With Drag Handle.",
      "Grid Table V2 Drag Feedback is an internal module of the grid and leaves component-catalog.ts.",
      "Composites/Shared/Artifact List/Grid Table List Surface: new stories Bulk Action Menu and Bulk Action Menu Disabled, for TableBulkActionMenu.",
      "Counts are measured from the story index.",
    ],
  },
  {
    version: "5.3.0",
    formerly: "12.0.0",
    date: "2026-10-23",
    summary:
      "Records the releases the PRD-706 program shipped without a Version History entry (ISS-13051): removals, a retitle and withdrawn stories. A major release because those removals and the retitle changed story URLs, and this release drops one more v1.0 story.",
    contents: [
      { level: "Primitives", entries: 7, stories: 41 },
      { level: "Composites", entries: 91, stories: 674 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 328 },
    ],
    changes: [
      "Recorded from #9095 (ISS-12880), which stayed at 3.11.0: removed Composites v1.0/Sessions/Agent Sessions List (7 stories) and five Composites v1.0/Sessions/Synced Sessions Table stories (Empty List, Empty With Connected Agent, Empty Onboarding, Errored, Filtered Empty). Their story URLs no longer resolve. It added Composites/Shared/Artifact List/Grid Table Card Compatibility and Grid Table Static Semantics (1 story each) and three Surfaces/Artifacts/Sessions/Sessions List stories (Hover And Keyboard Focus, Dark, Narrow Card Fallback). Measured on the story index before and after it: Composites v1.0 289 entries and 1581 stories became 288 and 1569; Composites 84 and 634 became 86 and 636; Surfaces 61 entries, 328 stories became 61 and 331.",
      "Recorded from #9128 (ISS-12938): new Composites/Shared/Artifact List/Inline Reference Cell (7 stories) and Inline Tag Cell (6). Composites went from 86 entries and 636 stories to 88 and 649.",
      "Recorded from #9123 (ISS-12880): the frozen Composites v1.0/Sessions/Sessions Table is now Composites v1.0/Sessions/Session Detail Table (6 stories: With Links, With Buttons, Grouped By Status, Grouped By Universal Status, Grouped By Harness With Counts, Grouped By Owner). Its story ids now start composites-v1-0-sessions-session-detail-table instead of composites-v1-0-sessions-sessions-table, so old links no longer resolve. No count changed.",
      "Recorded from #9135 (ISS-12938): new Composites/Shared/Artifact List/Inline Scalar Cell story Formatted At Rest. Composites went from 650 to 651 stories, so the 4.0.0 and 4.1.0 entries, which recorded 650 and 654, were one story under what the index measured (651 and 655).",
      "Recorded from #9202 and its revert #9211 (ISS-13007): 10.1.0 was on main from 09:27 to 13:10 UTC on 23 October with three Composites/Shared/Artifact List/Filtering and Sorting Model stories (Search, Without Range, List And Board). Reverting it moved the version back to 4.2.0 and deleted that entry, which withdrew the three stories (Composites 670 to 667 stories) and broke their links until 5.1.0 added them again.",
      "Removed Composites v1.0/App Shell/Generic Artifact Surface: Full Portable Preview Card Compatibility, which #8962 (ISS-12683) added to a frozen v1.0 root. Its story URL no longer resolves. The card layout is still shown by Composites/Shared/Artifact List/Grid Table Card Compatibility; what is no longer shown is the preview switching to cards at a narrow width with the flag off. Composites v1.0 went from 1551 to 1550 stories.",
      "Removed the story-local copy of GridTableV2CardList and GridTableV2CardItem (the PRD-727 removal comment on it was wrong; the live component is still mounted by GridTableV2). Composites v1.0/Data Display/Tables/Grid Table V2 Card List now renders the live component. The two bridges the frozen Grid Table V2 and Grid Table List Surface stories still use moved to stories/support/frozen-grid-table-v2-bridges.tsx. No story was added, removed or retitled by this.",
      "Composites/Shared/Artifact List/Filtering and Sorting Model: new story Flag Off (the toolbar those pages shipped before the shared one, with gridview-adoption off). List And Board now renders a board of the filtered sessions in lanes by status, and the demo's Add field shows the next hidden column and its Export row reports its own export state instead of doing nothing.",
      "Composites/Shared/Artifact List/Artifact Board: the Mutation State control lists its three values as a literal options list.",
      "Retagged Preview → Stable, since Preview is reserved for Labs: Composites/Shared/Artifact List/Grid Table List Surface (Composed Grid, Canonical Artifact List Contract, Native Drag) and Composites/Shared/Artifact List/Documents View (Stack Rank Grid View Adoption). Their ids are unchanged.",
      "Grid Table V2 Frame (grid-table-v2-frame.tsx) is private to Grid Table V2, like Grid Table V2 Row, so it leaves component-catalog.ts (catalog:sync) and gets no story. Its catalog-only title Primitives v1.0/Data Display/Tables/Grid Table V2 Frame is gone.",
      "Counts are measured from the story index on this branch: Composites v1.0 283 entries and 1550 stories, Composites 91 and 674 (the Flag Off story added, plus the three Hover Select Rail stories 5.2.0 added), Primitives 7 and 41, Patterns 13 and 71, Surfaces 59 and 328.",
    ],
  },
  {
    version: "5.2.0",
    formerly: "11.3.0",
    date: "2026-10-23",
    summary:
      "The shared grid gains an opt-in hover select rail: a drag handle slot, then a row checkbox hidden until the row is hovered or focused, then the favorite star.",
    contents: [
      { level: "Primitives", entries: 7, stories: 41 },
      { level: "Composites", entries: 91, stories: 673 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 329 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Grid Table List Surface: new stories Hover Select Rail, Hover Select Rail Selected and Hover Select Rail With Drag Handle.",
      "Grid Table V2 Hover Select Rail and Grid Table V2 Drag Feedback join component-catalog.ts as catalog-only entries (catalog:sync); neither has a story entry of its own.",
      "Counts are from 5.1.1 plus the three new stories.",
    ],
  },
  {
    version: "5.1.1",
    formerly: "11.2.0",
    date: "2026-10-23",
    summary:
      "Data Sync Policy Choice moves from Preview to Stable: it is mounted in the live Connected Devices settings panel, and Preview is reserved for Labs (ISS-13050).",
    contents: [
      { level: "Primitives", entries: 7, stories: 41 },
      { level: "Composites", entries: 91, stories: 670 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 329 },
    ],
    changes: [
      "Composites/Shared/Data Sync/Data Sync Policy Choice: Preview → Stable.",
      "Counts are unchanged from 5.1.0; no entry or story was added or removed.",
    ],
  },
  {
    version: "5.1.0",
    formerly: "11.1.0",
    date: "2026-10-23",
    summary:
      "The shared list toolbar gains Search, Without Range and List and Board stories, and its Views and Add field controls move to their own slots.",
    contents: [
      { level: "Primitives", entries: 7, stories: 41 },
      { level: "Composites", entries: 91, stories: 670 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 329 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Filtering and Sorting Model: new stories Search, Without Range and List And Board.",
      "Counts are from 5.0.0 plus the three new stories.",
    ],
  },
  {
    version: "5.0.0",
    formerly: "11.0.0",
    date: "2026-10-22",
    summary:
      "The Local Compute Targets settings panel is removed with the compute-target feature (ISS-12784), so its Surfaces entry is removed. Its story URLs no longer resolve; the panel id now opens Connected Devices.",
    contents: [
      { level: "Primitives", entries: 7, stories: 41 },
      { level: "Composites", entries: 91, stories: 667 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 329 },
    ],
    changes: [
      "Removed from Surfaces/Workspace Menu/Settings: Local Compute Targets (Default, Empty: 2 stories).",
      "Counts are from 4.2.0 minus the removed entry.",
    ],
  },
  {
    version: "4.2.0",
    formerly: "10.0.0",
    date: "2026-10-22",
    summary:
      "Document and Issue Detail share one canvas toolbar, Branch, Document and Issue show the live Sessions tab with a full example, every tab but Artifact sits on the page with no card, and the avatar follows Figma: one letter, one colour pair, seven sizes and an online dot. A major release because Person Avatar is retitled Avatar, so its story URLs change.",
    contents: [
      { level: "Primitives", entries: 7, stories: 41 },
      { level: "Composites", entries: 91, stories: 667 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 60, stories: 331 },
    ],
    changes: [
      "Primitives/Data Display/Person Avatar is now Primitives/Data Display/Avatar: every size side by side, size and online controls, light and dark. Its links move from primitives-data-display-person-avatar--* to primitives-data-display-avatar--*. Primitives v1.0/Data Display/Avatar stays as the baseline.",
      "Every person avatar draws one initial on one colour pair (Zinc/200 on Zinc/950 light, Zinc/700 on Zinc/50 dark), the letter centred on its cap height; the online dot is Green/600 (light) or Green/800 (dark).",
      "Surfaces/Labs/Documents/Document Detail and Issues/Issue Detail: one canvas toolbar. Documents carry the live editor's text controls and version; issues their slug (with the issue icon) and key fields, and an edit bar under the toolbar once the text is clicked (new Issue Detail story: Editing). Add comment moves to the page header beside the comments toggle; the toolbar's right end is kept for Publish.",
      "Branch, Document and Issue Detail Sessions tabs show the live Sessions & timeline panel over a four-session example with every trace element. Session Detail's trace gains its Session Trace heading and actor avatars.",
      "Every tab but Artifact drops the canvas card: left-aligned, at most 1200px, one padding, and Activity opens with an Activity timeline title.",
      "New Composites: Labs/Documents/Document Detail/Toolbar and Labs/Issues/Issue Detail/Toolbar. Patterns/Labs Document and Issue Detail follow their surfaces.",
      "Counts are measured from the story index.",
    ],
  },
] as const;
