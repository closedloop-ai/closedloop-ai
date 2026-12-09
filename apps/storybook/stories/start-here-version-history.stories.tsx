import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import packageJson from "../package.json";
import { EARLY_DECEMBER_RELEASES } from "./start-here-version-history-early-december-releases";
import { PRD725_RELEASE } from "./start-here-version-history-prd725-release";
import { RECENT_PAST_RELEASES } from "./start-here-version-history-recent-past-releases";
import { V2_RELEASES } from "./start-here-version-history-v2-releases";
import { V3_LATER_RELEASES } from "./start-here-version-history-v3-later-releases";
import { V3_RELEASES } from "./start-here-version-history-v3-releases";
import { V11_RELEASES } from "./start-here-version-history-v11-releases";

const RELEASES = [
  {
    version: "13.39.1",
    date: "2026-12-08",
    summary:
      "Removed Table Pagination from the Primitives v1.0 archive (2 stories).",
    contents: [
      { level: "Primitives", entries: 11, stories: 60 },
      { level: "Composites", entries: 134, stories: 1025 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 486 },
    ],
    changes: [
      "Removed Primitives v1.0/Data Display/Tables/Table Pagination: Many Pages and Few Pages (2 stories); the component it documented was deleted after its last production importer moved to Table Pagination v2 (ISS-11264).",
    ],
  },
  {
    version: "13.39.0",
    date: "2026-12-07",
    summary:
      "Added the skipped large responses state for the Session Transcript Panel (ISS-14826).",
    contents: [
      { level: "Primitives", entries: 11, stories: 60 },
      { level: "Composites", entries: 134, stories: 1025 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 486 },
    ],
    changes: [
      "Composites/Artifacts/Sessions/Session Detail/Session Transcript Panel shows the inline notice and download button at each skipped response.",
    ],
  },
  {
    version: "13.38.0",
    date: "2026-12-07",
    summary:
      "Added Image File Preview to Composites/Shared/Artifact Detail/Comments Pane Reactions (1 story).",
    contents: [
      { level: "Primitives", entries: 11, stories: 60 },
      { level: "Composites", entries: 133, stories: 1024 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 486 },
    ],
    changes: [
      "Added Composites/Shared/Artifact Detail/Comments Pane Reactions: Image File Preview (1 story): an image attachment shows its preview and opens it in a dialog (ISS-15116).",
    ],
  },
  {
    version: "13.37.0",
    date: "2026-12-07",
    summary: "Dashboard adds the Session Mesh impact row states (ISS-15183).",
    contents: [
      { level: "Primitives", entries: 11, stories: 60 },
      { level: "Composites", entries: 133, stories: 1023 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 486 },
    ],
    changes: [
      "Added Composites/Dashboard/Session Mesh Impact Row: Default, Loading, Unavailable, Stale, Missing Pricing and Measured Zero (6 stories).",
    ],
  },
  {
    version: "13.36.0",
    date: "2026-12-07",
    summary:
      "The Branch lifecycle layout (ISS-6952) is the Branch Artifact view for every branch (ISS-14926): Surfaces/Artifacts/Branches/Branch Detail gains fourteen Lifecycle stories, one per lifecycle moment plus a single unconfirmed pull request and a single pull request not selected by default, and the design entry for the retired Artifact layout is removed.",
    contents: [
      { level: "Primitives", entries: 11, stories: 60 },
      { level: "Composites", entries: 132, stories: 1017 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 486 },
    ],
    changes: [
      "Surfaces/Artifacts/Branches/Branch Detail gains Lifecycle In Progress, Lifecycle Stale, Lifecycle Likely To Land, Lifecycle At Risk Of Going Stale, Lifecycle Session Running Quiet, Lifecycle Not Enough Info, Lifecycle Merged, Lifecycle Pull Request History Unavailable, Lifecycle Draft Pull Request, Lifecycle Merged Evidence Unavailable, Lifecycle Closed Without Merge, Lifecycle Multiple Pull Requests, Lifecycle Single Pull Request Unconfirmed and Lifecycle Single Pull Request Not Selected, each the live route at that moment; every Branch Detail story now shows the lifecycle layout.",
      "Removed: Composites/Artifacts/Branches/Branch Detail/Artifact Tab and its Default and Dark stories, which drew the retired Artifact layout. Links to those stories no longer resolve.",
      "Composites/Artifacts/Branches/Branch Detail/Lifecycle Design keeps its stories as the design reference and renders the production lifecycle layout.",
      "Removed from the v1.0 archive: Composites v1.0/Branches/Branch Headline Cards, whose component was retired with the earlier Artifact layout, and Composites v1.0/Branches/Branch Selected Pull Request Workspace with its Switch Loading and Selection Mismatch stories (Nerys Applethwaite, 2026-12-02, ISS-14926 AC-10 and AC-11). The archive is not counted below.",
      "A minor release: fourteen stories are added to an existing Surfaces entry and one Composites entry is removed. Surfaces went from 472 to 486 stories; Composites went from 133 to 132 entries and 1019 to 1017 stories.",
    ],
  },
  {
    version: "13.35.0",
    date: "2026-12-04",
    summary:
      "GitHub issue sync adds source metadata, configuration, conflict and comment destination components.",
    contents: [
      { level: "Primitives", entries: 11, stories: 60 },
      { level: "Composites", entries: 133, stories: 1019 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 472 },
    ],
    changes: [
      "Six GitHub sync components cover repository and Project identity, typed issue metadata, settings, conflicts, comment destinations and pull request attachment.",
      "Issue metadata fixtures use seven repository issues and an observed pull request reference. Project and publication state fixtures are identified as synthetic.",
      "Settings includes an admin team-selection slot. Pull request attachment can offer only the provider relationships its host supports.",
    ],
  },
  {
    version: "13.34.0",
    date: "2026-12-02",
    summary:
      "Added Row Context Menu to Composites/Shared/Artifact List/Grid Table List Surface (1 story).",
    contents: [
      { level: "Primitives", entries: 11, stories: 60 },
      { level: "Composites", entries: 127, stories: 966 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 472 },
    ],
    changes: [
      "Added Primitives/Overlays/Context Menu: With Label (1 story).",
      "Added Row Menu to Surfaces/Artifacts/Documents/Documents List, Surfaces/Your Teams/Project Detail and Surfaces/Labs/My Tasks (3 stories): a right-click on a row opens its menu.",
      "Added Rows Selected to Surfaces/Artifacts/Documents/Documents List, Surfaces/Artifacts/Issues/Issues List, Surfaces/Labs/My Tasks, Surfaces/Your Teams/Project Detail and Surfaces/Your Teams/Projects List (5 stories): a right-click on a selected row opens the menu for the selection.",
      "Removed Composites/Shared/Artifact List/Grid Table Card Compatibility: Default Tree Card, Tree Card Fallback (2 stories); the tree-card fallback retired with gridview-adoption (ISS-14491 AC-8), and Card Compatibility stays.",
      "Removed Surfaces/Artifacts/Sessions/Sessions List: Narrow Card Fallback (1 story); the narrow card arm retired with gridview-adoption (ISS-14491 AC-8), and Narrow keeps the phone-width check.",
      "Removed Composites/Shared/Artifact List/Filtering and Sorting Model: Flag Off (1 story), the retired gridview-adoption toolbar variant (ISS-14491 AC-8).",
      "Added Continuous Scroll stories to Project Detail (ISS-14439) and Branches List (ISS-13709).",
      "Removed the deprecated Failed Session Card story along with the retired Documents card fallback (ISS-14491 AC-8).",
    ],
  },
  ...EARLY_DECEMBER_RELEASES,
  {
    version: "13.32.0",
    date: "2026-12-02",
    summary:
      "Every Details tab's Associated artifacts list shows each related document's and issue's Status and Assignee, drops the Relationship column, since nearly every link reads Produces, and draws an artifact linked more than once as one row (Marisol Ashgrove 2026-11-30, Nerys Applethwaite 2026-12-01, ISS-14863).",
    contents: [
      { level: "Primitives", entries: 11, stories: 59 },
      { level: "Composites", entries: 127, stories: 968 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Composites/Shared/Artifact Detail/Linked Artifact Groups Table: the columns are the artifact, Status and Assignee. A document or issue shows its status mark (the one the Issues and Projects lists draw) and its assignee's avatar and name, or Unassigned; a session leaves both blank; a pull request keeps its lifecycle, now in Status. Below md the assignee is its avatar alone.",
      "New: Composites/Shared/Artifact Detail/Linked Artifact Groups Table/One Row For Two Links. An artifact linked to the page more than once (Produces and Related to) is one row, and its Unlink removes every link a person may remove.",
      "The Issue page's Sub-issues shows the Status and Assignee columns too, so `LinkedArtifactGroupsTable` loses its opt-out (`hideRelationship`); a group its host titles keeps the column labels. Composites/Artifacts/Issues/Issue Detail/Artifact Tab shows one sub-issue unassigned.",
      "Composites/Shared/Artifact Detail/Details Tab and the Document, Session and Branch Details tabs show related issues that are done, in progress and to do, one unassigned. Surfaces/Artifacts/Documents/Document Detail's Details Tab story links the guide to five issues, one of them twice.",
      "A minor release: one Composites story is added. Composites went from 967 to 968 stories.",
    ],
  },
  {
    version: "13.31.0",
    date: "2026-12-02",
    summary:
      'Each artifact list\'s "No <noun> yet" empty state shows the icon its sidebar entry uses (ISS-14495): Documents keeps the document icon, Issues takes the Issues check-square, Project Details the project icon and My Artifacts its copy-check.',
    contents: [
      { level: "Primitives", entries: 11, stories: 59 },
      { level: "Composites", entries: 127, stories: 967 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Artifact List Empty State gains Documents Empty and Issues Empty stories beside Default (Project Details), one per list noun.",
      "Surfaces/Artifacts/Issues/Issues List, Surfaces/Your Teams/Project Detail and Surfaces/Labs/My Artifacts Empty now show their sidebar icon; error and no-match states keep theirs.",
      "A minor release: two Composites stories are added. Composites stay at 127 entries and go from 965 to 967 stories.",
    ],
  },
  {
    version: "13.30.0",
    date: "2026-12-02",
    summary:
      "The desktop invite nudge is an inline card at the bottom of the sidebar instead of a pop-up over the toolbar and breadcrumb (ISS-14699), and it waits while the Getting started card is asking to invite teammates.",
    contents: [
      { level: "Primitives", entries: 11, stories: 59 },
      { level: "Composites", entries: 127, stories: 965 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "New: Surfaces/Onboarding gains Desktop Invite Nudge, Desktop Invite Nudge Sidebar Collapsed and Desktop Invite Nudge Under Getting Started Invite: the Share with your team card in the sidebar footer, waiting while the sidebar is collapsed, and waiting while the Getting started card shows its Invite teammates step.",
      "A minor release: three states are added to an existing surface. Surfaces went from 459 to 462 stories.",
    ],
  },
  {
    version: "13.29.0",
    date: "2026-11-30",
    summary:
      "The session cost card every artifact list's summary row shares (ISS-14615) gets a catalog entry under Shared/Artifact List.",
    contents: [
      { level: "Primitives", entries: 11, stories: 59 },
      { level: "Composites", entries: 127, stories: 965 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New: Composites/Shared/Artifact List/Session Cost Card, with Complete, Measured Zero, Partial, Loading and Unavailable stories.",
      "A minor release: one Composites entry and five stories are added. Composites went from 126 to 127 entries and 960 to 965 stories.",
    ],
  },
  {
    version: "13.28.1",
    date: "2026-11-30",
    summary:
      'A Context Menu primitive (ISS-14491): the artifact lists open their row menu at a right click, or at Shift+F10 or the ContextMenu key on a focused row, in place of the "..." column.',
    contents: [
      { level: "Primitives", entries: 11, stories: 59 },
      { level: "Composites", entries: 126, stories: 960 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New: Primitives/Overlays/Context Menu, with Default, Open, Open From Keyboard and On A Grid Row stories.",
      "A patch release: one Primitives entry and four stories are added. Primitives went from 10 to 11 entries and 55 to 59 stories.",
    ],
  },
  {
    version: "13.28.0",
    date: "2026-11-30",
    summary:
      "A GitHub comment's own provenance on the Branch comments pane (ISS-14517) gets a catalog entry under Branch Detail.",
    contents: [
      { level: "Primitives", entries: 10, stories: 55 },
      { level: "Composites", entries: 126, stories: 960 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New: Composites/Artifacts/Branches/Branch Detail/Branch GitHub Comment Provenance, with Default, Root, Resolved, Link Out Not Granted and Unknown Kind stories.",
      "A minor release: one Composites entry and five stories are added. Composites went from 125 to 126 entries and 955 to 960 stories.",
    ],
  },
  {
    version: "13.27.1",
    date: "2026-11-30",
    summary:
      "The Inbox reads from Inbox V2 alone (ISS-14086): the Liveblocks Inbox is gone, so its archived Composites v1.0/Inbox/Inbox Surface V2 entry is removed and Surfaces/Labs/Inbox draws its states from the Inbox V2 reads.",
    contents: [
      { level: "Primitives", entries: 10, stories: 55 },
      { level: "Composites", entries: 125, stories: 955 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "Removed: Composites v1.0/Inbox/Inbox Surface V2 and its six stories, from the v1.0 archive.",
      "Surfaces/Labs/Inbox keeps its six stories, now answered from the Inbox V2 reads.",
      "The Inbox pill row gains Mark all as read, disabled while nothing is unread (Marisol Ashgrove, 2026-11-30, PRD-837).",
      "Composites/Inbox/Inbox/Inbox List Pane and Inbox Reason Badge stay in preview behind inbox-nav, now that the inbox-v2 flag is retired.",
      "A patch release: only the v1.0 archive loses an entry.",
    ],
  },
  {
    version: "13.27.0",
    date: "2026-11-30",
    summary:
      "Each Inbox notification type's pill takes its tone from the one per-type map (ISS-14487, using the ISS-14505 mapping) in the Inbox v2 row and list as well as the production Inbox row.",
    contents: [
      { level: "Primitives", entries: 10, stories: 55 },
      { level: "Composites", entries: 125, stories: 955 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New: Composites/Inbox/Inbox/Inbox Reason Badge, with Default and All Types.",
      "Surfaces/Inbox/Inbox: the notification type pills in the row and the Default First Pass list use the per-type tones, where every type but Mention was grey.",
      "A minor release: one Composites entry is added. Composites went from 124 to 125 entries and from 953 to 955 stories.",
    ],
  },
  {
    version: "13.26.0",
    date: "2026-11-30",
    summary:
      "A document's Sessions tab, reviewed as one round (Nerys Applethwaite, 2026-11-26): Contributing and Related sessions on one timeline with an All / Contributing only / Related only toggle (ISS-14403), its cost drawn large in the timeline header (ISS-14566), and that cost split by the branches, issues and documents it was attributed to (ISS-14617, design until ISS-14615 delivers the stored shares).",
    contents: [
      { level: "Primitives", entries: 10, stories: 55 },
      { level: "Composites", entries: 124, stories: 953 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "Composites/Artifacts/Documents/Document Detail/Sessions Tab gains Groups: All, Groups: Contributing Only, Groups: Related Only, Groups: No Contributing Sessions, Groups: Single Session and Groups: Empty, over PRD-830's real Sessions tab (19 sessions, 3 contributing). The toggle shows each option's count; a group with no sessions keeps its 0 and cannot be picked.",
      "When the server names a document's contributing sessions, the timeline groups its bars by Contribution by default (Contributing sessions in the brand blue, Related sessions in a softer tint of it, both named in the legend); Owner and Activity phase stay in Group by.",
      "ISS-14566: the timeline header's cost becomes a card. An attributing org sees the document's Attributed session cost large, with the sessions' Estimated session cost and count beside it; the toggle narrows every figure. The card takes the header's right edge alone: the title row carries the count, duration, legend and Group by, and the control row the toggle, the scale and the peak bucket it measures. Sessions Tab adds Cost: All, Contributing Only, Related Only, Partial Data, Measured Zero and Without Stored Shares.",
      "ISS-14617: with stored shares the card opens the cost split by artifact (the document first and marked, the rest by amount, Unattributed on its own row, the rows adding up to Estimated session cost) and each session's own split. Sessions Tab adds Cost: Breakdown Open, Breakdown Contributing Only, Session Breakdown Open and Long List; the shares are illustrative until ISS-14615.",
      "Composites/Artifacts/Session Cost (new): the card's Summary states (stable) and the Breakdown, Session Detail and Optional Header Cost Badge states (experimental).",
      "Round 4 (Nerys Applethwaite, 2026-11-30): the Sessions tab header reads the title with its count and duration, the All / Contributing only / Related only toggle, then the scale with its peak bucket; Group by and its legend take the second row. The legend names every group of the timeline and highlights the ones the visible window draws, where it used to drop the rest. The timeline's colours are the closest Figma primitives (Contributing Brand/Blue, Related Indigo/200, and the chart series), and each conversation bubble in the trace takes the light variant of its session's colour. The cost card keeps the right edge, with Estimated session cost as its own label and value row under the headline figure.",
      "Review fixes (#10235): for an org without attribution the card's figure is the cost of the sessions it counts, as its label says, where it showed the contributing sessions' total under every toggle; Estimated session cost is unavailable only on its own inputs, never a $0.00 that means not computed; equal amounts in the cost split keep one order. The PRD-830 examples keep their real timeline, tokens and costs, with fictional owners and placeholder session titles and text.",
      'When a session has no cost data, the cost card explains the asterisk on both figures with the Branch cost card\'s approved note, "* Calculated from available qualifying Session costs. Activity with unavailable cost is excluded." (Nerys Applethwaite, 2026-11-30).',
      "Round 5 (Nerys Applethwaite, 2026-11-30): the session count and duration move from beside the Sessions title onto the cost card, after the count. On every detail page only the first tab (Artifact, or Session on Session detail) sits on the framed canvas card; Details, Activity and Components on Documents and Issues, Details and Activity on Branch and Session detail, and Details on Agent detail are flat, the way the Sessions and Activity tabs already were.",
      "The Sessions timeline on Branch, Issue and Document detail opens at the latest activity, and a scale change lands there again, where it used to open at the oldest session (Nerys Applethwaite, 2026-11-30).",
      "A minor release: a Composites entry and states are added. Composites went from 123 to 124 entries and 920 to 953 stories.",
    ],
  },
  {
    version: "13.25.0",
    date: "2026-11-29",
    summary:
      "The headline count card every artifact list's summary row shares (ISS-14609) gets a catalog entry under Shared/Artifact List.",
    contents: [
      { level: "Primitives", entries: 10, stories: 55 },
      { level: "Composites", entries: 123, stories: 920 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New: Composites/Shared/Artifact List/Matching Total Card, with Exact, Empty, Loading and Error State stories.",
      "A minor release: one Composites entry and four stories are added. Composites went from 122 to 123 entries and 916 to 920 stories.",
    ],
  },
  {
    version: "13.24.2",
    date: "2026-11-29",
    summary:
      "A selected grid row's outline runs across its pinned lead cells (ISS-14511): the ring is drawn one layer above the sticky star and Name cells instead of under them.",
    contents: [
      { level: "Primitives", entries: 10, stories: 55 },
      { level: "Composites", entries: 122, stories: 916 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New: Primitives/Data Display/Grid Interaction Contract Selected Pinned, a selected row with its lead column pinned.",
      "A patch release: one Primitives story is added. Primitives went from 54 to 55 stories.",
    ],
  },
  {
    version: "13.24.1",
    date: "2026-11-29",
    summary:
      "Avatars show the person's name on hover across the remaining owner, inbox, activity and presence surfaces (ISS-14627). PersonAvatar can draw a glyph in place of the initial, and every avatar stack's `+N` chip is one shared PersonOverflowChip that lists the hidden people on hover.",
    contents: [
      { level: "Primitives", entries: 10, stories: 54 },
      { level: "Composites", entries: 122, stories: 916 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New in Primitives/Data Display/Avatar: Glyph Fallback, a PersonAvatar whose fallback is a glyph instead of the initial, and Overflow Chip, the `+N` chip named by the people it hides.",
      "A patch release: two Primitives stories are added. Primitives went from 52 to 54 stories.",
    ],
  },
  {
    version: "13.24.0",
    date: "2026-11-27",
    summary:
      "Group, Sort and Filter on the list toolbar share one popover (Ottilie Eastwick, 2026-11-19, ISS-14519), the one Group already used: Sort opens as a list of fields and turns into the applied-sorts editor, and Filter keeps its quick filters in the panel with every other filter under Add filter.",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 122, stories: 916 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New: Composites/Shared/Artifact List/Table Toolbar Popover, with Sort Unsorted, Sort Applied, Sort Multiple, Sort One Rule, Filter Empty, Filter Applied, Group Empty and Group Applied.",
      "Sort: unsorted, the popover is a single-select list of fields. Picking one turns the same popover into Applied sorts, one row per rule with its field and direction, Remove, and drag to reorder. Add sort adds a rule that breaks ties in the ones above it, where the list can apply more than one.",
      "Filter: Assigned to me, Hide completed items and My Favorites are chips under Quick filters in the panel. Every other filter, with its count, is under Add filter. Clear empties them all.",
      'Group, Sort and Filter mark what is applied the same way: the label stays Group, Sort or Filter and a circled count follows it, where Group and Sort used to read "Groups: 1" and "Sorts: 2".',
      "A minor release: one Composites entry is added. Composites went from 121 to 122 entries and from 908 to 916 stories.",
    ],
  },
  {
    version: "13.23.0",
    date: "2026-11-25",
    summary:
      "One Board card structure everywhere (ISS-14524): every Board's card reads type icon, identifier over a medium-weight neutral title, then one bottom-aligned row at the foot of the card, the assignee's avatar and the updated date (month and day, the exact time on hover) with priority at the far right, with no names, comment counts or tags, under a semibold lane header. Board examples mix illustrated, initials and unassigned avatars and show only the artifact kinds each board can show.",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 121, stories: 908 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 459 },
    ],
    changes: [
      "New in Composites/Shared/Artifact List/Artifact Board: Long Title, a three-line title beside short ones in one lane. New in Surfaces/Your Teams/Projects List: Board.",
      "Card titles on the shared Artifact Board, Project Detail's board (including its inline title editor), the Documents, Issues and Projects boards, and the My Tasks board use one title style: 14px medium foreground text with a 20px line height, in place of 14px semibold link blue or 13px medium. Titles no longer underline on hover; the card's own hover state marks it.",
      "Identifiers and card fields are 12px muted text on every Board (the Projects and My Tasks boards drop their monospace identifiers), and lane and row headers are 14px semibold with a 13px muted count, set once in the design-system Kanban column header and matched by the Projects board.",
      "Every Board card has one structure, the shared Artifact Board card's: the muted type icon, the identifier over the title, then one row pinned to the bottom of the card: the assignee's avatar, the updated date right after it, and priority at the far right. Every row cell is one avatar high and bottom-aligned, so avatar, date and priority sit on one line, and cards of the same height line their rows up. The avatar carries no name text; the name shows on hover and is the avatar's accessible name, and an unassigned card shows the unassigned avatar, named Unassigned. A card with no priority leaves the right side empty. Comment counts, tags, the kind chip and a status chip that repeats its status lane are gone.",
      "Where the lanes do not already state it (the Artifact Board grouped by anything but status, Project Detail's Unknown lane), status sits on its own line above the row, and Project Detail's optional Collaborators, Related Sessions and Current version columns join that line after it.",
      'The updated date reads month and day ("Aug 27"), with the year only when it is not the current one ("Aug 27, 2025"), on every Board, in place of relative times. Hovering it shows the exact date and time ("Aug 27, 2026 at 3:30 PM"), which is also what a screen reader reads.',
      "Documents and Issues boards draw priority and the avatar row with the shared cells and show the assignee's photo. Project Detail's board always shows its type icon, avatar, updated date and priority, whatever the list's columns. My Tasks drops its tinted icon tile and its kind, priority and status chips for the shared card. The Projects board's completion ring is its icon, and its row is the owner's avatar, updated date and the completion percentage, with priority at the far right.",
      "The Artifact Board, My Tasks Cards, Documents and Issues Board, Projects Board and Project Detail Board View examples use fictional people, a mix of the Storybook's illustrated seed portraits and initials-only avatars, with unassigned cards on every board but My Tasks (whose cards are all the viewer's, drawn as initials), and more varied cards, each showing only artifact kinds the app has there: the Artifact Board, Documents and Issues Board hold PRDs, plans and docs (Documents) and issues (Issues); My Tasks and Project Detail hold PRDs, plans, issues and docs; Projects holds projects. No branches, sessions or deployments. Every priority and none, unassigned cards, updates across months and one from last year, and titles long enough to wrap.",
      "Title activation, the keyboard focus ring and the three-line clamp are unchanged.",
      "A minor release: one Composites and one Surfaces story are added. Composites went from 907 to 908 stories and Surfaces from 458 to 459.",
    ],
  },
  {
    version: "13.22.0",
    date: "2026-11-25",
    summary:
      "The Branch Detail Artifact tab across a branch's life (ISS-6952), for Ottilie's review before implementation, built around three states that read differently at a glance: In Progress, Stale and Merged. Experimental.",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 121, stories: 907 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 458 },
    ],
    changes: [
      "New: Composites/Artifacts/Branches/Branch Detail/Lifecycle Design (Experimental), with In Progress, Stale, Likely To Land, At Risk Of Going Stale, Session Running Quiet, Not Enough Info and Merged, then the edge states Pull Request History Unavailable, Draft Pull Request, Merged Evidence Unavailable, Closed Without Merge, Multiple Pull Requests and Dark.",
      "Each state opens with its current state, drawn as one status glyph and word in every state (no pills), a link to its pull request or branch on GitHub and, while in progress, when it is expected to land or go stale. While a session runs there is no countdown: the line says the session is running, and says how many days the branch has had no activity once that passes three days (Session Running Quiet). That line is the same colour in every state.",
      "Four compact cards sit below it in the same order for every state: the cost (spend so far, potentially wasted once stale, completed cost once merged), tokens with the main model, the branch's age (lead time once merged) and its last activity with the last commit. The header no longer repeats them, so each value appears once on the page.",
      "Below it, every production panel sits in one grid of equal tiles: linked artifacts beside the cost breakdown, the pull request selector (only with no pull request or several), the outcome breakdown when a finished cycle has one, the pull request beside its checks and review, then files. The cost and outcome breakdowns drop the headline figures the cards already show, and their bars are taller.",
      "A minor release: one Composites entry is added. Composites went from 120 to 121 entries and from 894 to 907 stories.",
    ],
  },
  {
    version: "13.21.0",
    date: "2026-11-25",
    summary:
      "One loading look across the app (ISS-14605): every surface the loading audit names now loads the way the list pages do since ISS-14409, with bars in the content's shape and one announced label, and each has a Loading story.",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 120, stories: 894 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 458 },
    ],
    changes: [
      "Surfaces/Dashboard adds Loading: each row keeps its card shape in the loading gradient, and the page announces once.",
      "Surfaces/Artifacts/Branches/Branch Detail adds Files Loading: file-row bars while the rest of the page is usable. Surfaces/Artifacts/Issues/Issues List adds Loading Cells: deferred people and comment cells read their noun on traversal and never announce on their own.",
      "Composites/Inbox/Inbox/Inbox List Pane adds Loading: the list's row shape in the loading gradient instead of a line of text. Surfaces/Inbox/Inbox adds Loading: the tabs and Filter stay, and the list and side view keep their panes as bars.",
      "Every loading page holds its loaded layout, so nothing moves when data lands: Project Detail draws its header actions, toolbar band, filter row, column header and footer; Issues leaves Add New Issue out until the issues land; the Dashboard's KPI, AI Impact, Event Activity and chart cards keep their own frames.",
      "Product: the shared list fallback, the Projects board, the Documents and My Tasks gates, Document detail on web and desktop, desktop's route fallback, the inline diff, artifact tabs, the comments rails, the Activity feed and every dashboard row now use the same loading look.",
      "A minor release because states are added to existing surfaces and a composite. Composites went from 893 to 894 stories, Surfaces from 454 to 458.",
    ],
  },
  {
    version: "13.20.0",
    date: "2026-11-24",
    summary:
      "The open Tag Picker's applied rows (ISS-14003): a row that can remove shows the remove X, and a row that cannot keeps its check.",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 120, stories: 893 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 454 },
    ],
    changes: [
      "Composites/Shared/Artifact Detail/Tag Picker Applied Rows (new): Default and Split Grant.",
      "A minor release because Composites are added. Composites went from 119 to 120 entries and 891 to 893 stories.",
    ],
  },
  {
    version: "13.19.0",
    date: "2026-11-23",
    summary:
      "Sessions project filing gets picker, column and removal feedback states (ISS-13570, ISS-14391). The shared project picker sizes to its content (ISS-14218).",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 119, stories: 891 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 454 },
    ],
    changes: [
      "Surfaces/Artifacts/Sessions/Sessions List: new Move To Project Picker and Owning Project Filed states.",
      "Surfaces/Artifacts/Sessions/Sessions List: new Remove Project One Removed, Remove Project Already Clear, and Remove Project Undo Partial Failure states.",
      "Surfaces/Artifacts/Sessions/Session Detail: new Live Details Project Clearable state.",
      "Composites/Shared/Artifact List: Project Select Popover moves from the v1.0 archive with its nine states.",
      "A minor release: six Surfaces stories are added and one Composite moves out of v1.0.",
    ],
  },
  ...RECENT_PAST_RELEASES,
  {
    version: "8.4.0",
    formerly: "20.0.0",
    date: "2026-10-28",
    summary:
      "Fully rolled-out feature flags are retired to their enabled behavior (PR #9178), so stories that rendered a retired flag's disabled arm are removed. Their story URLs no longer resolve.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 332 },
    ],
    changes: [
      "Removed: Session flagged properties (Sync Never Expected Gate Closed, Claude Reported Cost Gate Closed, Launch Attribution Gate Closed), Session transcript panel (Never Expected Gate Closed), Sessions summary delta slots (Legacy Tones, Neutral Pill Tones).",
      "Branches list linked sessions cell: the count-only Default is removed and Session Chips is renamed Default.",
      "Removed from Composites v1.0/Documents/Document Metadata Bar: Default Flags (1 story), which drew the retired unset-priority flag's disabled arm.",
      "Counts are from 8.3.0 minus the removed Composites story; the Composites v1.0 removal is outside the counts.",
    ],
  },
  {
    version: "8.3.0",
    formerly: "19.1.0",
    date: "2026-10-28",
    summary:
      "The v1.0 baseline becomes the archive: every Deprecated story is left out of the sidebar by default and comes back with the tag filter. Nothing moves, so every v1.0 link keeps working. Lifecycle badges get colours (Nerys, ISS-11363).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 715 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 332 },
    ],
    changes: [
      "Foundations v1.0, Primitives v1.0, Composites v1.0 and Surfaces v1.0 (2,029 stories, all tagged Deprecated) are hidden from the sidebar by default. To open them, click deprecated in the sidebar's tag filter (once shows them below the current Storybook, twice shows only them). Story ids are unchanged.",
      "Sidebar badges: Stable green, Preview sky blue, Experimental orange; Deprecated stays the plain dimmed badge.",
      "Start Here/Introduction explains the archive and how to open it.",
      "Counts are unchanged from 8.2.1: no story ids are added, moved or removed.",
    ],
  },
  {
    version: "8.2.1",
    formerly: "19.0.2",
    date: "2026-10-28",
    summary:
      "The Issue Detail Branch card drops its Description and Storybook preview placeholders: neither has a source, so the card no longer holds a place for them (Nerys, ISS-11363).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 715 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 332 },
    ],
    changes: [
      'Composites/Artifacts/Issues/Issue Detail/Linked Work Card and the Branch section of Surfaces/Artifacts/Issues/Issue Detail: no Description or Storybook preview row and no "Data pending" on the branch card. The Data Sources story no longer lists sources for them.',
      "Counts are unchanged from 8.2.0: no story ids are added, moved or removed, so this is a patch release.",
    ],
  },
  {
    version: "8.2.0",
    formerly: "19.0.1",
    date: "2026-10-28",
    summary:
      "The Document Detail design accounts for attachments (ISS-11363). They sit on the Artifact tab (Nerys, 2026-10-28), not on Details where production lists them today (ISS-12859): Attach files in the canvas toolbar after Paste Markdown, the attached files under the toolbar.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 715 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 332 },
    ],
    changes: [
      "Surfaces/Artifacts/Documents/Document Detail and Composites/Artifacts/Documents/Document Detail/Artifact Tab and Toolbar: Attach files is the last of the toolbar's tools, a paperclip after Paste Markdown (the shipped Attach files button, new iconOnly form), so it stays in reach on a long document. The attached files (a text file, an image with its thumbnail, a PDF) sit under the toolbar, above the body, drawn with the shipped attachment list and delete warning.",
      "Blank Document has nothing attached: no file row. Older Version keeps Attach files in its read-only toolbar and lists the image the latest version pasted, with the Inline badge, and deleting it asks first.",
      "Counts are unchanged from 8.1.0: no story ids are added, moved or removed, so this is a patch release.",
    ],
  },
  {
    version: "8.1.0",
    formerly: "19.0.0",
    date: "2026-10-27",
    summary:
      "Document Details renders on the shared Details sections (ISS-12859), so the old Details code goes: the Artifact Repositories Summary composite is removed (PRD-799 T-23 took the Repositories row off the document page) and Document Metadata Bar loses its Feature story. A major release because stories are removed (TAXONOMY.md, Semver).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 715 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 332 },
    ],
    changes: [
      "Removed from Composites v1.0/Documents: Artifact Repositories Summary (Horizontal, Vertical, Empty Horizontal, Empty Vertical: 4 stories).",
      "Removed from Composites v1.0/Documents/Document Metadata Bar: Feature (1 story). The bar no longer draws repositories or tags.",
      "Composites/Artifacts/Documents/Document Detail/Details Tab shows no Repositories row (PRD-799 T-23), and the Live stories under Surfaces/Artifacts/Documents/Document Detail render the shared Details sections.",
      "Counts are unchanged from 8.0.1: the removed stories sit under the Composites v1.0 root, which the counts leave out.",
    ],
  },
  {
    version: "8.0.1",
    formerly: "18.0.1",
    date: "2026-10-27",
    summary:
      "Records the story removals #9141 (ISS-12856) shipped without a release, and corrects the Surfaces count that 4.1.0 to 5.2.0 carried one story too high because of it (ISS-13047).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 715 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 332 },
    ],
    changes: [
      "Recorded from #9141 (ISS-12856), which stayed at 4.0.0 and should have been a major release: removed Primitives v1.0/Inputs/Star Rating (Default, Interactive, Unavailable, Unavailable Recoverable: 4 stories), Composites v1.0/Documents/Document Rating Section (Default, Interactive, Loading, Stale Version, Empty State: 5), Evaluation Section View (With Results, Empty, Awaiting Results: 3), Judge Result Card View (Passing, Failing, Collapsed, Editable: 4) and Rename Dialog (Default, Saving: 2), and the Surfaces/Workspace Menu/Settings/Plugins story Not Connected. Their story URLs no longer resolve.",
      "Corrections: #9141 landed after 4.0.0 was recorded, so Surfaces went from 330 to 329 stories under the same version. 4.1.0 built its counts on 4.0.0's 330, and every entry from 4.1.0 to 5.2.0 carried the extra story. Measured on the story index at each release, Surfaces held 329 stories at 4.1.0 (recorded 330), 330 at 4.2.0 (recorded 331) and 328 at 5.0.0, 5.1.0, 5.1.1 and 5.2.0 (recorded 329). 5.3.0 measured 328 and has been right since.",
      "Counts are unchanged from 8.0.0 and equal the counts measured from the stories: no story ids are added, moved or removed, so this is a patch release.",
    ],
  },
  {
    version: "8.0.0",
    formerly: "18.0.0",
    date: "2026-10-27",
    summary:
      "Desktop's Plans page is retired (ISS-12983), so its Surfaces entry is removed. Its story URLs no longer resolve.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 715 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 332 },
    ],
    changes: [
      "Removed from Surfaces/Desktop Only: Plans (Default, Loading, Empty, Unavailable, Plan Selected: 5 stories).",
      "Counts are from 7.0.0 minus the removed entry.",
    ],
  },
  {
    version: "7.0.0",
    formerly: "17.0.0",
    date: "2026-10-27",
    summary: "PLN-2125: Remove the Judges feature",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 715 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 57, stories: 337 },
    ],
    changes: ["PLN-2125: Remove the Judges feature"],
  },
  {
    version: "6.8.0",
    formerly: "16.1.0",
    date: "2026-10-26",
    summary:
      "The artifact list's Owner cell becomes its own component, Artifact Owner Editor (ISS-12859), which document Details will share; it gets a story set under Shared/Artifact List.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 716 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 344 },
    ],
    changes: [
      "New entry Composites/Shared/Artifact List/Artifact Owner Editor, Stable: Read Only (the person, no control), Unassigned, and Editable (the person as the picker's trigger).",
      "Counts are from 6.7.0 plus the one new Composites entry and its three stories. A minor release: it adds story ids and moves or removes none.",
    ],
  },
  {
    version: "6.7.0",
    formerly: "16.0.0",
    date: "2026-10-26",
    summary:
      "Search boxes come off the live Documents, Issues, Sessions, Branches and Project Detail list pages (ISS-13102, operator ruling 2026-10-26), so the stories that drove a search there go. A major release because stories are removed (TAXONOMY.md, Semver).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 98, stories: 713 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 344 },
    ],
    changes: [
      "Removed from Surfaces/Artifacts/Documents/Documents List and Surfaces/Artifacts/Issues/Issues List: Live No Matches (1 story each), which typed into the removed search box.",
      "Composites/Your Teams/Project Detail/Project Artifact List: Filtered Descendant now reaches its matching descendant through the Status filter instead of the removed search box; the story id is unchanged.",
      "Removed from Composites v1.0/Documents/Documents Summary Cards: Counted From Rows Shown (1 story), the over-long search term's row-counted fallback, which no list can reach without a search box.",
      "Removed from Surfaces v1.0/Documents/Listing: No Search Results and Stale, No Search Results (2 stories); the listing's toolbar has no search box.",
      "Counts are from 6.6.1 less the two current-root stories above; no entry is added or removed.",
    ],
  },
  {
    version: "6.6.1",
    formerly: "15.0.1",
    date: "2026-10-26",
    summary:
      "The Documents, Issues and Branches lists have no search box in their toolbar, like Sessions (Ottilie's review with Nerys, 2026-10-26); global search in the main navigation replaces it (PRD-798 L-06).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 98, stories: 713 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "Surfaces/Artifacts/Documents/Documents List and Issues/Issues List (design): the toolbar starts with the date toggle; the Filter items box is gone, and nothing filters the rows by text. The Default plays check there is no search box.",
      "Surfaces/Artifacts/Branches/Branches List: the shared toolbar no longer gets a search control (`BranchesListToolbarV2`), so no box shows even with gridview-adoption on, and a ?search= term from an old link or saved view no longer filters the rows. The Default play checks there is no search box.",
      "Counts are unchanged from 6.6.0: no story ids are added, moved or removed, so this is a patch release.",
    ],
  },
  {
    version: "6.6.0",
    formerly: "15.0.0",
    date: "2026-10-26",
    summary:
      "Issue Detail follows the issue comment ruling (ISS-12581, Nerys 2026-10-26): an issue's rail holds ClosedLoop's own comments only, since GitHub comments show on Branch detail, and the Linear import stories are gone, Linear having been dropped (PRD-799 T-20). A major release because two story URLs are removed.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 98, stories: 713 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "Surfaces/Artifacts/Issues/Issue Detail/Imported From GitHub: still Synced with GitHub, but its rail shows the issue's own ClosedLoop comments; the GitHub comment thread is gone. Its play checks that no GitHub-labelled thread is in the rail.",
      "Removed: Surfaces/Artifacts/Issues/Issue Detail/Imported From Linear and Composites/Artifacts/Issues/Issue Detail/Issue Card/Imported From Linear (surfaces-artifacts-issues-issue-detail--imported-from-linear, composites-artifacts-issues-issue-detail-issue-card--imported-from-linear).",
      "Counts are from 6.5.0 less the two removed stories.",
    ],
  },
  {
    version: "6.5.0",
    formerly: "14.3.0",
    date: "2026-10-26",
    summary:
      "The Document and Issue design pages take ISS-12857's one document header: favorite and the document actions menu after the breadcrumb. The document canvas toolbar gets the shipped Publish, last, and Document Detail gains an Unsaved Changes story (ISS-12574, ISS-12576).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 98, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 347 },
    ],
    changes: [
      "Surfaces/Artifacts/Documents/Document Detail and Surfaces/Artifacts/Issues/Issue Detail, and their Page Header composites: favorite and the actions menu (Export Markdown, Copy Markdown, Restore Version on an older version, Move to Project, Delete) follow the breadcrumb. The menu is the one Document Detail Header draws (`DocumentDetailActionsMenu`, ISS-12857); the star is the shipped favorite star.",
      "Document Detail's canvas toolbar: the shipped Publish (`PublishVersionButton`, from `VersionActionsToolbar`) sits last, after the version control. It is off with nothing to publish and leaves the toolbar on an older, read-only version. An issue has no versions, so its toolbar has no Publish.",
      "New story Surfaces/Artifacts/Documents/Document Detail/Unsaved Changes: Publish is on; publishing saves the edits as the new latest version (v5 to v6) and Publish goes off.",
      "Counts are from 6.4.0 plus the one new Surfaces story. A minor release: it adds a story id and moves or removes none.",
    ],
  },
  {
    version: "6.4.0",
    formerly: "14.2.0",
    date: "2026-10-26",
    summary:
      "Session detail gets the one-session share entry point (ISS-12534) and the shared session's audience (ISS-12536), as Composites under Artifacts/Sessions beside the share review sheet. Both are Experimental: design-only, with no live counterpart yet.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 98, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "New in Composites, tagged Experimental: Artifacts/Sessions/Session Share Entry Point (Default, Opens Share Review, Already Shared Explained, Policy Uploads Explained, Already Shared Hidden, In Session Detail, Default Dark, In Session Detail Dark: 8 stories). It opens the ISS-12533 share review sheet from session detail's title row, and is hidden or replaced by the host's note when the session is already shared or the policy already uploads it.",
      "New in Composites, tagged Experimental: Artifacts/Sessions/Session Share Audience Indicator (Only Me, Organization, Unknown, In Session Detail, Unknown Dark, In Session Detail Dark: 6 stories). An unreported audience renders an explicit unknown state, never a guessed one.",
      "Every string in both is a placeholder awaiting an owner source, except the reused Cancel label.",
      "Counts are measured from the story index against main at 6.3.0: two more Composites entries and fourteen more stories. A minor release: it adds story ids and removes none.",
    ],
  },
  {
    version: "6.3.0",
    formerly: "14.1.0",
    date: "2026-10-26",
    summary:
      "A new Document Detail Header composite: the one header for every document type, with the Documents trail, the slug and title, favorite, the actions menu and the comments toggle.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 96, stories: 700 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "New in Composites/Artifacts/Documents/Document Detail, tagged Preview: Document Detail Header (Default, In Project, Historical Version and Comments Closed: 4 stories).",
      "Counts are from 6.2.2 plus the new entry and its four stories.",
    ],
  },
  {
    version: "6.2.2",
    formerly: "14.0.0",
    date: "2026-10-26",
    summary:
      "The compute-target row, card, security badge, sync table and Context Cards are removed with the compute-target feature (ISS-12784), so their v1.0 stories go too. A major release because stories are removed (TAXONOMY.md, Semver); the current roots are unchanged.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 95, stories: 696 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "Removed from Composites v1.0/Compute: Compute Target Card (Protected Online, Upgrade Available Offline: 2 stories), Compute Target Row (Owned, Owned Offline, Shared By Another Owner: 3 stories), Compute Target Sync Table (Default, Empty: 2 stories) and Desktop Security (Default: 1 story). Compute Target Row's Shared By Another Owner, kept in 3.4.8 until ISS-12450, goes with the row.",
      "Removed from Composites v1.0/Agents/General: Context Cards (Corrected Semantics, No Targets: 2 stories).",
      "Counts are from 6.2.1; no current-root entry or story changed.",
    ],
  },
  {
    version: "6.2.1",
    formerly: "13.2.1",
    date: "2026-10-26",
    summary:
      "Issues show one person field, Owner, with their Collaborators beside it, as the live Issues list does: the Issues List design and the Issue Details tab drop the separate Assignee (Nerys, 2026-10-26). Document and Issue Details drop the Repositories row (PRD-799 T-23).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 95, stories: 696 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "Surfaces/Artifacts/Issues/Issues List (design): the columns are Status, Priority, Branch, Owner, Collaborators, Comments, Updated and Tags. Assignee is gone; Owner reads the assignee, as the live lists read it, so the Owner filter and grouping agree with the cell (DI-13, ISS-12587).",
      "Composites/Shared/Artifact Detail/Details Tab and the Details tab of Surfaces/Artifacts/Issues/Issue Detail: an Issue's Artifact details show Owner, then Collaborators; the Assignee row is gone. The Issue story's play checks it.",
      "Document and Issue Details: no Repositories row. Kerensa's PRD-799 revision of 2026-10-21 (T-23) took it off Details; the Document story's play now checks it is absent (DI-03 follow-up, ISS-12572; DI-05, ISS-12574).",
      "Counts are unchanged from 6.2.0: no story ids are added, moved or removed, so this is a patch release.",
    ],
  },
  {
    version: "6.2.0",
    formerly: "13.2.0",
    date: "2026-10-26",
    summary:
      "The session share review sheet (data preview, audience, confirm or cancel) gets a Composites entry under Artifacts/Sessions, on the design-system Sheet and ISS-12532's upload states (ISS-12533). It is Experimental: design-only, with no live counterpart yet.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 95, stories: 696 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "New in Composites, tagged Experimental: Artifacts/Sessions/Session Share Review Sheet (Default, Organization Audience, Cancelled, Share Flow, Default Dark, Organization Audience Dark: 6 stories). Its stories reuse the approved Cancel label; every other slot is a placeholder awaiting an owner source on the ticket.",
      "The sheet's audience choice (only me, the default, or the organization) reads the shared `ShareAudience` from `shared/lib/share-audience.ts` (ISS-12535).",
      "Counts are measured from the story index against main at 6.1.0: one more Composites entry and six more stories. A minor release: it adds story ids and removes none.",
    ],
  },
  {
    version: "6.1.0",
    formerly: "13.1.0",
    date: "2026-10-24",
    summary:
      "Table Bulk Actions gets a current entry, with a Labeled story for the bar of labeled buttons.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 94, stories: 690 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Table Bulk Actions: new entry with the stories Default (the rail) and Labeled, where an action carrying both controls draws its labeled one (ISS-13067).",
      "Counts are measured from the story index.",
    ],
  },
  {
    version: "6.0.0",
    formerly: "13.0.0",
    date: "2026-10-24",
    summary:
      "The Documents & Issues design lands together (Nerys, 2026-10-23): the Issues and Documents lists and the Document page gain their states, the lists take their live pages' toolbar and a pinned first column, the document canvas gets its version control, and the sidebar follows the target app sidebar, with Documents and Issues under Artifacts. A major release because the moved pages' story URLs change.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 93, stories: 688 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 59, stories: 346 },
    ],
    changes: [
      "The Global Nav every Surfaces page renders: Artifacts is Documents, Issues, Sessions, Branches; Labs is Search, Inbox, My Tasks, Agents, Packs. Insights, Lost work and TokenOps waste are no longer in it.",
      "Surfaces, Patterns and Composites: Labs/Documents/* and Labs/Issues/* move to Artifacts/Documents/* and Artifacts/Issues/*, ahead of Sessions and Branches. Their links move from *-labs-documents-* and *-labs-issues-* to *-artifacts-documents-* and *-artifacts-issues-*. They stay Preview until approved.",
      "Surfaces/Labs/Insights, Lost work and TokenOps waste move to Surfaces/Other Pages (surfaces-other-pages-*); their pages no longer highlight a sidebar item. They are tagged Stable (they render the live routes): Preview is kept for Labs and for the Documents and Issues pages under Artifacts until they are approved, which check:story-rules now allows.",
      "Document and Issue Detail/Page Header: Add comment opens the comments rail instead of doing nothing.",
      "Surfaces/Artifacts/Documents/Documents List and Issues/Issues List (design): the toolbar is the live pages' own: search, the date toggle and Filters; List / Board, Sort, Group, Options, the saved views and Add field. Every control works on the fixture rows, and Board shows the live board.",
      "Documents and Issues List (design): the toolbar sits in the list surface's own band, as on Sessions and Branches, with no second rule or padding under the filters and actions; the Documents header's Add document is the small button the live header uses.",
      "Every list page keeps its first column in place while the table scrolls, as Sessions does: Documents and Issues List (design) pin it, and the Branches List stories turn on Branches' own pinned-Name flag. On any pinned table the header's bottom rule now runs under the pinned cells (it stopped at them on Sessions) and the header keeps the pinned column's right edge while scrolled (shared GridTableV2 header).",
      "New Composites/Artifacts/Documents/Document Detail/Version Control (DI-06): the shipped version dropdown and Restore, extended for an older version (Read-only, Back to latest, Restore). Stories: Default, Choosing An Older Version, Older Version, Returning To Latest, Restored, New Version Published, Single Version, Dark.",
      "Surfaces/Artifacts/Documents/Document Detail: new Older Version story. The text controls leave the toolbar while an older version is read-only.",
      "Session, Branch, Document and Issue Detail: the page fills the app frame instead of the window, so the Artifact tab's canvas card keeps 16px below it on every page (it ran 16px past the frame's bottom on Session, Branch and Issue) and the comments rail's Comment button is no longer clipped.",
      "Surfaces/Artifacts/Documents/Documents List: the design adds Related Sessions after Collaborators (the shipped cell, on example sessions), and the Comments header says it counts threads, not replies. New stories Stale (the live list's refresh-failed notice over its rows), Live No Matches, Live Board and Live Grouped By Status.",
      "New Composites/Artifacts/Documents/Documents List/Count Card (DI-12): the one metric card on the Documents and Issues lists, with Documents, Loading (a skeleton, never a false zero), Issues and Dark.",
      "Surfaces/Artifacts/Documents/Document Detail: new design stories Text Comment (a highlighted passage with its thread in the rail), Blank Document (Untitled document at version 1, ready to write) and Desktop Signed Out (what is missing and a Sign in button). New live stories Live Loading, Live Not Found and Live Error.",
      "Surfaces/Artifacts/Issues/Issues List: the design shell's Branch column shows each issue's linked branch in the issue page's own state chip (In progress, In review, Merged, Closed without merge), with a count when there are several.",
      "Surfaces/Artifacts/Issues/Issues List: new live stories Live Loading, Live Empty, Live No Matches, Live Error, Live Board, Live Grouped By Project and Live Narrow, on one issue per issue status across two projects. Live now shows that data too.",
      "Composites/Artifacts/Issues/Issue Detail/Linked Work Card gains controls: the branch state (In review, In progress, Merged, Closed without merge, Unconfirmed, several branches, none) and the data-source labels.",
      'Docs pages in dark mode: the props table\'s category bands (Size, Identity, State…) no longer show their hidden "Hide … items" toggle text over the category name.',
      "Documents and Issues List (design): the date toggle filters the rows by when each was last updated, as on the live pages, so the 7-day default leaves out older rows; Options also shows and hides the Issues list's Branch column (and Assignee). Sort uses the live comparators: Status in lifecycle order (Backlog before To do), unknown statuses last, and versions by their numbers (v1.9 before v1.10).",
      "Correction (ISS-13048): 3.13.0 should have been a major release. Its three retitles (Future (Not For Build), Inline Name Cell and Activity Brief) changed those stories' URLs, as its own entry says.",
      "Correction (ISS-13048): the 4.2.0 Surfaces count was 330 stories, not 331, so 5.0.0 and 5.1.0 were one high too. Person Avatar is now one catalog entry, Avatar, instead of two.",
      "Counts are measured from the story index.",
    ],
  },
  ...V11_RELEASES,
  {
    version: "4.1.0",
    formerly: "9.0.0",
    date: "2026-10-22",
    summary:
      "This retitle changes the story id, which is exactly the broken-link case that history exists to record.",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 89, stories: 654 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 60, stories: 330 },
    ],
    changes: [
      "Composites v1.0/App Shell/Prototype Scenario Panel moves to Composites/Shared/Prototype Tools/Prototype Scenario Panel. Its links move from composites-v1-0-app-shell-prototype-scenario-panel--* to composites-shared-prototype-tools-prototype-scenario-panel--*.",
      "Prototype Scenario Panel: Deprecated → Experimental.",
      "Counts are from 4.0.0 plus the moved entry and its four stories.",
    ],
  },
  {
    version: "4.0.0",
    formerly: "8.0.0",
    date: "2026-10-22",
    summary:
      "The web security-upgrade page is removed with the compute-target feature (ISS-12784), so its Surfaces entry is removed. Its story URLs no longer resolve.",
    contents: [
      { level: "Primitives", entries: 7, stories: 38 },
      { level: "Composites", entries: 88, stories: 650 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 60, stories: 330 },
    ],
    changes: [
      "Removed from Surfaces/Workspace Menu/Settings: Security Upgrade (Default, Loading, Already Protected, Target Not Found, Command Failed: 5 stories).",
      "Counts are from 3.13.0 minus the removed entry.",
    ],
  },
  ...V3_LATER_RELEASES,
  PRD725_RELEASE,
  {
    version: "3.4.8",
    formerly: "4.0.0",
    date: "2026-10-21",
    summary:
      "The compute-target popover and target sharing are removed from the product (ISS-12617), so their v1.0 stories go too. A major release because a story is removed (TAXONOMY.md, Semver); the current roots are unchanged.",
    contents: [
      { level: "Primitives", entries: 4, stories: 23 },
      { level: "Composites", entries: 81, stories: 564 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 61, stories: 321 },
    ],
    changes: [
      "Composites v1.0/App Shell/Shell Sidebar loses With Footer, whose only content was the static Compute: Local row.",
      "Composites v1.0/Compute/Compute Target Card and Compute Target Row no longer show the Share with team switch; Compute Target Row's Shared By Another Owner story stays until ISS-12450.",
      "Counts are taken against main at 3.4.7; no current-root entry or story changed.",
    ],
  },
  ...V3_RELEASES,
  ...V2_RELEASES,
] as const;

