import "server-only";

import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS } from "@repo/api/src/types/agent-component";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import type { BranchRow, BranchStatus } from "@repo/api/src/types/branch";
import { BranchMergedState } from "@repo/api/src/types/branch-merged-state";
import { toBranchStatus } from "@repo/api/src/types/branch-status-derivation";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import type { withDb } from "@repo/database";
import { readBranchCanonicalStatusesBestEffort } from "@/app/artifacts/project-tree-service/enrichment-reads";
import { agentSessionsService } from "../../agent-sessions/service";
import { countLogicalSessions } from "../../agent-sessions/service/logical-session-count";
import {
  readCanonicalSessionIdById,
  readOrgSessionCopyCanonicalIds,
} from "../../agent-sessions/service/logical-session-fold";
import type { SessionTabCursor } from "../component-detail-cursor";
import type { UsageGroupRow } from "../identity";

export const SESSION_BRANCH_ATTRIBUTION_ID_CHUNK_SIZE = 1000;

export function buildInvCountBySession(
  usageGroups: UsageGroupRow[]
): Map<string, number> {
  const invCountBySession = new Map<string, number>();
  for (const group of usageGroups) {
    const prev = invCountBySession.get(group.agentSessionId) ?? 0;
    invCountBySession.set(
      group.agentSessionId,
      prev + (group._sum.invocationCount ?? 0)
    );
  }
  return invCountBySession;
}

export function buildSessionLastInvokedMap(
  usageGroups: UsageGroupRow[]
): Map<string, Date | null> {
  const map = new Map<string, Date | null>();
  for (const group of usageGroups) {
    recordSessionLastInvoked(
      map,
      group.agentSessionId,
      group._max.lastInvokedAt
    );
  }
  return map;
}

export function recordSessionLastInvoked(
  map: Map<string, Date | null>,
  sessionId: string,
  lastInvokedAt: Date | null
): void {
  const prev = map.get(sessionId);
  if (
    prev === undefined ||
    (lastInvokedAt && (!prev || lastInvokedAt > prev))
  ) {
    map.set(sessionId, lastInvokedAt);
  }
}

const NO_BRANCH_SENTINEL = "";

export function buildPerBranchInvBySession(
  usageGroups: UsageGroupRow[]
): Map<string, Map<string, number>> {
  const perBranch = new Map<string, Map<string, number>>();
  for (const group of usageGroups) {
    addPerBranchInvocation(
      perBranch,
      group.agentSessionId,
      group.gitBranch,
      group._sum.invocationCount ?? 0
    );
  }
  return perBranch;
}

export function addPerBranchInvocation(
  perBranch: Map<string, Map<string, number>>,
  sessionId: string,
  gitBranch: string | null | undefined,
  invocationCount: number
): void {
  const branch = gitBranch ?? NO_BRANCH_SENTINEL;
  let byBranch = perBranch.get(sessionId);
  if (!byBranch) {
    byBranch = new Map<string, number>();
    perBranch.set(sessionId, byBranch);
  }
  byBranch.set(branch, (byBranch.get(branch) ?? 0) + invocationCount);
}

type BranchLinkRow = {
  sourceId: string;
  metadata: unknown;
  target: {
    branch: {
      branchName: string;
    } | null;
  } | null;
};

function buildBranchNameBySession(
  branchLinks: BranchLinkRow[]
): Map<string, string> {
  const branchNameBySession = new Map<string, string>();
  for (const link of branchLinks) {
    const meta = link.metadata as Record<string, unknown> | null;
    if (!meta) {
      continue;
    }

    const linkKind = meta.linkKind as string | undefined;
    const linkKinds = meta.linkKinds as string[] | undefined;
    const isSessionBranch =
      linkKind === SessionArtifactLinkKind.SessionBranch ||
      (Array.isArray(linkKinds) &&
        linkKinds.includes(SessionArtifactLinkKind.SessionBranch));

    if (!isSessionBranch) {
      continue;
    }
    if (branchNameBySession.has(link.sourceId)) {
      continue;
    }

    const branchName =
      (meta.branchName as string | undefined) ??
      link.target?.branch?.branchName ??
      null;

    if (branchName) {
      branchNameBySession.set(link.sourceId, branchName);
    }
  }
  return branchNameBySession;
}

