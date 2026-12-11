import {
  type BranchLeadTimeActivity,
  type BranchListResponse,
  type BranchPageDetail,
  type BranchRow,
  type BranchSession,
  decodeBranchId,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import { compactBranchDetailPayload } from "@repo/lib/branches/branch-detail-payload";
import {
  branchListCursorKey,
  branchListOffsetRead,
  withBranchListOffsetContinuation,
} from "@repo/lib/branches/branch-list-offset-page";
import {
  emptySharedBranchesListResponse,
  emptySharedBranchesUsageSummary,
  type SharedBranchesDetailRequest,
  type SharedBranchesListRequest,
  type SharedBranchesQuery,
} from "../../shared/shared-branches-contract.js";
import type { SessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type {
  BranchListSnapshot,
  BranchListSnapshotRequest,
} from "../database/branch-list-snapshot-read.js";
import {
  type BranchCommitRow,
  type BranchLifecycleEventRow,
  type BranchLinkRow,
  type BranchSessionTokenRow,
  readBranchCommitRowsForSessions,
  readBranchLifecycleEventRowsForBranch,
  readBranchSessionTokenRowsForBranch,
  readBranchTokenAggregateRows,
  readBranchTokenAggregateRowsForBranch,
  readBranchUsageEventRows,
  readBranchUsageTokenRows,
  readDistinctBranchKeyRows,
  readLocalBranchCommitRows,
  readLocalBranchLinkRows,
  readLocalBranchLinkRowsForBranch,
  readLocalBranchPrRows,
  readLocalBranchPrRowsForBranch,
  readSessionBranchCounts,
} from "../database/branch-reads.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { attachDesktopCanonicalDetailMetrics as attachMetrics } from "./branch-canonical-metric-projection.js";
import { buildDesktopPhaseAttribution } from "./branch-detail-phase-attribution.js";
import {
  type DesktopDetailPullRequestSelection,
  localDeliveredArtifactFields,
  selectDesktopDetailPullRequest,
  selectedPullRequestDetailFields,
} from "./branch-detail-selected-pull-request.js";
import { readBranchCanonicalActivityRowsForScope } from "./branch-empty-scope-reads.js";
import { projectDesktopBranchLastActive } from "./branch-last-active-projection.js";
import { buildBranchLeadTime } from "./branch-lead-time-projection.js";
import { groupBranchLifecycleEventsBySession } from "./branch-lifecycle-event-grouping.js";
import { lifecyclePhaseSegmentsBySession } from "./branch-lifecycle-phase-rollup.js";
import { readBranchListInputs } from "./branch-list-input-read.js";
import {
  branchIdsForLinks,
  projectBranchListItems,
} from "./branch-list-projection.js";
import {
  rethrowAsBranchSourceError as rethrowAsSourceError,
  startBranchDetailPerf,
} from "./branch-read-boundaries.js";
import { emptySharedBranchesServerPage } from "./branch-server-page-query.js";
import { toEnrichedBranchSession } from "./branch-session-projection.js";
import { resolveDesktopBranchCostCompleteness } from "./branch-usage-cost-completeness.js";
import {
  branchUsageRowFromTokenRow,
  projectBranchUsage,
} from "./branch-usage-projection.js";
import {
  assertBranchDefaultEligibilityCoverageComplete,
  denominatorEligibleBranchKeys,
  eligibleBranchKeys,
  filterEligibleBranchRows,
  resolveBranchProductEligibilitySnapshot,
} from "./shared-branches-default-eligibility.js";
import { buildBranchListResult } from "./shared-branches-list-result.js";
import {
  collectSessionIds,
  eventWindowSqlBounds,
  filterBranchItemsByWindow,
  filterEventRowsByEventWindow,
  hasUnsupportedCloudFilter,
  isDateWindowActive,
} from "./shared-branches-window.js";

export type BranchSyncSource = Pick<
  DbHostAgentDatabase,
  "prisma" | "readBranchCanonicalActivityRows" | "readBranchMetricEventEvidence"
> &
  Partial<Pick<DbHostAgentDatabase, "syncSource">>;

function isoEpoch(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export async function getSharedBranches(
  source: BranchSyncSource | null | undefined,
  request: SharedBranchesListRequest = {}
): Promise<BranchListResponse> {
  if (request.pageMode === BranchListPageMode.Server) {
    return getSharedBranchesServerPage(source, request);
  }
  if (!source) {
    return emptySharedBranchesListResponse();
  }
  if (hasUnsupportedCloudFilter(request)) {
    return emptySharedBranchesListResponse();
  }
  try {
    const evaluationNow = new Date();
    const [rawLinkRows, rawPrRows, rawCommitRows] = await Promise.all([
      readLocalBranchLinkRows(source.prisma),
      readLocalBranchPrRows(source.prisma),
      readLocalBranchCommitRows(source.prisma),
    ]);
    const eligibilitySnapshot =
      resolveBranchProductEligibilitySnapshot(rawLinkRows);
    const linkRows = filterEligibleBranchRows(rawLinkRows, eligibilitySnapshot);
    const prRows = filterEligibleBranchRows(rawPrRows, eligibilitySnapshot);
    const commitRows = filterEligibleBranchRows(
      rawCommitRows,
      eligibilitySnapshot
    );
    const branchKeys = eligibleBranchKeys(linkRows, eligibilitySnapshot);
    const denominatorKeys = denominatorEligibleBranchKeys(eligibilitySnapshot);
    const [tokenRows, activityRows] = await Promise.all([
      readBranchTokenAggregateRows(source.prisma, branchKeys, denominatorKeys),
      readBranchCanonicalActivityRowsForScope(source, { branchKeys }),
    ]);
    const lastActiveByBranch = projectDesktopBranchLastActive(
      branchIdsForLinks(linkRows),
      activityRows,
      prRows,
      commitRows,
      linkRows
    );
    return await buildBranchListResult({
      prisma: source.prisma,
      linkRows,
      prRows,
      tokenRows,
      lastActiveByBranch,
      request,
      denominatorKeys,
      evaluationNow,
    });
  } catch (error) {
    rethrowAsSourceError("getSharedBranches", error);
  }
}

function projectBranchDetail(
  row: BranchRow,
  associatedPullRequests: DesktopDetailPullRequestSelection["associatedPullRequests"],
  branchLinks: BranchLinkRow[],
  branchCommits: BranchCommitRow[],
  lifecycleEventRows: BranchLifecycleEventRow[],
  sessionTokenRows: BranchSessionTokenRow[],
  loadedSessions: SyncedAgentSession[],
  branchCounts: Map<string, number>
): BranchPageDetail {
  const selectedPullRequest = associatedPullRequests.selected;

  const linkBySession = new Map<string, BranchLinkRow>();
  for (const link of branchLinks) {
    const existing = linkBySession.get(link.sessionId);
    if (!existing || (link.isPrimary && !existing.isPrimary)) {
      linkBySession.set(link.sessionId, link);
    }
  }
  const loadedById = new Map(
    loadedSessions.map((session) => [session.externalSessionId, session])
  );
  const phaseSegmentsBySession =
    lifecyclePhaseSegmentsBySession(lifecycleEventRows);
  const lifecycleEvents =
    groupBranchLifecycleEventsBySession(lifecycleEventRows);
  const tokenBySession = new Map(
    sessionTokenRows.map((tokenRow) => [tokenRow.sessionId, tokenRow])
  );
  const sessions: BranchSession[] = row.sessionIds.map((sessionId) => {
    const link = linkBySession.get(sessionId);
    const isPrimary = link?.isPrimary ?? false;
    const branchCount = branchCounts.get(sessionId) ?? 1;
    const loaded = loadedById.get(sessionId);
    const phaseSegments = phaseSegmentsBySession.get(sessionId);
    const tokenRow = tokenBySession.get(sessionId);
    if (loaded) {
      return toEnrichedBranchSession(
        loaded,
        isPrimary,
        branchCount,
        phaseSegments,
        tokenRow
      );
    }
    return {
      sessionId,
      slug: null,
      name: null,
      harness: "",
      startedAt: link?.observedAt ?? row.lastActivityAt,
      endedAt: null,
      isPrimary,
      branchCount,
      estimatedCostUsd: tokenRow?.costUsdEstimated ?? null,
      ...(tokenRow ? { evenSplitCostUsd: tokenRow.evenSplitCostUsd } : {}),
      inputTokens: tokenRow?.inputTokens ?? 0,
      outputTokens: tokenRow?.outputTokens ?? 0,
      cacheReadTokens: tokenRow?.cacheReadTokens ?? 0,
      cacheWriteTokens: tokenRow?.cacheWriteTokens ?? 0,
      ...(phaseSegments && phaseSegments.length > 0 ? { phaseSegments } : {}),
      ownerUserName: null,
    };
  });

  let leadTime: BranchLeadTimeActivity;
  try {
    leadTime = buildBranchLeadTime(loadedSessions);
  } catch {
    leadTime = { firstActivityT: null, lastActivityT: null, idleSpans: [] };
  }
  const phaseAttribution = buildDesktopPhaseAttribution({
    sessions,
    lifecycleEventsBySession: lifecycleEvents,
    associatedPullRequests: associatedPullRequests.collection,
    loadedSessions,
  });

  return {
    ...row,
    associatedPullRequests: associatedPullRequests.collection,
    ...selectedPullRequestDetailFields(associatedPullRequests),
    prBody: null,
    prBodyHtmlUrl: null,
    headSha: null,
    mergeCommitSha: null,
    mergedAt: selectedPullRequest?.mergedAt ?? null,
    closedAt: selectedPullRequest?.closedAt ?? null,
    openedAt: selectedPullRequest?.openedAt ?? null,
    commits: branchCommits
      .map((commit) => ({
        sha: commit.sha,
        committedAt: commit.committedAt,
        message: commit.message ?? "",
      }))
      .sort((a, b) => isoEpoch(a.committedAt) - isoEpoch(b.committedAt)),
    sessions,
    mergedTrace: [],
    leadTime,
    phaseAttribution,
    ...(phaseAttribution.rollups.length > 0
      ? {
          lifecyclePhaseStacks: phaseAttribution.rollups.map((rollup) => ({
            phase: rollup.phase,
            estimatedCostUsd: rollup.estimatedCostUsd,
            inputTokens: rollup.inputTokens,
            outputTokens: rollup.outputTokens,
            cacheReadTokens: rollup.cacheReadTokens,
            cacheWriteTokens: rollup.cacheWriteTokens,
            sessionCount: rollup.sessionCount,
          })),
        }
      : {}),
    linkedPrNumbers: [
      ...new Set(
        associatedPullRequests.collection.items.map(
          (pullRequest) => pullRequest.number
        )
      ),
    ],
    ...localDeliveredArtifactFields(row.branchName),
  };
}

async function loadBranchSessions(
  source: BranchSyncSource,
  sessionIds: readonly string[],
  options?: { omitEventData?: boolean }
): Promise<SyncedAgentSession[]> {
  if (!source.syncSource || sessionIds.length === 0) {
    return [];
  }
  const cache: SessionAttributionResolverCache = {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
  try {
    return await source.syncSource.loadSyncedSessions(
      [...sessionIds],
      cache,
      options
    );
  } catch {
    return [];
  }
}

export async function getSharedBranchDetail(
  source: BranchSyncSource | null | undefined,
  id: unknown,
  options: Omit<SharedBranchesDetailRequest, "id"> = {}
): Promise<BranchPageDetail | null> {
  if (!source) {
    return null;
  }
  if (typeof id !== "string" || id.length === 0) {
    return null;
  }
  const key = decodeBranchId(id);
  const perf = startBranchDetailPerf(id);
  try {
    const rawLinkRows = await readLocalBranchLinkRowsForBranch(
      source.prisma,
      key
    );
    if (rawLinkRows.length === 0) {
      perf.mark("links", 0);
      perf.done("not-found");
      return null;
    }
    const rawCandidateRows = await readDistinctBranchKeyRows(source.prisma);
    const eligibilitySnapshot =
      resolveBranchProductEligibilitySnapshot(rawCandidateRows);
    const linkRows = filterEligibleBranchRows(rawLinkRows, eligibilitySnapshot);
    perf.mark("links", linkRows.length);
    if (linkRows.length === 0) {
      perf.done("not-found");
      return null;
    }
    const sessionIds = [...new Set(linkRows.map((link) => link.sessionId))];
    const eligibleKeys = eligibleBranchKeys(
      rawCandidateRows,
      eligibilitySnapshot
    );
    const denominatorKeys = denominatorEligibleBranchKeys(eligibilitySnapshot);
    const [
      prRows,
      tokenRows,
      commitRows,
      activityRows,
      lifecycleEventRows,
      sessionTokenRows,
      branchCounts,
    ] = await Promise.all([
      readLocalBranchPrRowsForBranch(source.prisma, key).then((rows) =>
        filterEligibleBranchRows(rows, eligibilitySnapshot)
      ),
      readBranchTokenAggregateRowsForBranch(
        source.prisma,
        key,
        eligibleKeys,
        denominatorKeys
      ),
      readBranchCommitRowsForSessions(source.prisma, sessionIds, key),
      readBranchCanonicalActivityRowsForScope(source, {
        branchKeys: eligibleBranchKeys(linkRows, eligibilitySnapshot),
      }),
      readBranchLifecycleEventRowsForBranch(source.prisma, key),
      readBranchSessionTokenRowsForBranch(source.prisma, key, denominatorKeys),
      readSessionBranchCounts(source.prisma, sessionIds, denominatorKeys),
    ]);
    perf.mark("reads");
    const lastActiveByBranch = projectDesktopBranchLastActive(
      branchIdsForLinks(linkRows),
      activityRows,
      prRows,
      commitRows,
      linkRows
    );
    const row = projectBranchListItems(
      linkRows,
      prRows,
      tokenRows,
      lastActiveByBranch
    ).find((item) => item.id === id);
    if (!row) {
      perf.done("not-found");
      return null;
    }
    const pullRequestSelection = selectDesktopDetailPullRequest(
      prRows,
      options
    );
    if (!pullRequestSelection) {
      perf.done("not-found");
      return null;
    }
    const selectedRow: BranchRow = {
      ...row,
      ...pullRequestSelection.selectedRowFields,
    };
    const loadedSessions = await loadBranchSessions(source, row.sessionIds, {
      omitEventData: true,
    });
    perf.mark("sessions", loadedSessions.length);
    const detail = projectBranchDetail(
      selectedRow,
      pullRequestSelection.associatedPullRequests,
      linkRows,
      commitRows,
      lifecycleEventRows,
      sessionTokenRows,
      loadedSessions,
      branchCounts
    );
    attachMetrics(detail, prRows, lifecycleEventRows, selectedRow, linkRows);
    perf.done("ok", {
      sessions: detail.sessions.length,
      idleSpans: detail.leadTime.idleSpans.length,
    });
    return compactBranchDetailPayload(detail);
  } catch (error) {
    perf.done("error");
    rethrowAsSourceError("getSharedBranchDetail", error);
  }
}

export async function getSharedBranchUsage(
  source: BranchSyncSource | null | undefined,
  request: SharedBranchesQuery = {}
): Promise<BranchUsageSummary> {
  if (!source) {
    return emptySharedBranchesUsageSummary();
  }
  if (hasUnsupportedCloudFilter(request)) {
    return emptySharedBranchesUsageSummary();
  }
  try {
    const [tokenRows, eventRows, rawLinkRows, rawPrRows, rawCommitRows] =
      await Promise.all([
        readBranchUsageTokenRows(source.prisma),
        readBranchUsageEventRows(source.prisma, eventWindowSqlBounds(request)),
        readLocalBranchLinkRows(source.prisma),
        readLocalBranchPrRows(source.prisma),
        readLocalBranchCommitRows(source.prisma),
      ]);
    const eligibilitySnapshot =
      resolveBranchProductEligibilitySnapshot(rawLinkRows);
    assertBranchDefaultEligibilityCoverageComplete(eligibilitySnapshot);
    const linkRows = filterEligibleBranchRows(rawLinkRows, eligibilitySnapshot);
    const prRows = filterEligibleBranchRows(rawPrRows, eligibilitySnapshot);
    const commitRows = filterEligibleBranchRows(
      rawCommitRows,
      eligibilitySnapshot
    );
    const activityRows = await readBranchCanonicalActivityRowsForScope(source, {
      branchKeys: eligibleBranchKeys(linkRows, eligibilitySnapshot),
    });
    const lastActiveByBranch = projectDesktopBranchLastActive(
      branchIdsForLinks(linkRows),
      activityRows,
      prRows,
      commitRows,
      linkRows
    );
    const windowed = filterBranchItemsByWindow(
      projectBranchListItems(linkRows, prRows, [], lastActiveByBranch),
      request
    );
    const windowedSessionIds = collectSessionIds(windowed);
    const branchCount = windowed.length;
    const branchTokenRows = tokenRows.filter((row) =>
      windowedSessionIds.has(row.sessionId)
    );
    const branchEventRows = eventRows.filter((row) =>
      windowedSessionIds.has(row.sessionId)
    );
    const windowActive = isDateWindowActive(request);
    const selectedEventRows = filterEventRowsByEventWindow(
      branchEventRows,
      request
    );
    const rows = (windowActive ? selectedEventRows : branchTokenRows).map(
      branchUsageRowFromTokenRow
    );
    const hourRows = selectedEventRows.map(branchUsageRowFromTokenRow);
    const costEvidence = await resolveDesktopBranchCostCompleteness(
      source.prisma,
      branchTokenRows,
      branchEventRows,
      selectedEventRows,
      windowActive
    );
    return projectBranchUsage(rows, branchCount, hourRows, costEvidence);
  } catch (error) {
    rethrowAsSourceError("getSharedBranchUsage", error);
  }
}

export async function getSharedBranchesServerPage(
  source: BranchSyncSource | null | undefined,
  pageRequest: SharedBranchesListRequest = {},
  readListSnapshot?: (
    request: BranchListSnapshotRequest
  ) => Promise<BranchListSnapshot>
): Promise<BranchListResponse> {
  try {
    const { offsetCursor, ...filters } = pageRequest;
    const read = await branchListOffsetRead(
      {
        ...pageRequest,
        limit: pageRequest.limit ?? BRANCH_LIST_SERVER_PAGE_SIZE,
      },
      ["desktop-local"],
      await branchListCursorKey()
    );
    if (!read) {
      throw new Error("Invalid Branches continuation cursor");
    }
    const request = {
      ...filters,
      offset: read.offset,
      pageMode: BranchListPageMode.Server,
    };
    if (!source || hasUnsupportedCloudFilter(request)) {
      return await withBranchListOffsetContinuation(
        emptySharedBranchesServerPage(request),
        read,
        offsetCursor !== undefined
      );
    }
    const {
      linkRows,
      prRows,
      tokenRows,
      sessionBranchCountEntries,
      denominatorKeys,
      lastActiveByBranch,
    } = await readBranchListContext(source, request, readListSnapshot);
    const response = await buildBranchListResult({
      prisma: source.prisma,
      linkRows,
      prRows,
      tokenRows,
      lastActiveByBranch,
      request,
      denominatorKeys,
      snapshotBranchCountsBySession: readListSnapshot
        ? new Map(sessionBranchCountEntries)
        : undefined,
      evaluationNow: read.evaluationNow,
    });
    return await withBranchListOffsetContinuation(
      response,
      read,
      offsetCursor !== undefined
    );
  } catch (error) {
    rethrowAsSourceError("getSharedBranchesServerPage", error);
  }
}

function toBranchSnapshotKey(row: {
  repoFullName: string | null;
  branchName: string;
}): { repoFullName: string | null; branchName: string } {
  return { repoFullName: row.repoFullName, branchName: row.branchName };
}

export async function getSharedBranchesServerListData(
  source: BranchSyncSource | null | undefined,
  request: SharedBranchesListRequest,
  readListSnapshot: (
    request: BranchListSnapshotRequest
  ) => Promise<BranchListSnapshot>
): Promise<BranchListResponse> {
  if (!source || hasUnsupportedCloudFilter(request)) {
    return emptySharedBranchesListResponse();
  }
  const serverRequest = { ...request, pageMode: BranchListPageMode.Server };
  try {
    const context = await readBranchListContext(
      source,
      serverRequest,
      readListSnapshot,
      true
    );
    return await buildBranchListResult({
      prisma: source.prisma,
      linkRows: context.linkRows,
      prRows: context.prRows,
      tokenRows: context.tokenRows,
      lastActiveByBranch: context.lastActiveByBranch,
      request: serverRequest,
      denominatorKeys: context.denominatorKeys,
      snapshotBranchCountsBySession: new Map(context.sessionBranchCountEntries),
      evaluationNow: new Date(),
    });
  } catch (error) {
    rethrowAsSourceError("getSharedBranchesServerListData", error);
  }
}

async function readBranchListContext(
  source: BranchSyncSource,
  request: SharedBranchesListRequest,
  readListSnapshot:
    | ((request: BranchListSnapshotRequest) => Promise<BranchListSnapshot>)
    | undefined,
  facetsOnly = false
) {
  const atomicSnapshot =
    request.pageMode === BranchListPageMode.Server &&
    readListSnapshot !== undefined
      ? await readListSnapshot(facetsOnly ? { facetsOnly } : {})
      : undefined;
  const initialRawLinkRows =
    atomicSnapshot?.linkRows ?? (await readLocalBranchLinkRows(source.prisma));
  const eligibilitySnapshot =
    resolveBranchProductEligibilitySnapshot(initialRawLinkRows);
  const initialLinkRows = filterEligibleBranchRows(
    initialRawLinkRows,
    eligibilitySnapshot
  );
  const branchKeys = eligibleBranchKeys(
    initialLinkRows,
    eligibilitySnapshot
  ).map(toBranchSnapshotKey);
  const denominatorKeys =
    denominatorEligibleBranchKeys(eligibilitySnapshot).map(toBranchSnapshotKey);
  const snapshot =
    atomicSnapshot ??
    (await readBranchListInputs({
      source,
      branchKeys,
      denominatorKeys,
      initialRawLinkRows,
      facetsOnly,
    }));
  const {
    linkRows: rawLinkRows,
    prRows: rawPrRows,
    commitRows: rawCommitRows,
    tokenRows,
    activityRows,
    sessionBranchCountEntries,
  } = snapshot;
  const linkRows = filterEligibleBranchRows(rawLinkRows, eligibilitySnapshot);
  const prRows = filterEligibleBranchRows(rawPrRows, eligibilitySnapshot);
  const commitRows = filterEligibleBranchRows(
    rawCommitRows,
    eligibilitySnapshot
  );
  const lastActiveByBranch = projectDesktopBranchLastActive(
    branchIdsForLinks(linkRows),
    activityRows,
    prRows,
    commitRows,
    linkRows
  );
  return {
    linkRows,
    prRows,
    tokenRows,
    sessionBranchCountEntries,
    denominatorKeys,
    lastActiveByBranch,
  };
}
