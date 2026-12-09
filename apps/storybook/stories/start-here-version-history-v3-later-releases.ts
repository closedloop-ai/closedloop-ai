export const V3_LATER_RELEASES = [
  {
    version: "3.13.0",
    formerly: "7.0.2",
    date: "2026-10-22",
    summary:
      "Four entries follow the Storybook rules again (ISS-12911): no V2 in a title, Title Case story names, Inline Name Cell with the other shared list parts, and Activity Brief under the one page that uses it.",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 88, stories: 650 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 335 },
    ],
    changes: [
      "Composites/Shared/Activity/Future (V2 — not for build) is now Future (Not For Build). Its links move from composites-shared-activity-future-v2-not-for-build--* to composites-shared-activity-future-not-for-build--*.",
      "Composites/Artifacts/Sessions/Inline Name Cell moves to Composites/Shared/Artifact List/Inline Name Cell, since every artifact list row uses it. Its links move from composites-artifacts-sessions-inline-name-cell--* to composites-shared-artifact-list-inline-name-cell--*.",
      "Composites/Shared/Activity/Activity Brief moves to Composites/Labs/Issues/Issue Detail/Activity Brief and stays Preview: only the Issue Detail design preview mounts it, so it does not match the live app yet. Its links move from composites-shared-activity-activity-brief--* to composites-labs-issues-issue-detail-activity-brief--*.",
      "Composites/Shared/Artifact Detail/Artifact Tab: seven story names in Title Case, taken from their exports: Canvas Document, Canvas Document Dark, Canvas Document Narrow, Canvas Timeline, Canvas Timeline Dark, Canvas Timeline Narrow and Header Actions. Their ids do not change; Storybook builds an id from the export, not the name.",
      "Counts are measured from the Storybook index before and after this change, and this change does not alter them. Composites reads higher than 3.12.0 recorded because 3.12.0's count had fallen behind main.",
    ],
  },
  {
    version: "3.12.0",
    formerly: "7.0.1",
    date: "2026-10-22",
    summary:
      "The Issue page follows Ottilie and Nerys's 21 Oct review (ISS-12576): a toolbar at the top of the issue canvas, the issue's text, Sub-issues, Branch and Activity summary under their own headings, a minimal Branch card, and the two kinds of issue comment.",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 86, stories: 637 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 335 },
    ],
    changes: [
      "Surfaces/Labs/Issues/Issue Detail: the issue's slug, key fields and Add comment move from the page header and the row under the tabs into a toolbar (the document editor's toolbar row) that stays at the top of the Artifact tab's canvas. It is not on Sessions, Details or Activity. The canvas then shows the issue's text, Sub-issues, Branch and Activity summary, each under its own heading; Sessions, Documents and External links leave the canvas.",
      "Issue comments come in two kinds: on a passage of the body, which the body highlights, and on the issue as a whole. New page stories Text Comment, Issue Comment and Both Comment Types, and a Future Other Links story with prototype and Storybook addresses as plain text. `PrDescriptionMarkdown` gains an opt-in `highlights`.",
      "Composites/Labs/Issues/Issue Detail/Linked Work Card shows only merge status, pull request, test checks and lines changed; the description and Storybook preview say Data pending (ISS-12580). New Data Sources story labels every field with its source. Issue Card drops its sub-issues (No Sub Issues becomes With Text Comment).",
      "`LinkedArtifactGroupsTable` gains an opt-in `hideHeading` on a group, for a group inside a section that already titles it.",
      "Counts are measured from the Storybook index, which 3.11.0's had fallen behind; this release adds Data Sources and the four new Issue Detail stories.",
    ],
  },
  {
    version: "3.11.0",
    formerly: "7.0.0",
    date: "2026-10-21",
    summary:
      "Artifact Board uses toast-only Undo; its unreachable banner Undo story is removed (ISS-12907).",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 84, stories: 634 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 328 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Artifact Board loses Undo Available, which no production surface can emit; the placement toast retains Undo.",
      "Counts are from 3.10.0 minus the retired Artifact Board story.",
    ],
  },
  {
    version: "3.10.0",
    formerly: "6.0.0",
    date: "2026-10-21",
    summary:
      "Responsive Gridview uses the canonical one-column narrow list instead of stacked cards (PRD-727 / ISS-12683), preserving shared grouping, hierarchy, focus and selection behavior.",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 84, stories: 635 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 328 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Grid Table Grouped Sections gains Narrow Default, Grouped, Nested Groups And Empty Group, Nested Rows, Selected, Nested Control, Grouped Selectable, Selectable Tree and Dark (9 stories), while the current-release card-list entry is retired.",
      "Composites/Shared/Artifact List/Grid Table List Surface keeps its title and story ids; its measured compact, expanded, focus-handoff and compact selection-rail stories now exercise the narrow grid without horizontal scrolling.",
      "The frozen Composites v1.0 card examples retain their story ids through story-local compatibility fixtures; no retired card-list product API remains.",
      "The current card-list title is retired into the existing Grid Table Grouped Sections entry; Sessions List and Branches List each add a Narrow story.",
      "Documents List, Projects List and Project Detail each add a Narrow story for the production flag-on state.",
      "Counts are from the merged-tree Storybook index after 3.9.0.",
    ],
  },
  {
    version: "3.9.0",
    formerly: "5.0.0",
    date: "2026-10-21",
    summary:
      "Puts back the Storybook rules the PRD-706 program releases broke (ISS-12914). A major release: the 11 states ISS-12642 added to two frozen v1.0 entries move to new current entries, so their v1.0 story URLs stop working.",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 85, stories: 635 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 323 },
    ],
    changes: [
      "New in Composites, tagged Stable: Shared/Artifact List/Inline Scalar Cell (13 stories) and Inline Select Cell (7 stories), copies of the v1.0 entries that carry ISS-12642's states.",
      "Composites v1.0/Data Display/Inline Scalar Cell loses Empty, Write Rejects, Retained Save Failure, Date Write Rejects, Retained Date Save Failure, Read Only, Narrow and Dark, and Inline Select Cell loses Empty, Read Only and Dark: both are back to how they were before ISS-12642.",
      "Composites/Shared/Artifact List/Documents View: Narrow is back, and Editing's priority pick now lands on the row, which its play function checks.",
      "Primitives/Data Display/Grid Interaction Contract renders its rows through Grid Table V2 with the canonical table cells and Inline Name Cell: Editing renames the row and Dragging starts a real drag. Preview → Stable, and Grid Row Drag Handle: Preview → Stable.",
      "Recorded here because ISS-12642 shipped no release: Primitives/Feedback & Status/Inline Edit Feedback (Default, Described Field, Truncated, Aligned End, Dark: 5 stories, Stable, already in 3.4.8's counts); Composites/Artifacts/Sessions/Inline Name Cell gained Dark, Editor Open, Escape Cancels, Keyboard Focus, Long Name In A Narrow Column and Refused Rename Retains Draft; Session Inline Rename's Refused Rename Rolls Back became Refused Rename Retains Draft.",
      "Corrections: ISS-12673's release was recorded as a second 3.5.0 and is now 3.8.0, and 3.6.0's Composites count is 586, not 585.",
      "Counts are from `storybook index` on this branch, on main at 3.8.0: Composites adds two entries and 21 stories. The other levels are unchanged.",
    ],
  },
  {
    version: "3.8.0",
    formerly: "4.1.0",
    date: "2026-10-21",
    summary:
      "The shared pointer, cursor and hover contract reaches flagged grid consumers, including Project Detail's ungrouped Documents view (PRD-723).",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 83, stories: 614 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 323 },
    ],
    changes: [
      "New in Primitives/Data Display, tagged Preview: Grid Interaction Contract (Default, Loading, Error, Hover, Focus Visible, Selected, Editing, Dragging, Drag Over, Disabled, Dark and Narrow: 12 stories) and Grid Row Drag Handle (Default and Disabled: 2 stories).",
      "Composites/Shared/Artifact List/Grid Table List Surface adds Composed Grid, Canonical Artifact List Contract and Native Drag, each tagged Preview. Existing stories retain main's Add Tag and Remove Tag actions.",
      "Composites/Shared/Artifact List/Documents View adds Stack Rank GridView Adoption, tagged Preview while the shared gridview-adoption flag defaults off; existing stories remain Stable.",
      "Shipped as a second 3.5.0 with no version bump; renumbered in 3.9.0. A minor release, for its two new Primitives entries.",
      "Counts are from `storybook index` on main at this release, after 3.7.0: Primitives adds two entries and 14 stories; Composites adds four stories to existing entries. Patterns and Surfaces are unchanged.",
    ],
  },
  {
    version: "3.7.0",
    formerly: "4.0.3",
    date: "2026-10-21",
    summary:
      "Artifact Board and Board Card (PRD-724): the shared Artifact Board and the Project Detail board gain their compositions, interaction states, responsive coverage and production adapter. Frozen v1.0 entries are unchanged.",
    contents: [
      { level: "Primitives", entries: 6, stories: 37 },
      { level: "Composites", entries: 83, stories: 612 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 323 },
    ],
    changes: [
      "New in Composites, tagged Stable: Shared/Artifact List/Artifact Board (Default, Empty Lane, Hover Disclosure, Focus Visible, Editing Title, Grouped Fields Omitted, Multiple Roots Selected, Multiple Roots Dragging, Drag Over Card Edge, Hidden Descendants, Partial Lane, Move Disabled, Move Pending, Move Error, Undo Available, Light, Dark, Narrow, Wide Overflow, Large Virtualized, Lane Policy Denied: 21 stories).",
      "New in Composites, tagged Stable: Your Teams/Project Detail/Project Artifact Board (Default, Read Only Status: 2 stories).",
      "New in Surfaces/Your Teams/Project Detail: Board View (1 story), using the live route and production adapter.",
      "The frozen Generic Artifact Surface, Project List and Kanban Board v1.0 entries are unchanged.",
      "Counts are taken from storybook index on this branch merged with main at 3.6.0.",
    ],
  },
  {
    version: "3.6.0",
    formerly: "4.0.2",
    date: "2026-10-21",
    summary:
      "Project Detail and Documents placement share a compact drag preview chip with a grip and title (PRD-726, F-19).",
    contents: [
      { level: "Primitives", entries: 5, stories: 24 },
      { level: "Composites", entries: 81, stories: 586 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 322 },
    ],
    changes: [
      "Primitives/Data Display/Drag Preview Chip shows the generic grip-and-title preview reused by Documents and Project Detail.",
      "Composites/Shared/Artifact List/Documents View adds Four Level Hierarchy and loses Narrow (restored in 3.9.0); Composites/Your Teams/Project Detail/Project Artifact List adds Manual Ordering.",
      "Counts are 3.5.0 plus this release's stories. They were recorded with Composites at 585 and corrected to 586 in 3.9.0.",
    ],
  },
] as const;