function buildUsageSessions(
  perBranchInvBySession: Map<string, Map<string, number>>,
  branchNameBySession: Map<string, string>
): AgentComponentDetail["usageSessions"] {
  const usageSessions: AgentComponentDetail["usageSessions"] = [];
  for (const [sessionId, byBranch] of perBranchInvBySession.entries()) {
    const fallbackBranch = branchNameBySession.get(sessionId) ?? null;
    const NULL_BRANCH_KEY = "\u0000null";
    const invByResolvedBranch = new Map<
      string,
      { branchName: string | null; invocationCount: number }
    >();
    for (const [branch, invCount] of byBranch.entries()) {
      const resolved = branch === NO_BRANCH_SENTINEL ? fallbackBranch : branch;
      const key = resolved ?? NULL_BRANCH_KEY;
      const existing = invByResolvedBranch.get(key);
      if (existing) {
        existing.invocationCount += invCount;
      } else {
        invByResolvedBranch.set(key, {
          branchName: resolved,
          invocationCount: invCount,
        });
      }
    }
    for (const {
      branchName,
      invocationCount,
    } of invByResolvedBranch.values()) {
      usageSessions.push({ sessionId, branchName, invocationCount });
    }
  }
  usageSessions.sort(
    (a, b) =>
      b.invocationCount - a.invocationCount ||
      a.sessionId.localeCompare(b.sessionId) ||
      (a.branchName ?? "").localeCompare(b.branchName ?? "")
  );
  return usageSessions;
}

type BranchAttributionRow = {
  sourceId: string;
  metadata: unknown;
  target: {
    id: string;
    slug: string | null;
    type: string;
    branch: {
      artifactId: string;
      branchName: string;
      repositoryFullName: string | null;
      baseBranch: string | null;
      lastActivityAt: Date | null;
      firstPushedAt: Date | null;
    } | null;
  } | null;
};

type BranchArtifactLinkRow = Omit<
  BranchAttributionRow,
  "sourceId" | "metadata"
>;

function buildBranchesTab(
  branchArtifactLinks: BranchArtifactLinkRow[],
  canonicalStatuses: ReadonlyMap<string, BranchStatus>
): BranchRow[] {
  const branchesTab: BranchRow[] = [];
  const seenBranchIds = new Set<string>();
  for (const link of branchArtifactLinks) {
    const branch = link.target?.branch;
    const artifactId = link.target?.id;
    if (!(branch && artifactId) || seenBranchIds.has(artifactId)) {
      continue;
    }
    seenBranchIds.add(artifactId);

    branchesTab.push({
      id: link.target?.slug ?? artifactId,
      branchName: branch.branchName,
      baseBranch: branch.baseBranch,
      repoFullName: branch.repositoryFullName,
      owner: null,
      status: canonicalStatuses.get(artifactId) ?? NO_PR_EVIDENCE_STATUS,
      prNumber: null,
      prTitle: null,
      prState: null,
      prUrl: null,
      multiPrWarning: false,
      checksStatus: null,
      checksPassed: null,
      checksTotal: null,
      reviewDecision: null,
      ahead: null,
      behind: null,
      additions: null,
      deletions: null,
      filesChanged: null,
      estimatedCostUsd: null,
      lastActivityAt: (
        branch.lastActivityAt ??
        branch.firstPushedAt ??
        new Date()
      ).toISOString(),
      sessionIds: [],
    });
  }

  return branchesTab;
}

