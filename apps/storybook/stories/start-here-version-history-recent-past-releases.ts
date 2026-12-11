export const RECENT_PAST_RELEASES = [
  {
    version: "13.18.0",
    date: "2026-11-23",
    summary:
      "Issues navigation, the V2 Issues list and detail, and the shared creation composers run without their retired flags (ISS-14352, ISS-14353, ISS-14354). Issue Detail shows attachments and collapsible linked groups, and Project Detail and My Tasks use the shared Issue composer (ISS-14370, ISS-14372, ISS-14373).",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 118, stories: 882 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 448 },
    ],
    changes: [
      "Composites/Shared/Artifact List: Artifact Creation Dialog, Artifact Type Picker and Creation Field Pill move from Preview to Stable. Creation Field Pill adds Loading.",
      "Composites/Shared/Artifact Detail/Linked Artifact Groups Table adds Collapse And Expand Group. Composites/Artifacts/Issues/Issues List/Issue Creation Dialog adds Remembers Last Project.",
      "Surfaces/Artifacts/Issues/Issues List adds Live Continuous Scroll and Live Sorted Pages. Continuous scroll keeps its range and page-size control; the sorted pager keeps its page numbers (ISS-13707).",
      "Surfaces/Artifacts/Issues/Issue Detail adds Live With Attachments and removes the retired Issues V2 Off state.",
      "Surfaces/Labs/My Tasks: the Empty story opens the Issue composer.",
    ],
  },
  {
    version: "13.17.1",
    date: "2026-11-23",
    summary:
      "One gold favorite star across the app (ISS-14510): a favorite reads gold wherever it appears, and the Favorite Button moves out of the v1.0 baseline into Primitives as the star to use.",
    contents: [
      { level: "Primitives", entries: 10, stories: 52 },
      { level: "Composites", entries: 118, stories: 879 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 446 },
    ],
    changes: [
      "Moved: Primitives v1.0/Actions/Favorite Button is now Primitives/Actions/Favorite Button, stable, with Unselected, Selected, Pending, Disabled, Default Size and Custom Labels. Default and Active are renamed Unselected and Selected.",
      "Every selected favorite star uses one gold fill and stroke: the Favorite Button, the grid's favorite column, the project row menu's Remove from Favorites, and the bulk bar's Favorite on Sessions, Documents and Projects once every selected row is a favorite. The Project Detail header's star, which was black, is now the Favorite Button.",
      "The Favorite Button gains `disabled`, for a toggle that is unavailable for a reason other than a pending change, such as an archived project.",
      "A patch release: one primitive moves from the v1.0 baseline into Primitives. Primitives went from 46 to 52 stories.",
    ],
  },
  {
    version: "13.17.0",
    date: "2026-11-23",
    summary:
      "The production Inbox's resolved threads (Marisol Ashgrove, 2026-11-19, ISS-14492): a resolved thread's closed row is one muted line with a Resolved tag, as in the Inbox design, and no longer counts toward the unread number.",
    contents: [
      { level: "Primitives", entries: 9, stories: 46 },
      { level: "Composites", entries: 118, stories: 879 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 446 },
    ],
    changes: [
      "New: Composites/Inbox/Inbox/Inbox List Pane, the production Inbox list (behind inbox-v2), with Default and Resolved Thread.",
      "A resolved thread's closed row shows its artifact, a Resolved tag and its time on one muted line, with no reason, project or replies tags, snippet or unread dot, even while unread. Opened, it shows the conversation and the resolved footer with Reopen as before.",
      "The replies tag counts only replies other people posted since the row was last read; the viewer's own replies, from the app or their linked GitHub account, never count.",
      "A minor release: one Composites entry is added. Composites went from 877 to 879 stories.",
    ],
  },
  {
    version: "13.16.0",
    date: "2026-11-23",
    summary:
      "My Artifacts becomes its own page under Labs, the design that replaces My Tasks (PRD-852, ISS-14623): every artifact the user owns on the shared artifact grid, newest assignment first, with new assignments marked and counted beside My Artifacts in the sidebar. The Inbox design loses its My Artifacts and Owned by me tabs, and Direct mentions is @Mentioned.",
    contents: [
      { level: "Primitives", entries: 9, stories: 46 },
      { level: "Composites", entries: 117, stories: 877 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 446 },
    ],
    changes: [
      "New: Surfaces/Labs/My Artifacts, with Default, Empty, No Results, New Assignments and Mark Seen. The page uses the grid Project Detail uses, with Project and Assigned on shown by default and the newest assignment first; an artifact with no project shows a dash in Project, and one with no known assignment date shows a dash in Assigned on and sorts last. Hide completed items starts off, so completed artifacts are listed too; the shared grid gains `hideCompletedByDefault` for this, and every other list keeps it on.",
      "All | New assignments leads the toolbar where Project Detail puts its tabs. A new assignment has a dot before its title, named New assignment for screen readers, until the user opens it or selects it and chooses Mark seen in the selection bar; opening the page alone leaves it new, and an artifact the user created is never new. The sidebar shows My Artifacts in place of My Tasks with the new-assignment count, beside the Inbox's own unread count.",
      "Rows select by click and by dragging across them, as on Documents, Issues and Project Detail, and the selection bar offers their actions under their words: Favorite, Assign owner, Change Status, Add Tag and Move to Project, then Mark seen while a new assignment is selected.",
      "Status cells: a status that cannot be changed here (set outside Closedloop or automatically) now lines up with the editable ones in the same column, on every list.",
      "Removed: Surfaces/Inbox/My Artifacts, the My Artifacts tab of the Inbox design, and the Inbox Owned By Me story. The Inbox design's tabs are All, @Mentioned, Bookmarked and Archived.",
      "A minor release: My Artifacts moves from the Inbox to Labs, so the number of Surfaces entries is unchanged, and states are added to and removed from existing surfaces. Surfaces went from 447 to 446 stories.",
    ],
  },
  {
    version: "13.15.0",
    date: "2026-11-23",
    summary:
      "Resolved threads in the Inbox design (Marisol Ashgrove, 2026-11-19, ISS-14492): a resolved thread collapses to one muted line, and the user's own replies, from their linked GitHub account too, no longer count as replies.",
    contents: [
      { level: "Primitives", entries: 9, stories: 46 },
      { level: "Composites", entries: 117, stories: 877 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 447 },
    ],
    changes: [
      "New in Surfaces/Inbox/Inbox: Resolved Thread and Resolved Thread Open.",
      "A resolved thread shows its artifact, a Resolved tag and its time on one muted line, with no new dot, replies count, message preview or card stack, and does not count on the sidebar's Inbox item. Opened, it shows the conversation and the resolved footer with Reopen. Resolving a thread reads it; reopening leaves it read.",
      "The user's own reply, written in the app or from their linked GitHub account, is never new to them and never counts in the replies tag. DOC-184 now shows 1 reply: Pascoe Birchall's, not the user's own.",
      "A minor release: states are added to an existing surface. Surfaces went from 445 to 447 stories.",
    ],
  },
  {
    version: "13.14.0",
    date: "2026-11-21",
    summary:
      "Every Surfaces story is the page the app ships (Nerys, 2026-11-20, ISS-14409): the design-preview Defaults and the Live stories of Documents, Issues, Session, Branch, Document and Issue Detail become one set on the real page, and every list and detail page loads in its own structure.",
    contents: [
      { level: "Primitives", entries: 9, stories: 46 },
      { level: "Composites", entries: 117, stories: 877 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 445 },
    ],
    changes: [
      "Surfaces/Artifacts: Documents List, Issues List, Document Detail, Issue Detail, Session Detail and Branch Detail render the shipped route page in every story. The Live stories are renamed without the prefix (Live Loading is Loading) and replace the design-preview story of the same state; design-only states are rebuilt on the real page where the page has them.",
      "Removed, because the shipped page has no such state: Issues List Infinite Scroll (the page paginates), Issue Detail Editing, Imported From GitHub, Both Comment Types and Future Other Links, Document Detail Desktop Signed Out, and Branch Detail Files Connect Pending.",
      "Issue Detail: Default is the Issues v2 page; the page without that flag is Issues V2 Off.",
      "Surfaces/Your Teams/Project Detail: new Empty story, a project with no artifacts.",
      "Loading: list pages keep their summary cards, toolbar, column headers and widths, with gradient bars in place of values; detail pages keep their header, tabs and comments rail. Each page's loading cards are as tall as its loaded cards, Project Detail's opening state included, and the Documents and Issues Default stories show their cost figures instead of a failed read.",
      "Filters: Sessions and Branches name their filter button Filters with the shared count badge, the Sessions filter menu applies a pick in Storybook, and the active filter row fades and slides open.",
      "Tables: a table's first element starts 16px in: the favorite star, or the Name column on a table without one (or where no row can be starred). Lists with ordering controls draw the drag handle in the 16px gutter before the star, so Sessions, Documents, Issues, Branches and Project Detail line up. The Name column's content starts at its header label's inset, and a tree reserves its expand arrow's space only when a row has children. Sessions rows lead with the Sessions icon, as Documents, Issues and Branches rows lead with theirs. Rows select by click and by dragging across them, so the rows have no selection checkbox.",
      "Primitives/Data Display/Tables/Grid Table V2 Hover Select Rail is now Grid Table V2 Leading Rail, with the stories Default and With Drag Handle (Selected removed). Composites/Shared/Artifact List/Grid Table List Surface: Hover Select Rail, Hover Select Rail Selected and Hover Select Rail With Drag Handle removed.",
      "A minor release: states are added to and removed from existing surfaces. Surfaces went from 462 stories to 445, Composites from 880 to 877 and Primitives from 47 to 46.",
    ],
  },
  {
    version: "13.13.0",
    date: "2026-11-19",
    summary:
      "Stories for a locked pager while the next page loads (ISS-13467): the My Tasks footer with its range readout withheld, the shared footer holding its last readout hidden, and the shared pager keeping its page numbers. Each shared entry opens with its settled Default. The shared footer also wraps its row at 640 px, and the Artifact List Shell footer stacks at 390 px.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 117, stories: 880 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "New in Composites/Labs/My Tasks/My Tasks Pagination Footer: Locked.",
      "New in Composites/Shared/Artifact List/Table Pagination Footer: Default, Locked Without Readout, Wrapped.",
      "New in Composites/Shared/Artifact List/Table Pagination: Default, Locked On Requested Page, Narrow.",
      "New in Composites/Shared/Artifact List/Artifact List Shell: Narrow.",
      "A minor release because Composites entries are added. Composites went from 872 to 880 stories.",
    ],
  },
  {
    version: "13.12.0",
    date: "2026-11-19",
    summary:
      "The shared Artifact Detail header gains identity slots, for the Agent detail on the shared header (Marisol Ashgrove, 2026-11-18, ISS-14250).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 872 },
      { level: "Patterns", entries: 13, stories: 72 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Patterns/Shared/Artifact Detail: new Identity Slots story. The header draws an eyebrow, a title with an adornment and a truncating subtitle above the tab bar, on every tab.",
      "A minor release: one Patterns story is added.",
    ],
  },
  {
    version: "13.11.0",
    date: "2026-11-19",
    summary:
      "Project Detail lines up with the other list pages (Nerys, 2026-11-19, ISS-14409): its tabs and Filters lead the toolbar row, the toolbar folds into View when the row does not fit, the row actions menu is removed, and the list ends in the shared pagination footer.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 872 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Removed Composites/Your Teams/Project Detail/Project Artifact List: Row Menu Manual Order (1 story), because the table no longer has a row actions menu. Rows Per Page Ladder now reads the shared footer's options.",
      "Surfaces/Your Teams/Project Detail: the tabs sit in the toolbar row before Filters, Add field leaves the toolbar for the table's column header, a read-only Branch status lines up with the editable ones, and the summary cards render as they do in the app.",
      "The Filters button's count badge centres its number.",
      "A minor release because a Composites story is removed. Composites went from 873 stories to 872.",
    ],
  },
  {
    version: "13.10.0",
    date: "2026-11-19",
    summary:
      "The document Sessions tab no longer draws a Contributing and Related sessions table above its timeline (ISS-14441).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 873 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Removed Composites/Artifacts/Documents/Document Detail/Document Sessions Tab Groups: Both Groups, Empty, Contributing Only, Related Only, One Group Collapsed (5 stories).",
      "A minor release because a Composites entry is removed. Composites went from 115 entries and 878 stories to 114 entries and 873 stories.",
    ],
  },
  {
    version: "13.9.0",
    date: "2026-11-18",
    summary:
      "The shared Group menus cap to what a list can render, for the Agents list on the shared toolbar (Marisol Ashgrove, 2026-11-18, ISS-14241).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 115, stories: 878 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Table Group Menu: new, with Default, Single Level and Fixed Order. Single Level offers no subgroup; Fixed Order offers no group order.",
      "A minor release: one Composites entry and three stories are added.",
    ],
  },
  {
    version: "13.8.2",
    date: "2026-11-17",
    summary:
      "The guided onboarding download step offers no skip (Marisol Ashgrove, 2026-11-17, ISS-14381).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 875 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Composites v1.0/Onboarding/Guided Onboarding Dialog: Desktop Download Skippable and Desktop Download Before Eligibility Reports are removed, because the step no longer has a skip. Desktop Download Required now asserts that neither Skip for now nor Continue without installing renders.",
      "A patch release: two stories are removed from the v1.0 archive.",
    ],
  },
  {
    version: "13.8.1",
    date: "2026-11-17",
    summary:
      "Inbox v2 threads (Nerys, 2026-11-17, ISS-14014): new comments carry a subtle accent and earlier ones read muted, the replies badge counts only new replies, and a thread over ten comments keeps its earlier comments collapsed until expanded.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 875 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "Surfaces/Inbox/Inbox: an open thread marks the comments posted since it was last read with a thin accent bar and mutes the earlier ones, and the open row keeps its new dot while it has new comments. DOC-184's two replies are new and its opening comment is earlier.",
      "Surfaces/Inbox/Inbox: a row's replies badge counts only the new replies, not the total; a read thread shows none.",
      "Surfaces/Inbox/Inbox: closing an open thread, replying in it or marking it read reads it through: opened again, it has no new dot, no new comments and no replies badge. A thread marked unread while open stays unread after it is closed.",
      'Surfaces/Inbox/Inbox: BR-1284\'s inline comment is now a 12-comment thread (leading Owned by me) with 3 new replies. It shows the opening comment, a "Show 8 earlier comments" control that expands the rest on click, and the new replies.',
      "A patch release: no story is added, removed or renamed.",
    ],
  },
  {
    version: "13.8.0",
    date: "2026-11-17",
    summary:
      "Canonical Session and Branch detail parity for PRD-706 (ISS-10799, ISS-12204, ISS-12411).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 875 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 462 },
    ],
    changes: [
      "The existing Session Detail entry gains live usage evidence, recorded-zero and missing-usage Details, runtime and launch attribution, long cache values, and the unique timeline and truncation states from the retired Session Detail page.",
      "The existing Branch Detail entry gains the approved Files changed recovery matrix, pending actions, backoff, a scenario selector, dark and narrow examples, the real-kernel cost-attribution residue fixture, and live long-value Review Details at wide and narrow widths.",
      "Both live pages use unified comment collections. The retired Session Detail and Branch Detail Page archive entries are removed after moving their live states.",
      "A minor release: 112 net states are added to existing surfaces, with no surface entry added or removed.",
    ],
  },
  {
    version: "13.7.0",
    date: "2026-11-17",
    summary:
      "Documents rollout flags are retired, so the live list always uses the universal paged surface (ISS-14070).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 875 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 350 },
    ],
    changes: [
      "Removed Surfaces/Artifacts/Documents/Documents List/Live Legacy (surfaces-artifacts-documents-documents-list--live-legacy), the disabled rollout branch that no longer exists.",
      "The remaining live Documents stories use the paged API contract without Documents rollout assignments. A minor release because one state of an existing surface is removed. Surfaces went from 351 to 350 stories.",
    ],
  },
  {
    version: "13.6.0",
    date: "2026-11-17",
    summary:
      "The Session Share Review Sheet gets a Long Footer Labels story, so the footer layout check that ran on the retired prototype route runs on Storybook (ISS-12519, ISS-14038).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 875 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      "Composites/Artifacts/Sessions/Session Share Review Sheet: new story Long Footer Labels (the long Cancel and Confirm pair, both inside the sheet on one row).",
      "A minor release because a story is added under Composites. Composites went from 874 to 875 stories.",
    ],
  },
  {
    version: "13.5.1",
    date: "2026-11-17",
    summary:
      "Inbox v2 filters (Nerys, 2026-11-17, ISS-14014): the Filter button sits on the left of the tab row, right after the tabs, with its chips in a row beneath, as on Issues, Sessions and Branches.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 874 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      "Surfaces/Inbox/Inbox and My Artifacts: the Filter button moves from the right of the tab row to its left, right after the tabs, and the active filter chips move to a row beneath the tabs.",
      "A patch release: no story is added, removed or renamed.",
    ],
  },
  {
    version: "13.5.0",
    date: "2026-11-16",
    summary:
      "The document Sessions tab groups its sessions into Contributing sessions and Related sessions bands that open and close on their own (ISS-13958).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 114, stories: 874 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      "Added Composites/Artifacts/Documents/Document Detail/Document Sessions Tab Groups: Both Groups, Empty, Contributing Only, Related Only, One Group Collapsed (5 stories).",
    ],
  },
  {
    version: "13.4.3",
    date: "2026-11-16",
    summary:
      "The legacy Agents Grouped List is deleted; no production route mounted it, and Agents List Surface V2 is the Agents list on both hosts (ISS-13567).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 113, stories: 869 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      "Removed from Composites v1.0/Agents/Workspace: Agents Grouped List and its seven stories.",
      "A patch release: only the v1.0 archive changes.",
    ],
  },
  {
    version: "13.4.2",
    date: "2026-11-16",
    summary:
      "Inbox v2 side view (Nerys, 2026-11-16, ISS-14014): with no row open, the side view shows a no-selection empty state instead of the last or first row.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 113, stories: 869 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      'Surfaces/Inbox/Inbox: closing the open row, or archiving it out of the list, leaves the side view on a "No notification selected" empty state.',
      "Surfaces/Inbox/Inbox: the DOC-184 review request row is removed, so All opens on the DOC-184 thread, now a thread reply; Direct mentions opens on the ISS-2481 issue (the shared FEA-2481 fixture, shown with the ISS prefix in the Inbox), whose thread is now the mention, and the BR-1284 inline comment is a subscribed artifact comment. The Default story no longer clicks a second row, so All shows its first row active.",
      "A patch release: no story is added, removed or renamed.",
    ],
  },
  {
    version: "13.4.1",
    date: "2026-11-16",
    summary:
      "Inbox v2 navigation (Nerys, 2026-11-16, ISS-14014): one tab row on Surfaces/Inbox, the unread count moved to the sidebar's Inbox item, and every tab but My Artifacts opens on its own first row.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 113, stories: 869 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      "Surfaces/Inbox/Inbox and My Artifacts: All, Owned by me, Direct mentions, Bookmarked, Archived and My Artifacts are one tab row, with the filter menu and its chips on its right; the second filter row and the Inbox tab's badge are gone, and the Global Nav's Inbox item carries the unread count.",
      "Surfaces/Inbox/Inbox: each tab but My Artifacts opens with its first row active, and the fixtures give every tab a different first row. Prototype (PRT) rows are removed, since the app has none yet; Mentions Only opens on FEA-2481.",
      "A patch release: no story is added, removed or renamed.",
    ],
  },
  {
    version: "13.4.0",
    date: "2026-11-15",
    summary:
      "The zero-row states every artifact list renders get their own entry, and Project Detail's artifact list gets stories for the capabilities it restores from the old page (ISS-14150).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 113, stories: 869 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      "New in Composites/Shared/Artifact List: Artifact List Empty State (Default, No Matches, Error), the empty, no-results and load-failure states the shared list shell renders for Documents, Issues and Project Details.",
      "New in Composites/Your Teams/Project Detail/Project Artifact List: Board Grouped By Priority, Board Grouped By Owner, Board Grouped By Custom Field, Row Menu Manual Order, Rows Per Page Ladder, Move With Descendants Toast, Bulk Move To Project and No Matches.",
      "New in Composites/Shared/Artifact List/Artifact Board: Counted Lane Loading, a lane the host counts while none of its cards are loaded yet.",
      "New in Composites/Shared/Artifact List/List Row Drag Sort And Selection: Mixed Selection Nest Asks First Issues and Documents, Mixed Selection Reorder Asks First and Mixed Selection Nest Asks First Project Details, Mixed Selection Band Drop Asks First Project List, and Mixed Selection Subgroup Drop Asks First Issues and Documents (the ISS-14150 mixed-drop copy rulings).",
      "A minor release because a Composites entry is added. Composites went from 112 to 113 entries and from 850 to 869 stories.",
    ],
  },
  {
    version: "13.3.0",
    date: "2026-11-14",
    summary:
      "Sessions List gets stories for a grouped list loading its next page, with the loading rows under the band or sub-group that is loading, as the Documents list already shows them (ISS-13708).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 112, stories: 850 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 351 },
    ],
    changes: [
      "New in Surfaces/Artifacts/Sessions/Sessions List: Loading Under Band and Loading Under Subgroup.",
      "A minor release because states are added to an existing surface. Surfaces went from 349 to 351 stories.",
    ],
  },
  {
    version: "13.2.0",
    date: "2026-11-13",
    summary:
      "The shared list frame gets stories for the layouts of the list pages that move onto it, the one list component every list page renders gets its own stories, and the row drag and drop every list page shares gets interaction stories (ISS-13164).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 112, stories: 850 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 349 },
    ],
    changes: [
      "New in Composites/Shared/Artifact List/Grid Table List Surface: Artifact Shell Layout, Project List Layout, Contents Scroll, Layout Options, Visible Scroll and Embedded Shell Layout. New in Composites/Shared/Artifact List: List Surface (Default, Without Summary, Without Pagination, Without Bulk, Board Active).",
      "New in Composites/Shared/Artifact List: List Row Drag (Default, Range Selection By Body Drag, Handle Visible Where Drop Possible, Handle Live While Sorted, Selected Handle Moves Selection, Unselected Handle Moves Only Itself) and List Row Drop Targets (Priority Group Drop Sessions, Priority Group Drop Branches, Documents Row Drop Nests Only, Issues Row Drop Nests Only).",
      "New in Composites/Shared/Artifact List: List Row Drag Decisions, List Row Drag Sort And Selection and List Row Drag Handle Matrix, the stories that pin each drag and drop decision of ISS-13164, including Sorted Nest Waits For Target Children Project Details.",
      "Surfaces/Your Teams/Project Detail: Manual Ordering and Board View no longer turn on the manual-artifact-ordering flag, which is retired; the stories and their URLs are unchanged.",
      "Removed from Composites/Shared/Artifact List/Documents View: Manual Flag Off Collapsed, with the retired manual-artifact-ordering flag.",
      "Composites/Your Teams/Project Detail/Project Artifact List Columns moves from Preview to Stable: the manual-artifact-ordering flag it previewed behind is retired.",
      "A minor release because Composites entries are added. Composites went from 106 to 112 entries and from 790 to 850 stories.",
    ],
  },
  {
    version: "13.1.0",
    date: "2026-11-12",
    summary:
      "The legacy onboarding wizard is deleted with its route (ISS-11143), so the Onboarding surface drops its wizard stories and keeps the guided onboarding dialog.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 349 },
    ],
    changes: [
      "Removed from Surfaces/Onboarding: Default, Creating Team, Team Created, Create Project, Project Created, Status Unavailable (6 stories).",
      "Removed from Surfaces v1.0/Onboarding: Default, Creating team, Team created, Create project, Project created (5 stories). Removed Composites v1.0/Onboarding/Onboarding Status Unavailable (3 stories).",
      "A minor release because states are removed from an existing surface. Surfaces went from 355 to 349 stories.",
    ],
  },
  {
    version: "13.0.0",
    date: "2026-11-11",
    summary:
      "Inbox v2 round 2, built from PRD-830 (ISS-14014): Surfaces/Inbox becomes a page with an Inbox tab and a My Artifacts tab, and the round 1 design (ISS-13782, ISS-13783, ISS-13784) is deprecated beside them and hidden with the archive.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 355 },
    ],
    changes: [
      "Surfaces/Inbox/Inbox (Experimental, new): Default (the 2026-11-11 revision: Inbox, Bookmarked, Archived and My Artifacts as tabs, artifact-first rows that open in place), Empty, Default First Pass (the first round 2 page, kept for comparison), Owned By Me, Direct Mentions, Combined Filters, From Filter, Artifact Type Filter, Bookmarked, Archived, Side View Open, GitHub Comment, Ownership Change, Mentions Only, No Results.",
      "Surfaces/Inbox/My Artifacts (Experimental, new): Default, Empty, Filtered By Status, Filtered By Type And Project, No Results.",
      "Surfaces/Inbox/Round 1 Design: the former Surfaces/Inbox stories, retitled and tagged Deprecated. A replaced design can now be Deprecated in the current tree (TAXONOMY.md, Lifecycle).",
      "A major release because Surfaces entries are added. Surfaces went from 51 to 53 entries and 335 to 355 stories.",
    ],
  },
  {
    version: "12.3.0",
    date: "2026-11-09",
    summary:
      "The Issue Detail surface gets two live-page stories with Issues v2 on, showing the issue's version controls at the right end of its details toolbar, as on a Document (ISS-13897).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 51, stories: 335 },
    ],
    changes: [
      "Surfaces/Artifacts/Issues/Issue Detail: new stories Live Issues V2 (the latest version, being edited: the version controls at the toolbar's right end, the edit bar holding only the text controls) and Live Issues V2 Historical Version (an earlier version, not being edited).",
      "A minor release because states are added to an existing surface. Surfaces went from 333 to 335 stories.",
    ],
  },
  {
    version: "12.2.1",
    date: "2026-11-09",
    summary:
      "The document Activity tab drops its collapsible created and updated section, so the creation shows in the timeline instead (PRD-799), and the section's v1.0 stories go too. A patch release: the v1.0 archive (TAXONOMY.md, Semver by level).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 51, stories: 333 },
    ],
    changes: [
      "Removed from Composites v1.0/Documents/Document Activity Section: With Creator Link, Unknown Creator (2 stories).",
      "Counts are unchanged from 12.2.0: no current-root entry or story changed.",
    ],
  },
  {
    version: "12.2.0",
    date: "2026-11-09",
    summary:
      "The shared Appending list and live Documents page show row-shaped loading during a next-page read (ISS-13699, ISS-13697).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 51, stories: 333 },
    ],
    changes: [
      "Composites/Shared/Artifact List/Grid Table List Surface: Appending keeps loaded rows on the same tracks as six shimmer loading rows. The shared paged-list parent shows them only during a next-page fetch.",
      "Surfaces/Artifacts/Documents/Documents List adds flat and grouped paged appending and refetch states on the production page with the paged flag enabled. Next-page reads show six loading rows; loaded-page refetches keep retained rows clear.",
      "The four new states add four story IDs; existing titles, tags and IDs are unchanged.",
    ],
  },
  {
    version: "12.1.0",
    date: "2026-11-06",
    summary:
      "The Sessions live-page story Pending Favorite After Page Change is renamed Pending Favorite After Selection Change, because the Sessions list no longer pages (ISS-13034, PLN-2230).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 51, stories: 329 },
    ],
    changes: [
      "Surfaces/Artifacts/Sessions/Sessions List: the story PendingFavoriteAfterPageChange is renamed PendingFavoriteAfterSelectionChange. The list no longer pages, so the story moves the selection by clicking a third row instead of changing page.",
      "A minor release because a state on an existing surface is renamed. Counts are unchanged from 12.0.1: one story id is renamed and none are added or removed.",
    ],
  },
  {
    version: "12.0.1",
    date: "2026-11-06",
    summary:
      "The obsolete document Comments section is removed from the product (ISS-13278), so its v1.0 story goes too. A patch release: the v1.0 archive (TAXONOMY.md, Semver by level).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 51, stories: 329 },
    ],
    changes: [
      "Removed from Composites v1.0/Documents/Comments Section: Empty, Threaded, With Resolved, Long Thread, Submitting (5 stories).",
      "Counts are unchanged from 12.0.0: no current-root entry or story changed.",
    ],
  },
  {
    version: "12.0.0",
    date: "2026-11-06",
    summary:
      "New Surfaces/Inbox entry after Dashboard: the Inbox v2 design for ISS-13782, ISS-13783 and ISS-13784, built on Ottilie's Web Master Inbox prototype and the ISS-13736 spec. Experimental. The sidebar puts Inbox under Dashboard and Your Teams above Labs.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 51, stories: 329 },
    ],
    changes: [
      "Add Surfaces/Inbox (Experimental), every story in the same page layout: Default (one feed with Inbox and Activity tabs, threads grouped by artifact with a By project toggle, priority rows highlighted), Empty, Activity Tab, then one story per option the three tickets compare: One Feed With Tabs, Two Feeds and Two Feeds Activity (ISS-13782), Grouped By Artifact and Grouped By Project (ISS-13783), Priority Highlight, Priority Tab and No Priority Highlight (ISS-13784).",
      "The Global Nav every Surfaces page renders in (Composites/Shared/Navigation/Sidebar) puts Inbox under Dashboard and Your Teams above Labs, and the Composites, Patterns and Surfaces trees list Your Teams before Labs to match.",

      "A major release because a Surfaces entry is added. Surfaces/Labs/Inbox (the v1 Inbox) is unchanged and is removed when this design ships.",
    ],
  },
  {
    version: "11.9.0",
    date: "2026-11-05",
    summary:
      "Project Artifact Summary gains a flag-off state, so the summary band's gate shows in the catalog.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 790 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 318 },
    ],
    changes: [
      "Add the Flag Off state to Project Artifact Summary: with artifact-list-summary off the band renders nothing.",
    ],
  },
  {
    version: "11.8.2",
    date: "2026-11-04",
    summary:
      "Issues use Project as the sprint (no dedicated Sprint field), and Estimate is an organization custom field (no dedicated Estimate field).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 789 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 318 },
    ],
    changes: [
      "Remove the Sprint and Estimate columns and the “Set sprint…” / “Set estimate…” creation fields from the Issues v2 design, and leave the live Issues list unchanged.",
      "Counts are unchanged from 11.8.1: no story ids are added, moved or removed.",
    ],
  },
  {
    version: "11.8.1",
    date: "2026-11-04",
    summary:
      "Foundations/Radius & Elevation shows --radius-md, --radius-lg and --radius-xl, which read as not set, at 8px, 16px and 24px (ISS-11363).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 789 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 318 },
    ],
    changes: [
      "Foundations/Radius & Elevation: the md, lg and xl swatches are rounded and labelled 8px, 16px and 24px. The tokens live in globals.css's @theme inline block, which is not published on :root, so the page could not read them. The live app's rounded-md, rounded-lg and rounded-xl are unchanged.",
      "Counts are unchanged from 11.8.0: no story ids are added, moved or removed.",
    ],
  },
  {
    version: "11.8.0",
    date: "2026-11-04",
    summary:
      "The Documents and Issues lists load more rows as you scroll instead of paging (ISS-11363).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 789 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 318 },
    ],
    changes: [
      "Surfaces/Artifacts/Documents/Documents List and Surfaces/Artifacts/Issues/Issues List: the design shell drops its pagination footer and shows 25 rows, then 25 more each time the table nears its end, through the live list's own scroll loader. The live lists and the Sessions and Branches lists are unchanged.",
      "Both pages get a new story, Infinite Scroll, on 60 fixture rows.",
      "Counts are measured from the story index: Surfaces 316 to 318 stories.",
    ],
  },
  {
    version: "11.7.2",
    date: "2026-11-03",
    summary:
      "The Issue and Document toolbars drop the slug (ISS-0005, DOC-0042): the breadcrumb above already shows it (ISS-11363).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 789 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 316 },
    ],
    changes: [
      "Surfaces/Artifacts/Issues/Issue Detail and Surfaces/Artifacts/Documents/Document Detail, and their Composites Toolbar and Status Strip: the toolbar starts with the status; the slug is in the breadcrumb only. The live Issues v2 and document editor canvases are unchanged.",
      "Counts are unchanged from 11.7.1: no story ids are added, moved or removed.",
    ],
  },
  {
    version: "11.7.1",
    date: "2026-11-02",
    summary:
      "The Issues List takes the issues-v2 prototype's column order and fields, and the Issue Detail sections come from the shipped components the live issue page uses (ISS-13436).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 789 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 316 },
    ],
    changes: [
      "Surfaces/Artifacts/Issues/Issues List: the columns follow the issues-v2 prototype (Issue, Owner, Collaborators, Status, Related Sessions, Comments, Updated, Tags, Priority, Sprint, Estimate, Dependencies), with Branch right after Status; Related Sessions, Sprint, Estimate and Dependencies are new.",
      "Surfaces/Artifacts/Issues/Issue Detail: the toolbar and the Sub-issues, Branch and Activity summary sections are drawn by the shipped components; nothing visible changes.",
      "Counts are unchanged from 11.7.0: no story ids are added, moved or removed.",
    ],
  },
  {
    version: "11.7.0",
    date: "2026-11-02",
    summary:
      "The shared artifact creation dialog gets its own stories, and the Issues List surface opens it from Create (ISS-6146). A minor release: new Composites and new states on an existing surface.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 106, stories: 789 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 316 },
    ],
    changes: [
      "New in Composites/Shared/Artifact List: Artifact Creation Dialog (Default, Error Retry, No Permission, Submitting, Filled, Validation, Duplicate, Success, Read Only, Create More, Keyboard Creation, Expanded, Narrow, Mobile, Default Dark, Filled Dark), Artifact Type Picker (Default, Selected, Default Dark) and Creation Field Pill (Default, Selected, Required, Multi Select, Clearable, Read Only, Keyboard Selection, Number Shortcuts, Default Dark).",
      "New in Composites/Artifacts/Issues/Issues List: Issue Creation Dialog (Default, Error Retry, No Permission, Submitting, Project Selects Team, Clear Team, Lane Status, Duplicate, Success, Read Only, Create More, More Fields, More Fields Live, Unsaved Close, Mobile, Default Dark, Duplicate Dark).",
      "New in Composites/Artifacts/Documents/Documents List: Document Creation Dialog (Default, Error Retry, Submitting, Lane Status, Unsaved Close, Mobile, Default Dark).",
      "Surfaces/Artifacts/Issues/Issues List: new Create Issue and Live Create Issue states. Surfaces/Artifacts/Documents/Documents List: new Live Create Document state. No surface is added or removed.",
      "Counts include the five creation Composites entries, two Issues List states, and one Documents List state added to 11.6.1.",
    ],
  },
  {
    version: "11.6.1",
    date: "2026-11-02",
    summary:
      "The bulk tag actions use Lucide's tag icons: Add Tag shows tag-plus and Remove Tag shows tag-x, so Remove Tag no longer looks like Clear selection (ISS-12790).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 101, stories: 737 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Add Tag now shows tag-plus and Remove Tag shows tag-x on the Sessions and Branches selection rails, the Bulk Tag Picker's Remove Tag story and the Grid Table List Surface selection rail. Clear selection keeps its X.",
    ],
  },
  {
    version: "11.6.0",
    date: "2026-11-02",
    summary:
      "The shared grid list surface exposes continuous scroll with retained rows while the next page loads (ISS-13469).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 101, stories: 737 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Added Appending to Composites/Shared/Artifact List/Grid Table List Surface: retained rows and full-width loading content inside the scroll band, with no page-number footer.",
    ],
  },
  {
    version: "11.5.0",
    date: "2026-11-02",
    summary:
      "The Document toolbar is laid out as the Issue toolbar: the document's slug and key fields with Attach files, the version dropdown and Publish on the right, and the text controls in the edit bar under it (ISS-11363).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 101, stories: 736 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Surfaces/Artifacts/Documents/Document Detail and Composites/Artifacts/Documents/Document Detail/Toolbar and Artifact Tab: the toolbar opens with the document's slug (DOC-0042) and the document icon in place of the issue's, then status, owner, priority and Attach files, as on the Issue page. The version dropdown and Publish stay on the right. The text controls move to the edit bar under the toolbar, always on, and leave with it on an older version.",
      "No stories added, removed or renamed; counts unchanged.",
    ],
  },
  {
    version: "11.4.0",
    date: "2026-10-31",
    summary:
      "A comment's reactions and files get their own stories on the comments pane (ISS-11216, PLN-2187 T-6.8).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 101, stories: 736 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Added Composites/Shared/Artifact Detail/Comments Pane Reactions (ReactionsAndFiles, ReactionsAndFilesNarrow, ReactionsWithoutReact, EditingFiles: 4 stories).",
    ],
  },
  {
    version: "11.3.0",
    date: "2026-10-30",
    summary:
      'All Artifacts shares the type-tab inline "Add issue" row and gains documented compact tree/card states at narrow widths. (ISS-13431)',
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 100, stories: 732 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      'The inline "Add issue" row after the last row is available on All Artifacts, as on the type tabs.',
      "Added four compact tree-lead states to Grid Table Grouped Sections and two tree-card states to Grid Table Card Compatibility (6 Composites stories). The default and frozen v1 states remain unchanged.",
    ],
  },
  {
    version: "11.2.0",
    date: "2026-10-30",
    summary:
      "The Documents list follows PRD-798 (ISS-13111): it lists Issues, opens on the last 7 days, shows one count card, and has no Type column or Add field. The count card gains its Error State story.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 100, stories: 726 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Added to Composites/Artifacts/Documents/Documents List/Count Card: Error State (1 story), the count that could not be read, shown as no data and never a zero.",
      "Surfaces/Artifacts/Documents/Documents List Live stories: one count card at every width, no Type column, no Add field, and a 7-day first window. Two fixture documents moved inside that window.",
    ],
  },
  {
    version: "11.1.2",
    date: "2026-10-30",
    summary:
      "The legacy document relationship sections are deleted (ISS-12860), so their v1.0 archive stories go with them.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 100, stories: 725 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Removed from the v1.0 archive: Composites v1.0/Documents/Artifact Row View (Default, ChildRow, WithoutDetach: 3 stories), Composites v1.0/Documents/Branches Section (EmptyState: 1 story) and Primitives v1.0/Data Display/Artifact Priority Editor's RefusedWrite.",
      "Counts are unchanged from 11.1.1: Version History does not count the v1.0 archive.",
    ],
  },
  {
    version: "11.1.1",
    date: "2026-10-30",
    summary:
      "The status in the Issue and Document toolbars gets the same bordered box as the fields beside it (ISS-11363).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 100, stories: 725 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Surfaces/Artifacts/Issues/Issue Detail and the Document Detail toolbars: the status control is drawn in the bordered box the assignee, priority and due date already use.",
      "Counts are unchanged from 11.1.0: no story ids are added, moved or removed.",
    ],
  },
  {
    version: "11.1.0",
    date: "2026-10-29",
    summary:
      "The Project Detail list gains play tests for its column controls, sort direction, priority cell and branch status (ISS-13167).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 100, stories: 725 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Added to Composites/Your Teams/Project Detail: Project Artifact List Columns (Default, AllArtifactsColumnControls, PrdsColumnControls, IssuesColumnControls, PlansColumnControls, BranchesColumnControls, AllArtifactsToolbarSortDirection, IssuesToolbarSortDirection, PriorityLabelOnEveryLevel, BranchStatusFromPullRequestState, OptionsMenuListsBuiltInColumns: 11 stories).",
    ],
  },
  {
    version: "11.0.0",
    date: "2026-10-29",
    summary:
      "Desktop Approvals and Requests are retired (ISS-13408), so their two Desktop Only surfaces are removed. A major release because whole surfaces are removed.",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 50, stories: 313 },
    ],
    changes: [
      "Removed from Surfaces/Desktop Only: Approvals (Default, Loading, Empty: 3 stories) and Requests (Default, Loading, Empty: 3 stories).",
      "Counts are from 10.2.2 minus the two surfaces and their six stories.",
    ],
  },
  {
    version: "10.2.2",
    date: "2026-10-29",
    summary:
      "Segmented Bar joins the current Primitives with a variant that hides its legend, for grouped rows that share one legend (the token capitalization report).",
    contents: [
      { level: "Primitives", entries: 9, stories: 47 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 52, stories: 319 },
    ],
    changes: [
      "Primitives/Data Display/Segmented Bar is added: Default and Without Legend.",
      "Counts are from 10.2.1 plus the new entry and its two stories.",
    ],
  },
  {
    version: "10.2.1",
    date: "2026-10-29",
    summary:
      'Version numbers follow the level of the change (Nerys, ISS-11363): a major for a surface added or removed, a minor for Composites, Patterns or a surface\'s states, a patch for Primitives and small changes. The releases cut as 4.0.0 to 25.1.0, when any removal forced a major, are renumbered 3.4.8 to 10.2.0; each keeps its old number as "formerly".',
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 52, stories: 319 },
    ],
    changes: [
      "The release check (check:story-rules) asks for the bump by level: a Surfaces entry added or removed needs a major, other story ids under Surfaces, Composites or Patterns a minor, and Primitives, Foundations and the v1.0 archive a patch.",
      "Every release from 4.0.0 to 25.1.0 is renumbered (now 3.4.8 to 10.2.0), its entry and counts unchanged, and shows its old number beside the new one. Each release's level is at least the one check:story-rules computes from the story index between it and the release before it: Diagnostics (formerly 24.0.0) removed a whole surface, so it is a major. The current version goes from 25.1.0 to 10.2.1.",
      'The rule is written down for everyone: Start Here/Introduction (Versions), TAXONOMY.md ("Versions: bump by the level you touch" and "Semver by level") and the Storybook AGENTS.md that agents read.',
      "Counts are unchanged from 10.2.0: no story ids are added, moved or removed.",
    ],
  },
  {
    version: "10.2.0",
    formerly: "25.1.0",
    date: "2026-10-29",
    summary:
      "The Linked Artifact Groups Table gains a With Inline Editing story: a row a person may unlink ends in its actions menu (ISS-12860).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 52, stories: 319 },
    ],
    changes: [
      "Composites/Shared/Artifact Detail/Linked Artifact Groups Table: With Inline Editing added.",
      "Counts are from 10.1.0 plus the added story.",
    ],
  },
  {
    version: "10.1.0",
    formerly: "25.0.0",
    date: "2026-10-29",
    summary:
      "The Document comments rail no longer shows activity rows (ISS-11216), so the activity row's rail look goes. The Activity tab's timeline is unchanged. A major release because stories are removed (TAXONOMY.md, Semver).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 713 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 52, stories: 319 },
    ],
    changes: [
      "Removed from Composites v1.0/Documents: Activity Actor (Resolved, Awaiting Name, Unknown User, Directory Unavailable, Agent, Agent Owner Unknown, System, Kind Matrix: 8 stories) and Activity Card View (Creation, Before And After, One Sided, Awaiting Names, Unknown User, Long Renamed Title, System Actor, Agent Actor, Comment Link: 9 stories).",
      "Removed from Composites/Shared/Activity/Activity Card: Rail Look (1 story). Activity Card and Activity Comment Card lose their `layout` control; every row is the timeline look.",
      "Counts are from 10.0.0 minus the one Composites story; the v1.0 removals sit under the Composites v1.0 root, which the counts leave out.",
    ],
  },
  {
    version: "10.0.0",
    formerly: "24.0.0",
    date: "2026-10-29",
    summary:
      "Stories for 25 retired, never-enabled feature flags are removed with the code they showed (PR #9191).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 52, stories: 319 },
    ],
    changes: [
      "Surfaces/Workspace Menu/Diagnostics is removed: the web Diagnostics surface it showed is retired.",
      "v1.0 stories for the retired arms are removed: Agent Collaboration Network, Agent Pipeline Graph, Sessions Custom Range Control, the measured Branch PR Status Panel and Branch Delivered Panel states, and Shell Sidebar Contract Hierarchy.",
      "Removing story ids is a major release.",
      "Counts are from 9.0.0 minus the removed Surfaces entry and its 2 stories.",
    ],
  },
  {
    version: "9.0.0",
    formerly: "23.0.0",
    date: "2026-10-29",
    summary:
      "Packs is removed from web and desktop (operator instruction, Marisol Ashgrove, 2026-10-28): the Packs List and Pack Detail surfaces go with the Packs pages, routes and nav entry, and the Compliance settings surface goes with the distributions it reported on. A major release because stories are removed (TAXONOMY.md, Semver).",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 53, stories: 321 },
    ],
    changes: [
      "Removed from Surfaces/Labs/Packs: Packs List (Default, Loading, Empty, Load Failed, Member, Colliding Names: 6 stories) and Pack Detail (Default, Not Found, Web Admin Withdrawable, Web Member Install: 4 stories). Their story URLs no longer resolve.",
      "Removed from Composites v1.0/Packs: Install Source Label (Pushed, Opted In, Self, Required, Unknown, All Sources: 6 stories) and Packs Load Failed (Default, Timed Out, No Retry: 3 stories), whose components only the Packs pages rendered. The Packs entry leaves the sidebar stories.",
      "Removed with the rest of Packs (ISS-12819): Surfaces v1.0/Packs (Pack Detail, Packs Workspace), Composites v1.0/Packs (Convert Install Sheet, Install Matrix, Install State Status, Member Install Control, Pack Card, Pack Filter Bar, Pack Install Dialog, Packs Workspace Skeleton), Composites v1.0/Agents/Workspace/Promote Modal, Composites v1.0/Agents/General/Agent Compliance Settings Tab, Composites v1.0/Desktop Shell/Opt In Distributions Banner, and the Compliance Admin and Compliance No Gaps stories of Composites v1.0/Settings/Governance Settings Panels. Their story URLs no longer resolve.",
      "Removed from Surfaces/Workspace Menu/Settings: Compliance (Default, No Gaps: 2 stories), with the Compliance settings panel it rendered (ISS-12819). Its story URLs no longer resolve.",
      "Counts are from 8.6.0 minus the three removed Surfaces entries (12 stories); the v1.0 removals are outside the counts.",
    ],
  },
  {
    version: "8.6.0",
    formerly: "22.0.0",
    date: "2026-10-28",
    summary:
      "The projects-portable-surface flag is retired, so the stories that rendered the flag-off Projects pages are removed. Their story URLs no longer resolve.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 333 },
    ],
    changes: [
      "Removed from Surfaces: Project Detail (Legacy Narrow: 1 story).",
      "Removed from Surfaces v1.0/Projects: Project Detail (7 stories) and Listing (3 stories), which are not counted below.",
      "Composites/Your Teams/Project Detail/Project Artifact List and Project Artifact Summary: Preview → Stable. Project Detail now mounts both with no flag in front of them.",
      "Counts are from 8.5.0 minus the removed story.",
    ],
  },
  {
    version: "8.5.0",
    formerly: "21.0.0",
    date: "2026-10-28",
    summary:
      "Fixes the Storybook mistakes from #8980 and #9036 (ISS-13049). Three Agent Detail states leave the frozen v1.0 entry, and one story is renamed, so their old story URLs no longer resolve.",
    contents: [
      { level: "Primitives", entries: 8, stories: 45 },
      { level: "Composites", entries: 99, stories: 714 },
      { level: "Patterns", entries: 13, stories: 71 },
      { level: "Surfaces", entries: 56, stories: 334 },
    ],
    changes: [
      "Surfaces/Labs/Agents/Agent Detail gains Unknown Metrics and Measured Zero Metrics, removed from Surfaces v1.0/Agents/Agent Detail. Paged Sessions is removed: the Sessions tab pages through Agent Invocations Grid, whose stories already cover it.",
      "Composites/Labs/Agents/Agent Detail/Agent Invocations Grid: Read Error is renamed Error, and the stories get a state control.",
      "Composites/Your Teams/Sidebar Teams and Team Modal get state controls.",
      "Composites/Your Teams/Project Detail/Project Artifact List: the list's create request opens the create-issue dialog.",
      "Counts are from 8.4.0 plus the two moved Surfaces stories.",
    ],
  },
] as const;
