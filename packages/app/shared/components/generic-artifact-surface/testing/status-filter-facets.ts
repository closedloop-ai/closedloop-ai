/**
 * ISS-14755: Status facets as the server returns them, and the order the
 * Filters menu draws them in. Pure data shared by the unit tests and the web
 * and Desktop e2e specs; the `.ts` import suffixes let the Electron spec
 * loader load it (`apps/desktop/test/AGENTS.md` -> Import hazard).
 */
import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "@repo/api/src/types/artifact-status.ts";
import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract.ts";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry.ts";
import type {
  ListFacetCounts,
  ListFacetOption,
} from "@repo/api/src/types/list-page-contract.ts";

/**
 * The Issues Status facet as the server returns it. The server orders every
 * facet's options by value ascending
 * (apps/api/lib/list-compiler/list-facet-sql.ts), which puts the Todo details
 * `issue.backlog` and `issue.triage` above `todo`. Each key has its own count.
 */
export const ISSUE_STATUS_FACET_SERVER_ORDER: readonly ListFacetOption[] = [
  { value: ARTIFACT_STATUS_ROOT.Canceled, count: 8 },
  { value: ARTIFACT_STATUS_ROOT.Done, count: 7 },
  { value: ARTIFACT_STATUS_ROOT.InProgress, count: 4 },
  { value: ARTIFACT_STATUS_ROOT.InReview, count: 6 },
  { value: ARTIFACT_STATUS_DETAIL.IssueBacklog, count: 3 },
  { value: ARTIFACT_STATUS_DETAIL.IssueBlocked, count: 5 },
  { value: ARTIFACT_STATUS_DETAIL.IssueTriage, count: 2 },
  { value: ARTIFACT_STATUS_ROOT.Todo, count: 1 },
];

/**
 * The served Issues order with each detail moved to just after its own root
 * (ISS-9432's mapping: Triage and Backlog under Todo, Blocked under In
 * progress, which the ISS-14755 PM ruling of 2026-11-25 keeps). The roots,
 * and the details among themselves, keep the server's order.
 */
export const ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS: readonly string[] = [
  ARTIFACT_STATUS_ROOT.Canceled,
  ARTIFACT_STATUS_ROOT.Done,
  ARTIFACT_STATUS_ROOT.InProgress,
  ARTIFACT_STATUS_DETAIL.IssueBlocked,
  ARTIFACT_STATUS_ROOT.InReview,
  ARTIFACT_STATUS_ROOT.Todo,
  ARTIFACT_STATUS_DETAIL.IssueBacklog,
  ARTIFACT_STATUS_DETAIL.IssueTriage,
];

/**
 * The Documents Status facet as the server returns it, value ascending. A
 * facet value is a row's detail key, else its root
 * (apps/api/app/documents/document-list-definition.ts), so In review is the
 * only root a Documents facet carries (DOCUMENT_STATUS_MAPPING).
 */
export const DOCUMENT_STATUS_FACET_SERVER_ORDER: readonly ListFacetOption[] = [
  { value: ARTIFACT_STATUS_DETAIL.DocumentApproved, count: 6 },
  { value: ARTIFACT_STATUS_DETAIL.DocumentChangesRequested, count: 5 },
  { value: ARTIFACT_STATUS_DETAIL.DocumentDrafting, count: 4 },
  { value: ARTIFACT_STATUS_DETAIL.DocumentExecuted, count: 3 },
  { value: ARTIFACT_STATUS_DETAIL.DocumentSuperseded, count: 2 },
  { value: ARTIFACT_STATUS_ROOT.InReview, count: 1 },
];

/**
 * The order the Documents Filters menu draws that facet in (ISS-14768; Daveth
 * Oakhurst, 2026-11-30, "yes marisol's order"): the menu's root order (to do, in
 * progress, in review, done, canceled) with each root directly above its own
 * details, so a detail whose root is not served keeps its root's place.
 */
export const DOCUMENT_STATUS_KEYS_MENU_ORDER: readonly string[] = [
  ARTIFACT_STATUS_DETAIL.DocumentDrafting,
  ARTIFACT_STATUS_ROOT.InReview,
  ARTIFACT_STATUS_DETAIL.DocumentChangesRequested,
  ARTIFACT_STATUS_DETAIL.DocumentApproved,
  ARTIFACT_STATUS_DETAIL.DocumentExecuted,
  ARTIFACT_STATUS_DETAIL.DocumentSuperseded,
];

/** One served facet as the complete facet response a list read carries. */
export function statusFacets(
  served: readonly ListFacetOption[]
): ListFacetCounts {
  return {
    [DocumentListField.StatusKey]: {
      availability: BranchListFacetAvailability.Complete,
      options: [...served],
    },
  };
}