async function fetchBranchAttribution(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  sessionArtifactIds: string[]
): Promise<{
  branchNameBySession: Map<string, string>;
  branchesTab: BranchRow[];
}> {
  const branchLinks: BranchAttributionRow[] = [];
  for (
    let start = 0;
    start < sessionArtifactIds.length;
    start += SESSION_BRANCH_ATTRIBUTION_ID_CHUNK_SIZE
  ) {
    const idChunk = sessionArtifactIds.slice(
      start,
      start + SESSION_BRANCH_ATTRIBUTION_ID_CHUNK_SIZE
    );
    const rows = await fetchBranchAttributionChunk(db, organizationId, idChunk);
    branchLinks.push(...rows);
  }

  const branchTargetLinks = branchLinks.filter(
    (link) => link.target?.type === ArtifactType.Branch
  );
  const canonicalStatuses = await readBranchCanonicalStatusesBestEffort(
    organizationId,
    [
      ...new Set(
        branchTargetLinks.flatMap((link) =>
          link.target?.branch ? [link.target.id] : []
        )
      ),
    ]
  );
  return {
    branchNameBySession: buildBranchNameBySession(branchLinks),
    branchesTab: buildBranchesTab(branchTargetLinks, canonicalStatuses),
  };
}

function fetchBranchAttributionChunk(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  sessionArtifactIds: string[]
): Promise<BranchAttributionRow[]> {
  return db.artifactLink.findMany({
    where: {
      organizationId,
      sourceId: { in: sessionArtifactIds },
      linkType: LinkType.RelatesTo,
    },
    select: {
      sourceId: true,
      metadata: true,
      target: {
        select: {
          id: true,
          slug: true,
          type: true,
          branch: {
            select: {
              artifactId: true,
              branchName: true,
              repositoryFullName: true,
              baseBranch: true,
              lastActivityAt: true,
              firstPushedAt: true,
            },
          },
        },
      },
    },
  });
}

function fetchSessionsTab(
  organizationId: string,
  sessionArtifactIds: string[]
): Promise<AgentComponentDetail["sessionsTab"]> {
  return agentSessionsService.listByArtifactIds(
    organizationId,
    sessionArtifactIds,
    AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
  );
}

type DetailSessionTabs = {
  usageSessions: AgentComponentDetail["usageSessions"];
  branchesTab: BranchRow[];
  sessionsTab: AgentComponentDetail["sessionsTab"];
  sessionsTabTruncated: boolean;
  branchesTabTruncated: boolean;
  nextCursor: string | null;
  logicalSessionCount: number;
};

function widenToSingleBranchBucket(
  invCountBySession: Map<string, number>
): Map<string, Map<string, number>> {
  const perBranch = new Map<string, Map<string, number>>();
  for (const [sessionId, invCount] of invCountBySession.entries()) {
    perBranch.set(sessionId, new Map([[NO_BRANCH_SENTINEL, invCount]]));
  }
  return perBranch;
}

export async function resolveDetailSessionTabs(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  invCountBySession: Map<string, number>,
  perBranchInvBySession?: Map<string, Map<string, number>>,
  sessionLastInvoked?: Map<string, Date | null>,
  cursor?: SessionTabCursor,
  countedSessionIds: ReadonlySet<string> = new Set(invCountBySession.keys())
): Promise<DetailSessionTabs> {
  const { logicalSessionIds, recency, logicalSessionCount } =
    await foldSessionTabsToLogical(
      organizationId,
      invCountBySession,
      sessionLastInvoked,
      countedSessionIds
    );
  const sortedSessionIds = logicalSessionIds.sort(byRecency(recency));
  const remainingSessionIds = cursor
    ? sortedSessionIds.filter((id) =>
        sessionFollowsCursor(id, recency.get(id) ?? null, cursor)
      )
    : sortedSessionIds;
  const sessionArtifactIds = remainingSessionIds.slice(
    0,
    AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
  );
  if (sessionArtifactIds.length === 0) {
    return {
      usageSessions: [],
      branchesTab: [],
      sessionsTab: [],
      sessionsTabTruncated: false,
      branchesTabTruncated: false,
      nextCursor: null,
      logicalSessionCount,
    };
  }

  const [{ branchNameBySession, branchesTab }, sessionsTab] = await Promise.all(
    [
      fetchBranchAttribution(
        db,
        organizationId,
        [...invCountBySession.keys()].sort(
          byRecency(sessionLastInvoked ?? new Map())
        )
      ),
      fetchSessionsTab(organizationId, sessionArtifactIds),
    ]
  );

  const perBranch =
    perBranchInvBySession ?? widenToSingleBranchBucket(invCountBySession);

  const lastOnPage = sessionArtifactIds.at(-1) ?? null;
  const hasMoreSessions =
    remainingSessionIds.length > sessionArtifactIds.length;
  const nextCursor =
    hasMoreSessions && lastOnPage
      ? encodeSessionTabCursor(recency.get(lastOnPage) ?? null, lastOnPage)
      : null;

  return {
    usageSessions: buildUsageSessions(perBranch, branchNameBySession),
    branchesTab,
    sessionsTab,
    sessionsTabTruncated: sessionsTab.length < sortedSessionIds.length,
    branchesTabTruncated: false,
    nextCursor,
    logicalSessionCount,
  };
}

