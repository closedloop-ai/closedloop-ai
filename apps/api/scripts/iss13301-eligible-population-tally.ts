import { normalizeBranchParticipationKind } from "@repo/api/src/types/branch";
import { ProvenanceRelationshipKind } from "@repo/api/src/types/provenance-relationship";
import { participationProvenanceKind } from "@/app/agent-sessions/service/provenance-eligibility";

export type Tally = {
  links: number;
  outsideDeriver: number;
  statedByColumn: number;
  columnUnstated: number;
  recoveredFromMetadata: number;
  statesNothing: number;
  wrote: number;
  reviewed: number;
  sessions: Set<string>;
  sessionsEligible: Set<string>;
  sessionsWrote: Set<string>;
  sessionsEligibleByColumn: Set<string>;
};

export type EligibilityRow = {
  branchName: string | null;
  branchParticipation: string | null;
  metadata: unknown;
  organizationId: string;
  repositoryFullName: string | null;
  sourceId: string;
  sourceOrganizationId: string;
  targetOrganizationId: string;
};

export type TallyReport = Omit<
  Tally,
  "sessions" | "sessionsEligible" | "sessionsWrote" | "sessionsEligibleByColumn"
> & {
  sessions: number;
  sessionsEligible: number;
  sessionsWrote: number;
  sessionsEligibleByColumn: number;
  sessionsOnlyViaMetadata: number;
};

export type PagedRead = {
  lastId: string | null;
  seen: number;
  truncated: boolean;
};

export function emptyTally(): Tally {
  return {
    columnUnstated: 0,
    links: 0,
    outsideDeriver: 0,
    recoveredFromMetadata: 0,
    reviewed: 0,
    sessions: new Set<string>(),
    sessionsEligible: new Set<string>(),
    sessionsEligibleByColumn: new Set<string>(),
    sessionsWrote: new Set<string>(),
    statedByColumn: 0,
    statesNothing: 0,
    wrote: 0,
  };
}

function reachableByDeriver(row: EligibilityRow): boolean {
  return (
    row.sourceOrganizationId === row.organizationId &&
    row.targetOrganizationId === row.organizationId &&
    Boolean(row.repositoryFullName) &&
    row.branchName !== null
  );
}

export function tallyRow(tally: Tally, row: EligibilityRow): void {
  tally.links += 1;
  tally.sessions.add(row.sourceId);
  if (!reachableByDeriver(row)) {
    tally.outsideDeriver += 1;
    return;
  }
  const columnStated =
    normalizeBranchParticipationKind(row.branchParticipation) !== undefined;
  if (columnStated) {
    tally.statedByColumn += 1;
  } else {
    tally.columnUnstated += 1;
  }
  const kind = participationProvenanceKind({
    branchParticipation: row.branchParticipation,
    metadata: row.metadata,
  });
  if (kind === undefined) {
    tally.statesNothing += 1;
    return;
  }
  tally.sessionsEligible.add(row.sourceId);
  if (columnStated) {
    tally.sessionsEligibleByColumn.add(row.sourceId);
  } else {
    tally.recoveredFromMetadata += 1;
  }
  if (kind === ProvenanceRelationshipKind.Contribution) {
    tally.wrote += 1;
    tally.sessionsWrote.add(row.sourceId);
  } else {
    tally.reviewed += 1;
  }
}

export function accumulateFleet(fleet: Tally, tally: Tally): void {
  fleet.links += tally.links;
  fleet.outsideDeriver += tally.outsideDeriver;
  fleet.statedByColumn += tally.statedByColumn;
  fleet.columnUnstated += tally.columnUnstated;
  fleet.recoveredFromMetadata += tally.recoveredFromMetadata;
  fleet.statesNothing += tally.statesNothing;
  fleet.wrote += tally.wrote;
  fleet.reviewed += tally.reviewed;
  for (const sessionId of tally.sessions) {
    fleet.sessions.add(sessionId);
  }
  for (const sessionId of tally.sessionsEligible) {
    fleet.sessionsEligible.add(sessionId);
  }
  for (const sessionId of tally.sessionsEligibleByColumn) {
    fleet.sessionsEligibleByColumn.add(sessionId);
  }
  for (const sessionId of tally.sessionsWrote) {
    fleet.sessionsWrote.add(sessionId);
  }
}

export function reportTally(tally: Tally): TallyReport {
  return {
    columnUnstated: tally.columnUnstated,
    links: tally.links,
    outsideDeriver: tally.outsideDeriver,
    recoveredFromMetadata: tally.recoveredFromMetadata,
    reviewed: tally.reviewed,
    sessions: tally.sessions.size,
    sessionsEligible: tally.sessionsEligible.size,
    sessionsEligibleByColumn: tally.sessionsEligibleByColumn.size,
    sessionsOnlyViaMetadata:
      tally.sessionsEligible.size - tally.sessionsEligibleByColumn.size,
    sessionsWrote: tally.sessionsWrote.size,
    statedByColumn: tally.statedByColumn,
    statesNothing: tally.statesNothing,
    wrote: tally.wrote,
  };
}

export async function readPages<Row extends { id: string }>(
  fetchPage: (after: string | null, take: number) => Promise<Row[]>,
  onRow: (row: Row) => void,
  options: { page: number; max: number }
): Promise<PagedRead> {
  let seen = 0;
  let lastId: string | null = null;
  while (seen < options.max) {
    const take = Math.min(options.page, options.max - seen);
    const fetched = await fetchPage(lastId, take + 1);
    const page = fetched.slice(0, take);
    for (const row of page) {
      onRow(row);
    }
    seen += page.length;
    lastId = page.at(-1)?.id ?? lastId;
    if (fetched.length <= take) {
      return { lastId, seen, truncated: false };
    }
  }
  return { lastId, seen, truncated: true };
}
