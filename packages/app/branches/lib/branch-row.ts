import {
  type BranchDataState,
  type BranchProvenance,
  type BranchPrState,
  BranchSessionPresence,
  type BranchTagAvailability,
  type BranchTagPermissions,
} from "@repo/api/src/types/branch";
import type { ChecksStatus } from "@repo/api/src/types/branch-checks";
import {
  BranchListFilterFacet,
  BranchListLastActiveRange,
  BranchListPullRequestPresence,
} from "@repo/api/src/types/branch-list-contract";
import type { Priority } from "@repo/api/src/types/common";
import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import {
  matchesPriorityFilter,
  PRIORITY_FILTER_VALUES,
  type PriorityFilterValue,
} from "@repo/api/src/types/priority-filter";
import type { DisplayedSessionStatus } from "@repo/api/src/types/session-status";
import type { TagSummary } from "@repo/api/src/types/tag";
import type { TableFilterOption } from "@repo/design-system/components/ui/table-filters";

export const BranchRowStatus = {
  Open: "open",
  Review: "review",
  Merged: "merged",
  Draft: "draft",
  Blocked: "blocked",
  Closed: "closed",
} as const;
export type BranchRowStatus =
  (typeof BranchRowStatus)[keyof typeof BranchRowStatus];

export const RENDER_MISSING = "—";
export const RENDER_UNATTRIBUTED = "unattributed";

export type BranchRow = {
  id: string;
  branchName: string;
  dataState?: BranchDataState;
  baseBranch: string;
  repo: string;
  owner: string;
  ownerKey?: string;
  ownerAvatarUrl?: string;
  collaborators?: BranchRowPerson[];
  tags?: TagSummary[];
  tagAvailability?: BranchTagAvailability;
  tagPermissions?: BranchTagPermissions;
  artifactId?: string;
  projectId?: string | null;
  projectName?: string | null;
  customFields?: readonly CustomFieldValueDetail[];
  priority?: Priority | null;
  status: BranchRowStatus;
  rawStatus?: string | null;
  prNumber: number | null;
  prTitle: string | null;
  prUrl: string | null;
  hasPullRequest?: boolean;
  prRepo?: string | null;
  prState: BranchPrState | null;
  checksPassed: number | null;
  checksTotal: number | null;
  checksStatus: ChecksStatus | null;
  behind: number | null;
  ahead: number | null;
  additions: number | null;
  deletions: number | null;
  sessionCount: number;
  sessions?: readonly BranchRowSession[];
  commentCount: number | null;
  commentCountLoading?: boolean;
  provenance?: BranchProvenance;
  lastActivityLabel: string;
  lastActivityAt?: string;
  canonicalIdentity?: string;
};

export function branchStatusEvidence(
  row: Pick<BranchRow, "rawStatus" | "status">
): string | null {
  return row.rawStatus === undefined ? row.status : row.rawStatus;
}

export type BranchRowPerson = {
  key: string;
  name: string;
  avatarUrl?: string;
  profileUrl?: string;
};

export type BranchRowSession = {
  id: string;
  slug: string;
  navigableRef: string;
  ownerName: string | null;
  ownerUnavailable?: boolean;
  ownerAvatarUrl?: string;
  status: DisplayedSessionStatus;
  rawStatus?: string | null;
  relationshipLabel: string;
  occurredAt: string;
};

type BranchStatusVariant =
  | "info"
  | "warning"
  | "success"
  | "muted"
  | "destructive";

export const BRANCH_STATUS_CONFIG: Record<
  BranchRowStatus,
  { label: string; variant: BranchStatusVariant }
> = {
  [BranchRowStatus.Open]: { label: "Open", variant: "info" },
  [BranchRowStatus.Review]: { label: "In review", variant: "warning" },
  [BranchRowStatus.Merged]: { label: "Merged", variant: "success" },
  [BranchRowStatus.Draft]: { label: "Draft", variant: "muted" },
  [BranchRowStatus.Blocked]: {
    label: "Changes requested",
    variant: "destructive",
  },
  [BranchRowStatus.Closed]: { label: "Closed", variant: "muted" },
};