const VersionHistoryPage = () => (
  <div className="mx-auto flex max-w-3xl flex-col gap-8 p-6">
    <header className="space-y-2">
      <p className="font-medium text-muted-foreground text-sm uppercase tracking-[0.2em]">
        Start Here
      </p>
      <h1 className="font-semibold text-3xl tracking-tight">Version history</h1>
      <p className="max-w-2xl text-muted-foreground text-sm">
        Current version: <code>v{packageJson.version}</code>. Each release lists
        what changed since the one before it, newest first.
      </p>
    </header>

    {RELEASES.map((release) => (
      <section
        aria-labelledby={`release-${"releaseId" in release ? release.releaseId : release.version}`}
        className="space-y-4 rounded-lg border bg-card p-4 shadow-sm"
        key={"releaseId" in release ? release.releaseId : release.version}
      >
        <div className="flex flex-wrap items-baseline gap-2">
          <h2
            className="font-semibold text-xl tracking-tight"
            id={`release-${"releaseId" in release ? release.releaseId : release.version}`}
          >
            v{release.version}
          </h2>
          {"formerly" in release ? (
            <span className="text-muted-foreground text-xs">
              formerly v{release.formerly}
            </span>
          ) : null}
          <time
            className="ml-auto text-muted-foreground text-sm"
            dateTime={release.date}
          >
            {release.date}
          </time>
        </div>
        <p className="text-muted-foreground text-sm">{release.summary}</p>

        <table className="w-full text-sm">
          <caption className="sr-only">
            What v{release.version} contains, per level
          </caption>
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="py-1 font-medium" scope="col">
                Level
              </th>
              <th className="py-1 text-right font-medium" scope="col">
                Entries
              </th>
              <th className="py-1 text-right font-medium" scope="col">
                Stories
              </th>
            </tr>
          </thead>
          <tbody>
            {release.contents.map((row) => (
              <tr className="border-b last:border-0" key={row.level}>
                <th className="py-1 text-left font-normal" scope="row">
                  {row.level}
                </th>
                <td className="py-1 text-right tabular-nums">{row.entries}</td>
                <td className="py-1 text-right tabular-nums">{row.stories}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <ul className="list-disc space-y-1 pl-5 text-sm">
          {release.changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </section>
    ))}
  </div>
);

// No controls: the page renders the fixed release history and takes no props.
const meta = {
  title: "Start Here/Version History",
  tags: ["stable"],
  component: VersionHistoryPage,
  parameters: {
    controls: {
      disable: true,
    },
  },
} satisfies Meta<typeof VersionHistoryPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const VersionHistory: Story = {
  name: "Version History",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const headings = canvas.getAllByRole("heading", { level: 2 });
    await expect(headings[0]).toHaveTextContent(`v${packageJson.version}`);
    const versions = headings.map((heading) =>
      parseReleaseVersion(heading.textContent ?? "")
    );
    for (const [index, version] of versions.slice(1).entries()) {
      await expect(compareReleaseVersions(versions[index], version)).toBe(1);
    }
  },
};

function parseReleaseVersion(text: string): readonly number[] {
  const match = RELEASE_HEADING_PATTERN.exec(text.trim());
  if (!match) {
    throw new Error(`Version History heading is not a release: ${text}`);
  }
  return match.slice(1).map(Number);
}

function compareReleaseVersions(
  newer: readonly number[] | undefined,
  older: readonly number[]
): number {
  for (const [index, part] of older.entries()) {
    const difference = (newer?.[index] ?? 0) - part;
    if (difference !== 0) {
      return Math.sign(difference);
    }
  }
  return 0;
}

const RELEASE_HEADING_PATTERN = /^v(\d+)\.(\d+)\.(\d+)$/;
