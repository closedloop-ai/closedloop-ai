// Bumped 34 → 35 (ISS-14805, Marisol Ashgrove 2026-11-26: "We should be
// extracting these just like a link to an ISS or PRD or branch"): a new
// artifact kind, `storybook_story`, minted from a story URL on a hosted
// Storybook base and from a `*.stories.tsx` write whose story ids are
// derivable from the written text (`artifact-ref-storybook-refs.ts`), each
// rolled up to its component (Marisol Ashgrove, 2026-11-30). The
// bump re-derives already-imported sessions so the story refs they already
// carry gain links. Refs are only gained, none removed or re-labelled. Same
// reach gap as revisions 23 and 27–34 above — the backfill this drives
// enumerates transcript FILES for the three file-per-session harnesses only —
// so `DATA_REVISION` 112/114 → 115/116 lands alongside as the harness-generic
// path; see its ledger entry.
export const EXTRACTOR_VERSION = 35;