export type BranchFilters = {
  names: string[];
  statuses: string[];
  owners: string[];
  repos: string[];
  pullRequests: string[];
  lastActiveRanges: string[];
  tags: string[];
  priorities: string[];
  sessionPresence: string[];
  locMin?: number;
  locMax?: number;
};

export const DEFAULT_BRANCH_FILTERS: BranchFilters = {
  names: [],
  statuses: [],
  owners: [],
  repos: [],
  pullRequests: [],
  lastActiveRanges: [],
  tags: [],
  priorities: [],
  sessionPresence: [],
};

export function shortRepoName(repo: string): string {
  const segments = repo.split("/").filter(Boolean);
  return segments.at(-1) ?? repo;
}

export function branchStatusFilterOptions(
  rows: BranchRow[]
): TableFilterOption[] {
  const counts = new Map<BranchRowStatus, number>();
  for (const row of rows) {
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  }
  return Object.values(BranchRowStatus).map((status) => ({
    id: status,
    label: BRANCH_STATUS_CONFIG[status].label,
    count: counts.get(status) ?? 0,
  }));
}

export function branchRepoFilterOptions(
  rows: BranchRow[]
): TableFilterOption[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const repo = shortRepoName(row.repo);
    counts.set(repo, (counts.get(repo) ?? 0) + 1);
  }
  return [...counts.keys()].sort().map((repo) => ({
    id: repo,
    label: repo,
    count: counts.get(repo) ?? 0,
  }));
}

export function branchSessionPresenceFilterOptions(
  rows: BranchRow[]
): TableFilterOption[] {
  let has = 0;
  let none = 0;
  for (const row of rows) {
    if (rowHasLinkedSession(row)) {
      has += 1;
    } else {
      none += 1;
    }
  }
  return [
    { id: BranchSessionPresence.Has, label: "Has session", count: has },
    { id: BranchSessionPresence.None, label: "No session", count: none },
  ];
}

export function rowHasLinkedSession(row: BranchRow): boolean {
  return row.sessionCount > 0;
}

export function branchOwnerFilterOptions(
  rows: BranchRow[]
): TableFilterOption[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.owner, (counts.get(row.owner) ?? 0) + 1);
  }
  return [...counts.keys()].sort().map((owner) => ({
    id: owner,
    label: owner,
    count: counts.get(owner) ?? 0,
  }));
}

export function rowLocChange(row: BranchRow): number | null {
  if (row.additions === null && row.deletions === null) {
    return null;
  }
  return (row.additions ?? 0) + (row.deletions ?? 0);
}

export function clampBranchLocRange(range: { min?: number; max?: number }): {
  min?: number;
  max?: number;
} {
  const min = normalizeLocBound(range.min);
  const max = normalizeLocBound(range.max);
  if (min !== undefined && max !== undefined && min > max) {
    return { min: max, max };
  }
  return { min, max };
}

function normalizeLocBound(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return;
  }
  return Math.max(0, Math.floor(value));
}

function matchesLocRange(
  row: BranchRow,
  min: number | undefined,
  max: number | undefined
): boolean {
  if (min === undefined && max === undefined) {
    return true;
  }
  const loc = rowLocChange(row);
  if (loc === null) {
    return false;
  }
  if (min !== undefined && loc < min) {
    return false;
  }
  return !(max !== undefined && loc > max);
}

export function filterBranchRows(
  rows: BranchRow[],
  filters: BranchFilters,
  options: {
    now?: number;
    omitFacet?: BranchFilterFacet;
    approved?: boolean;
  } = {}
): BranchRow[] {
  const now = options.now ?? Date.now();
  return rows.filter((row) =>
    matchesBranchFilters(
      row,
      filters,
      now,
      options.omitFacet,
      options.approved ?? false
    )
  );
}

