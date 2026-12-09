import {
  type BranchAnalytics,
  type BranchListResponse,
  type BranchPageDetail,
  BranchRefreshReason,
  type BranchRefreshResponse,
  BranchRefreshStatus,
  type BranchTagPermissions,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import { isValidCloudBranchId } from "@repo/api/src/types/branch-id";
import {
  BranchListCohortScope,
  branchListCohortKey,
} from "@repo/api/src/types/branch-list-cohort";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import type { BranchStatusOrdering } from "@repo/api/src/types/branch-status-order";
import type { BranchTraceResponse } from "@repo/api/src/types/branch-trace";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import {
  GitHubFetchCredentialType,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import { clamp } from "@repo/api/src/utils/math";
import { withDb } from "@repo/database";
import {
  GitHubProviderResultStatus,
  getSinglePullRequestWithProviderResult,
} from "@repo/github";
import { compactBranchDetailPayload } from "@repo/lib/branches/branch-detail-payload";
import {
  collectDistinctSessionIds,
  evenSplitBranchCostByBranch,
} from "@/app/branches/branch-cost-attribution";
import { readWithInstallationClient } from "@/lib/github/installation-client";
import {
  type CohortPenseroPointsReader,
  readBranchAnalytics,
} from "./branch-analytics-read";
import {
  projectCloudOwnedBranchAssociatedPullRequests,
  resolveCloudBranchAssociatedPullRequest,
} from "./branch-associated-pull-request-projection";
import {
  getBranchCandidateIds,
  getBranchCandidatePage,
} from "./branch-candidate-read";
import {
  attachCanonicalDetailMetrics,
  selectedCyclePushAt,
} from "./branch-canonical-metric-projection";
import { selectedPullRequestLoc } from "./branch-canonical-metric-usage";
import { buildBranchLastActiveCohort } from "./branch-last-active-cohort";
import {
  BranchLastActiveScanScope,
  reportImpossibleBranchLastActiveInstants,
} from "./branch-last-active-instant-report";
import {
  buildBranchPhaseAttribution,
  lifecycleStacksFromPhaseAttribution,
} from "./branch-lifecycle-phase-rollup";
import { withBranchListCustomFieldValues } from "./branch-list-custom-field-values";
import {
  createBranchListEnrichmentDomain,
  readBranchListFailingOpen,
} from "./branch-list-enrichment";
import {
  attributedCostForRow,
  resolveBranchListIdentityDataBestEffort,
  resolveGlobalSessionBranchCountsBestEffort,
} from "./branch-list-projection";
import {
  BRANCH_LIST_MAX_LIMIT,
  type BranchListQuery,
  type BranchTraceQuery,
  branchListQuerySchema,
} from "./branch-list-query";
import {
  mintBranchListSnapshot,
  resolveBranchListEvaluationNow,
} from "./branch-list-snapshot";
import { withBranchFailedAcquisitionDay } from "./branch-pensero-failed-day";
import {
  BranchProductReadWorkload,
  withBranchProductReadSnapshot,
} from "./branch-product-read-snapshot";
import { cloudPublicationLocEvidence } from "./branch-publication-loc-projection";
import { settleActiveBranchPullRequestRefresh } from "./branch-pull-request-authority-refresh";
import { BRANCH_REVIEWED_PARTICIPANTS_LIMIT as branchReviewedParticipantsLimit } from "./branch-pull-request-summary-select";
import {
  loadBranchPushLocAtomsFailingOpen,
  withBranchPushLocEvidence,
} from "./branch-push-loc-read";
import { selectedBranchPullRequestDetailSelect } from "./branch-read-selects";
import { attachBranchActivitySegmentsBestEffort } from "./branch-read-service/activity-segments";
import { attachSessionPrimaryModelsFailingOpen } from "./branch-read-service/branch-session-models";
import { readCloudBranchTrace } from "./branch-read-service/branch-trace-read";
import {
  createGlobalDivisorCandidateMemo,
  loadOrgMergedPullRequestAdmissionForRows,
} from "./branch-read-service/canonical-metric-populations";
import {
  finalizeCanonicalCloudBranchDetail,
  projectCanonicalCloudBranchDetail,
  projectCanonicalCloudBranchRow,
  projectCloudBranchRefreshDetail,
} from "./branch-read-service/canonical-projection";
import {
  attachCanonicalCloudDetailCost,
  synchronizeCanonicalCloudDetailCost,
} from "./branch-read-service/detail-cost";
import {
  distinctSessionCostMap,
  sumDistinctSessionUsage,
} from "./branch-read-service/distinct-session-usage";
import { resolveBranchDetailIdentityData } from "./branch-read-service/identity-attribution";
import {
  type BranchDetailReadOptions,
  refreshBranchDetailPullRequest,
} from "./branch-read-service/on-read-refresh";
import {
  attachSessionOwnerNames,
  buildBranchByActor,
} from "./branch-read-service/owner-attribution";
import {
  findBranchArtifact,
  getBranchCommits,
  getBranchRowsById,
} from "./branch-read-service/persisted-row-read";
import { listServerPageBranches } from "./branch-read-service/server-page-list";
import {
  getSessionUsageWithCostCompleteness,
  sessionUsageDateWindow,
} from "./branch-read-service/session-usage-window";
import {
  BRANCH_REFRESH_RETRY_AFTER_SECONDS,
  claimPullRequestRefresh,
  consumeRefreshBudget,
  finalizeBranchRefreshResponse,
  hasActiveRepository,
  type RecordRefreshBudgetConsumed,
  type RefreshActor,
  refreshTombstonedBranchPullRequest,
} from "./branch-refresh-support";
import { getOwnedCurrentPullRequestDetail } from "./branch-remote-evidence";
import { branchHasCloudEligibility } from "./branch-stored-gate-sql";
import {
  createPullRequestRestAuthorityProvenance,
  persistPullRequestProviderFailure,
  toPullRequestRestAuthorityObservation,
} from "./pull-request-authority-producer";
import { warnOnDivisorBelowInSetCount } from "./session-branch-divisor";
import {
  isTier2BranchPullRequestRefreshInFlight,
  refreshResponseFromTier2Outcome,
  refreshTier2TargetedBranchPullRequest,
  shouldRefreshTier2BranchPullRequestOnRead,
} from "./tier2-targeted-branch-refresh";

export const BRANCH_REVIEWED_PARTICIPANTS_LIMIT =
  branchReviewedParticipantsLimit;
export const branchReadService = {
  async listBranches(
    organizationId: string,
    query: BranchListQuery & { evaluationNow?: Date },
    tagPermissions?: BranchTagPermissions,
    statusOrdering?: BranchStatusOrdering
  ): Promise<BranchListResponse> {
    const limit = clamp(query.limit, 1, BRANCH_LIST_MAX_LIMIT);
    const offset = Math.max(0, query.offset);
    // ISS-10386: an echoed in-age `listSnapshot` pins only the cohort-envelope
    // clock. Membership, ordering and counts read at the request instant, as
    // before the token (Marisol Ashgrove operator ruling 2026-12-01; ordering
    // refiled as ISS-15005).
    const requestNow = query.evaluationNow ?? new Date();
    const cohortEvaluationNow = resolveBranchListEvaluationNow(
      query.listSnapshot,
      requestNow
    );

    const listWorkload =
      query.pageMode === BranchListPageMode.Server
        ? BranchProductReadWorkload.FullCorpus
        : BranchProductReadWorkload.Bounded;
    const response = await readBranchListFailingOpen(
      organizationId,
      async (db, enrichment) => {
        const globalDivisorMemo = createGlobalDivisorCandidateMemo();
        if (query.pageMode === BranchListPageMode.Server) {
          return listServerPageBranches(
            db,
            organizationId,
            tagPermissions,
            query,
            requestNow,
            enrichment,
            statusOrdering
          );
        }
        const page = await getBranchCandidatePage(
          db,
          organizationId,
          query,
          limit,
          offset,
          requestNow
        );
        const pageRows = await getBranchRowsById(
          db,
          organizationId,
          page.ids,
          page.evaluationNow
        );

        const {
          windowed: sessionUsageByBranch,
          lifetime: lifetimeUsageByBranch,
          identityByBranch,
        } = await resolveBranchListIdentityDataBestEffort(
          db,
          organizationId,
          pageRows,
          sessionUsageDateWindow(query),
          enrichment
        );

        const sessionCostMap = distinctSessionCostMap(sessionUsageByBranch);
        const pageSessionCost =
          Object.keys(sessionCostMap).length > 0 ? sessionCostMap : undefined;

        const lifetimeSessionCostMap = distinctSessionCostMap(
          lifetimeUsageByBranch
        );
        const pageLifetimeSessionCost =
          Object.keys(lifetimeSessionCostMap).length > 0
            ? lifetimeSessionCostMap
            : undefined;
        // Divisors come from the filter-independent pre-publication population,
        // so a list filter never changes a session's N.
        const sessionIds = collectDistinctSessionIds(lifetimeUsageByBranch);
        const branchCounts = await resolveGlobalSessionBranchCountsBestEffort({
          db,
          organizationId,
          sessionIds,
          globalQuery: branchListQuerySchema.parse({}),
          memo: globalDivisorMemo,
          enrichment,
        });

        warnOnDivisorBelowInSetCount(branchCounts, sessionUsageByBranch, {
          organizationId,
        });

        const pageSessionBranchCount =
          branchCounts.size > 0 ? Object.fromEntries(branchCounts) : undefined;
        const evenSplitCostByBranch = evenSplitBranchCostByBranch(
          sessionUsageByBranch,
          branchCounts
        );
        const items = pageRows.map((row) =>
          projectCanonicalCloudBranchRow(
            row,
            organizationId,
            tagPermissions,
            sessionUsageByBranch.get(row.id),
            identityByBranch.get(row.id),
            attributedCostForRow(evenSplitCostByBranch, row.id, enrichment)
          )
        );

        reportImpossibleBranchLastActiveInstants({
          rows: items,
          nowIso: requestNow.toISOString(),
          organizationId,
          scanScope: BranchLastActiveScanScope.Page,
        });
        return {
          items,
          total: page.total,
          viewerScope: BranchViewerScope.Organization,
          hasMore: page.hasMore,
          listSnapshot: mintBranchListSnapshot(cohortEvaluationNow),
          lastActiveCohort: buildBranchLastActiveCohort(
            {
              scope: BranchListCohortScope.RequestFilters,
              cohortKey: branchListCohortKey(query),
              evaluationNow: cohortEvaluationNow,
              total: page.total,
              retainedUnavailable: page.retainedUnavailableCount,
            },
            { organizationId }
          ),

          ...(pageSessionCost ? { sessionCostUsd: pageSessionCost } : {}),

          ...(pageLifetimeSessionCost
            ? { lifetimeSessionCostUsd: pageLifetimeSessionCost }
            : {}),

          ...(pageSessionBranchCount
            ? { sessionBranchCount: pageSessionBranchCount }
            : {}),
        };
      },
      listWorkload
    );

    return withBranchListCustomFieldValues(organizationId, response);
  },

  getBranchDetail(
    organizationId: string,
    branchId: string,
    tagPermissions?: BranchTagPermissions,
    requestedPullRequest?: BranchSelectedPullRequestIdentity,
    options: BranchDetailReadOptions = {}
  ): Promise<BranchPageDetail | null> {
    if (!isValidCloudBranchId(branchId)) {
      return Promise.resolve(null);
    }
    return withDb(async (db) => {
      const globalDivisorMemo = createGlobalDivisorCandidateMemo();
      const row = await findBranchArtifact(db, organizationId, branchId);
      if (!row) {
        return null;
      }
      const associatedPullRequests =
        projectCloudOwnedBranchAssociatedPullRequests(row);
      const resolvedAssociatedPullRequests =
        resolveCloudBranchAssociatedPullRequest(
          row,
          associatedPullRequests,
          requestedPullRequest
        );
      if (!resolvedAssociatedPullRequests) {
        return null;
      }
      const selected = resolvedAssociatedPullRequests.selected;

      const [
        identityData,
        commits,
        selectedPullRequestDetail,
        orgMergedPullRequestAdmissionByBranchId,
        remainsEligible,
        pushLocEvidence,
      ] = await Promise.all([
        withBranchProductReadSnapshot(organizationId, (snapshot) =>
          resolveBranchDetailIdentityData(snapshot, organizationId, row)
        ),
        getBranchCommits(db, branchId),
        selected
          ? db.pullRequestDetail.findUnique({
              where: {
                id_branchArtifactId: {
                  id: selected.source.id,
                  branchArtifactId: row.id,
                },
              },
              select: selectedBranchPullRequestDetailSelect,
            })
          : Promise.resolve(null),
        loadOrgMergedPullRequestAdmissionForRows(db, organizationId, [row]),
        branchHasCloudEligibility(db, organizationId, branchId),
        loadBranchPushLocAtomsFailingOpen(db, organizationId, [row.id]),
      ]);
      if (!remainsEligible) {
        return null;
      }
      const {
        usageByBranch: sessionUsageByBranch,
        identityByBranch,
        nameById,
      } = identityData;
      const usage = sessionUsageByBranch.get(branchId);
      const detail = projectCanonicalCloudBranchDetail(
        row,
        organizationId,
        tagPermissions,
        usage,
        commits,
        identityByBranch.get(branchId),
        selectedPullRequestDetail,
        resolvedAssociatedPullRequests
      );

      if (usage) {
        attachSessionOwnerNames(usage, detail, nameById);
      }
      if (usage && usage.sessionIds.length > 0) {
        await attachSessionPrimaryModelsFailingOpen(
          db,
          organizationId,
          detail.sessions
        );
        // Without the divisor the detail still answers, with a null share.
        const detailBranchCounts =
          await resolveGlobalSessionBranchCountsBestEffort({
            db,
            organizationId,
            sessionIds: usage.sessionIds,
            globalQuery: branchListQuerySchema.parse({}),
            memo: globalDivisorMemo,
            enrichment: createBranchListEnrichmentDomain(),
          });
        attachCanonicalCloudDetailCost(detail, usage, detailBranchCounts);
        const phaseCoverageReasons =
          await attachBranchActivitySegmentsBestEffort(
            db,
            organizationId,
            detail.sessions
          );
        const phaseAttribution = buildBranchPhaseAttribution({
          sessions: detail.sessions,
          lifecycleEventsBySession: usage.lifecycleEventsBySession ?? new Map(),
          associatedPullRequests: detail.associatedPullRequests,
          coverageReasons: phaseCoverageReasons,
        });
        detail.phaseAttribution = phaseAttribution;
        attachCanonicalDetailMetrics(
          detail,
          phaseAttribution,
          selectedPullRequestLoc(selected?.source),
          selectedCyclePushAt(detail, usage, row.branch.firstPushedAt),
          cloudPublicationLocEvidence(
            withBranchPushLocEvidence([row], pushLocEvidence),
            orgMergedPullRequestAdmissionByBranchId
          ),
          usage.sessionIds.length,
          await withBranchFailedAcquisitionDay(
            await options.penseroPoints,
            organizationId,
            detail.leadTime
          )
        );
        const lifecyclePhaseStacks =
          lifecycleStacksFromPhaseAttribution(phaseAttribution);
        if (lifecyclePhaseStacks.length > 0) {
          detail.lifecyclePhaseStacks = lifecyclePhaseStacks;
        }
      }
      finalizeCanonicalCloudBranchDetail(detail);
      synchronizeCanonicalCloudDetailCost(detail);

      flagPullRequestRefresh(detail, row, selected?.source, options);
      return compactBranchDetailPayload(detail);
    });
  },

  refreshBranchDetailPullRequest,

  getBranchTrace(
    organizationId: string,
    branchId: string,
    query: BranchTraceQuery,
    signal?: AbortSignal
  ): Promise<BranchTraceResponse | null> {
    return readCloudBranchTrace(organizationId, branchId, query, signal);
  },

  getBranchUsage(
    organizationId: string,
    query: BranchListQuery
  ): Promise<BranchUsageSummary> {
    return withBranchProductReadSnapshot(
      organizationId,
      async (db) => {
        const branchIds = await getBranchCandidateIds(
          db,
          organizationId,
          query
        );
        const { usageByBranch, costCompleteness } =
          await getSessionUsageWithCostCompleteness(
            db,
            organizationId,
            branchIds,
            sessionUsageDateWindow(query)
          );
        const totals = sumDistinctSessionUsage(usageByBranch);
        const byActor = await buildBranchByActor(
          db,
          organizationId,
          usageByBranch
        );
        return {
          viewerScope: BranchViewerScope.Organization,
          totalBranches: branchIds.length,
          totalInputTokens: totals.inputTokens,
          totalOutputTokens: totals.outputTokens,
          totalCacheReadTokens: totals.cacheReadTokens,
          totalCacheWriteTokens: totals.cacheWriteTokens,
          totalEstimatedCost: totals.estimatedCostUsd,
          subscriptionEstimatedCost: totals.subscriptionEstimatedCostUsd,
          apiEstimatedCost: totals.apiEstimatedCostUsd,
          costCompleteness,
          hourBuckets: [],
          phaseStacks: [],
          byActor,
        };
      },
      BranchProductReadWorkload.FullCorpus
    );
  },

  getBranchAnalytics(
    organizationId: string,
    query: BranchListQuery,

    readCohortPenseroPoints?: CohortPenseroPointsReader
  ): Promise<BranchAnalytics> {
    return readBranchAnalytics(organizationId, query, readCohortPenseroPoints);
  },

  async refreshBranch(
    organizationId: string,
    branchId: string,
    actor: RefreshActor,
    recordBudgetConsumed?: RecordRefreshBudgetConsumed
  ): Promise<BranchRefreshResponse> {
    const finalize = (response: BranchRefreshResponse) =>
      finalizeBranchRefreshResponse(organizationId, branchId, response);
    if (!isValidCloudBranchId(branchId)) {
      return finalize({
        branch: null,
        status: BranchRefreshStatus.Failed,
        reason: BranchRefreshReason.InvalidBranchId,
      });
    }
    const now = new Date();
    const target = await withDb((db) =>
      findBranchArtifact(db, organizationId, branchId)
    );
    if (!target) {
      return finalize({
        branch: null,
        status: BranchRefreshStatus.Failed,
        reason: BranchRefreshReason.NotFound,
      });
    }
    const currentPr = getOwnedCurrentPullRequestDetail(target);
    if (!currentPr?.number) {
      return finalize({
        branch: projectCloudBranchRefreshDetail(
          target,
          organizationId,
          actor.tagPermissions
        ),
        status: BranchRefreshStatus.NotApplicable,
        reason: BranchRefreshReason.NoCurrentPullRequest,
      });
    }

    const budget = await consumeRefreshBudget(
      organizationId,
      actor,
      now,
      recordBudgetConsumed
    );
    if (!budget.ok) {
      return finalize({
        branch: projectCloudBranchRefreshDetail(
          target,
          organizationId,
          actor.tagPermissions
        ),
        status: BranchRefreshStatus.Retryable,
        reason: BranchRefreshReason.BudgetExhausted,
        retryAfterSeconds: budget.retryAfterSeconds,
      });
    }

    if (!hasActiveRepository(target)) {
      if (target.branch.repositoryId === null) {
        const tier2Refresh = await refreshTier2TargetedBranchPullRequest({
          organizationId,
          target,
          pullRequestDetailId: currentPr.id,
          pullRequestNumber: currentPr.number,
          now,
          trigger: GitHubFetchTrigger.UserAction,
        });
        const branch = tier2Refresh.shouldReloadBranch
          ? await branchReadService.getBranchDetail(
              organizationId,
              branchId,
              actor.tagPermissions
            )
          : projectCloudBranchRefreshDetail(
              target,
              organizationId,
              actor.tagPermissions
            );
        return finalize(refreshResponseFromTier2Outcome(tier2Refresh, branch));
      }
      const tombstonedRefresh = await refreshTombstonedBranchPullRequest(
        organizationId,
        branchId,
        actor,
        target,
        branchReadService.getBranchDetail
      );
      return finalize(tombstonedRefresh);
    }

    const claimed = await claimPullRequestRefresh(
      organizationId,
      target,
      currentPr.id,
      now
    );
    if (!claimed) {
      return finalize({
        branch: projectCloudBranchRefreshDetail(
          target,
          organizationId,
          actor.tagPermissions
        ),
        status: BranchRefreshStatus.Retryable,
        reason: BranchRefreshReason.AlreadyRefreshing,
        retryAfterSeconds: BRANCH_REFRESH_RETRY_AFTER_SECONDS,
      });
    }

    const authorityProvenance = createPullRequestRestAuthorityProvenance({
      trigger: GitHubFetchTrigger.UserAction,
      credentialType: GitHubFetchCredentialType.GitHubApp,
      observedAt: now,
    });
    const providerResult = await readWithInstallationClient(
      target.branch.repository.installation.installationId,
      (octokit) =>
        getSinglePullRequestWithProviderResult(
          octokit,
          target.branch.repository.owner,
          target.branch.repository.name,
          currentPr.number,
          toPullRequestRestAuthorityObservation(authorityProvenance)
        )
    );
    if (
      providerResult.status === GitHubProviderResultStatus.ProviderRateLimit
    ) {
      await withDb((db) =>
        persistPullRequestProviderFailure(
          db,
          { organizationId, pullRequestDetailId: currentPr.id },
          providerResult,
          authorityProvenance
        )
      );
      const branch = await branchReadService.getBranchDetail(
        organizationId,
        branchId,
        actor.tagPermissions
      );
      return finalize({
        branch,
        status: BranchRefreshStatus.Retryable,
        reason: BranchRefreshReason.ProviderRateLimited,
        retryAfterSeconds: providerResult.retryAfterSeconds ?? undefined,
      });
    }
    if (providerResult.status !== GitHubProviderResultStatus.Success) {
      await withDb((db) =>
        persistPullRequestProviderFailure(
          db,
          { organizationId, pullRequestDetailId: currentPr.id },
          providerResult,
          authorityProvenance
        )
      );
      const branch = await branchReadService.getBranchDetail(
        organizationId,
        branchId,
        actor.tagPermissions
      );
      return finalize({
        branch,
        status: BranchRefreshStatus.Retryable,
        reason: BranchRefreshReason.ProviderUnavailable,
      });
    }

    const repositoryId = target.branch.repositoryId;
    const settled = repositoryId
      ? await settleActiveBranchPullRequestRefresh({
          organizationId,
          branchArtifactId: target.id,
          repositoryId,
          pullRequestDetailId: currentPr.id,
          freshPr: providerResult.value,
          now,
        })
      : false;
    if (!settled) {
      return finalize({
        branch: projectCloudBranchRefreshDetail(
          target,
          organizationId,
          actor.tagPermissions
        ),
        status: BranchRefreshStatus.Failed,
        reason: BranchRefreshReason.GuardedWriteFailed,
      });
    }
    const branch = await branchReadService.getBranchDetail(
      organizationId,
      branchId,
      actor.tagPermissions
    );
    return finalize({
      branch,
      status: BranchRefreshStatus.Refreshed,
    });
  },
};

function flagPullRequestRefresh(
  detail: BranchPageDetail,
  row: Parameters<typeof shouldRefreshTier2BranchPullRequestOnRead>[0],
  pullRequestDetail: Parameters<
    typeof shouldRefreshTier2BranchPullRequestOnRead
  >[2],
  options: BranchDetailReadOptions
): void {
  const now = new Date();
  const refreshDue = shouldRefreshTier2BranchPullRequestOnRead(
    row,
    now,
    pullRequestDetail
  );
  if (refreshDue) {
    options.onPullRequestRefreshDue?.();
  }
  if (
    refreshDue ||
    isTier2BranchPullRequestRefreshInFlight(row, now, pullRequestDetail)
  ) {
    detail.pullRequestRefreshPending = true;
  }
}