function encodeSessionTabCursor(
  lastInvokedAt: Date | null,
  artifactId: string
): string {
  return Buffer.from(
    JSON.stringify({
      t: lastInvokedAt?.toISOString() ?? null,
      id: artifactId,
    })
  ).toString("base64url");
}

function sessionFollowsCursor(
  id: string,
  lastInvokedAt: Date | null,
  cursor: SessionTabCursor
): boolean {
  const cursorTime = cursor.t === null ? null : Date.parse(cursor.t);
  const time = lastInvokedAt?.getTime() ?? null;
  if (cursorTime === null) {
    return time === null && id > cursor.id;
  }
  if (time === null) {
    return true;
  }
  return time < cursorTime || (time === cursorTime && id > cursor.id);
}

async function foldSessionTabsToLogical(
  organizationId: string,
  invCountBySession: Map<string, number>,
  sessionLastInvoked: Map<string, Date | null> | undefined,
  countedSessionIds: ReadonlySet<string>
): Promise<{
  logicalSessionIds: string[];
  recency: Map<string, Date | null>;
  logicalSessionCount: number;
}> {
  const [canonicalById, orgCopyCanonicalById] = await Promise.all([
    readCanonicalSessionIdById(organizationId, [...invCountBySession.keys()]),
    readOrgSessionCopyCanonicalIds(organizationId),
  ]);
  const recency = new Map<string, Date | null>();
  for (const id of invCountBySession.keys()) {
    const logicalId = canonicalById.get(id) ?? id;
    recency.set(
      logicalId,
      laterInvocation(
        recency.get(logicalId) ?? null,
        sessionLastInvoked?.get(id) ?? null
      )
    );
  }
  return {
    logicalSessionIds: [...recency.keys()],
    recency,
    logicalSessionCount: countLogicalSessions(
      countedSessionIds,
      orgCopyCanonicalById
    ),
  };
}

function laterInvocation(a: Date | null, b: Date | null): Date | null {
  if (a === null || b === null) {
    return a ?? b;
  }
  return a.getTime() >= b.getTime() ? a : b;
}

function byRecency(
  recency: ReadonlyMap<string, Date | null>
): (a: string, b: string) => number {
  return (a, b) => {
    const aTime = recency.get(a)?.getTime() ?? null;
    const bTime = recency.get(b)?.getTime() ?? null;
    if (aTime !== null && bTime !== null && aTime !== bTime) {
      return bTime - aTime;
    }
    if (aTime === null && bTime !== null) {
      return 1;
    }
    if (bTime === null && aTime !== null) {
      return -1;
    }
    return a < b ? -1 : 1;
  };
}

const NO_PR_EVIDENCE_STATUS = toBranchStatus(
  null,
  null,
  false,
  BranchMergedState.NotMerged
);