export const BranchFilterFacet = BranchListFilterFacet;
export type BranchFilterFacet =
  (typeof BranchFilterFacet)[keyof typeof BranchFilterFacet];

function matchesPriorityFacet(
  row: BranchRow,
  filters: BranchFilters,
  omitFacet: BranchFilterFacet | undefined
): boolean {
  return (
    omitFacet === BranchFilterFacet.Priority ||
    matchesPriorityFilter(
      row.priority,
      selectedPriorityFilterValues(filters.priorities)
    )
  );
}

export function selectedPriorityFilterValues(
  values: readonly string[]
): PriorityFilterValue[] {
  return values.filter(isPriorityFilterValue);
}

function isPriorityFilterValue(value: string): value is PriorityFilterValue {
  return (PRIORITY_FILTER_VALUES as readonly string[]).includes(value);
}

export const BranchPullRequestPresence = BranchListPullRequestPresence;

export const BranchLastActiveRange = BranchListLastActiveRange;

function matchesBranchFilters(
  row: BranchRow,
  filters: BranchFilters,
  now: number,
  omitFacet: BranchFilterFacet | undefined,
  approved: boolean
): boolean {
  return (
    (omitFacet === BranchFilterFacet.Name ||
      filters.names.length === 0 ||
      filters.names.includes(row.branchName)) &&
    (omitFacet === BranchFilterFacet.Owner ||
      filters.owners.length === 0 ||
      filters.owners.includes(
        approved ? (row.ownerKey ?? row.owner) : row.owner
      )) &&
    (omitFacet === BranchFilterFacet.Status ||
      filters.statuses.length === 0 ||
      filters.statuses.includes(row.status)) &&
    (omitFacet === BranchFilterFacet.Repository ||
      filters.repos.length === 0 ||
      filters.repos.includes(approved ? row.repo : shortRepoName(row.repo))) &&
    (omitFacet === BranchFilterFacet.PullRequest ||
      filters.pullRequests.length === 0 ||
      filters.pullRequests.includes(
        row.hasPullRequest || row.prNumber !== null
          ? BranchPullRequestPresence.Linked
          : BranchPullRequestPresence.None
      )) &&
    (omitFacet === BranchFilterFacet.LastActive ||
      filters.lastActiveRanges.length === 0 ||
      filters.lastActiveRanges.includes(
        lastActiveRange(row.lastActivityAt, now) ?? ""
      )) &&
    (omitFacet === BranchFilterFacet.Tags ||
      filters.tags.length === 0 ||
      (row.tags ?? []).some((tag) => filters.tags.includes(tag.id))) &&
    matchesPriorityFacet(row, filters, omitFacet) &&
    (approved ||
      filters.sessionPresence.length === 0 ||
      filters.sessionPresence.includes(
        row.sessionCount > 0
          ? BranchSessionPresence.Has
          : BranchSessionPresence.None
      )) &&
    (omitFacet === BranchFilterFacet.Changes ||
      matchesLocRange(row, filters.locMin, filters.locMax))
  );
}

export function lastActiveRange(
  value: string | undefined,
  now: number
): (typeof BranchLastActiveRange)[keyof typeof BranchLastActiveRange] | null {
  if (!value) {
    return null;
  }
  const occurredAt = Date.parse(value);
  const age = now - occurredAt;
  if (Number.isNaN(occurredAt) || age < 0) {
    return null;
  }
  if (age < 60 * 60 * 1000) {
    return BranchLastActiveRange.WithinLastHour;
  }
  if (age < 7 * 60 * 60 * 1000) {
    return BranchLastActiveRange.OneToSixHours;
  }
  if (age < 24 * 60 * 60 * 1000) {
    return BranchLastActiveRange.SevenToTwentyFourHours;
  }
  return BranchLastActiveRange.OneDayOrMore;
}
