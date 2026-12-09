/** Releases 6.0.0 to 8.4.0 stay separate so the long-lived history story stays under the file size ceiling. */
export const V6_TO_V8_RELEASES = [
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
] as const;
