import { computeDeliveryKpiResult } from "@repo/api/src/insights/delivery-kpis/compute";
import {
  type DeliveryWindow,
  type NormalizedPr,
  NormalizedPrState,
  type NormalizedSession,
} from "@repo/api/src/insights/delivery-kpis/normalized-rows";
import { prPopulations } from "@repo/api/src/insights/delivery-kpis/populations";
import { DeliveryKpiKey } from "@repo/api/src/insights/delivery-kpis/registry";
import type { Prisma } from "@repo/database";
import type { LimitFunction } from "p-limit";
import {
  findMergedPrsLinkedToSessions,
  hasMatchingSessionPrLinks,
  type LinkedBranchArtifact,
  type MergedPrBranchAdmissionKind,
  mergedPrIdentity,
  mergedPrLinkedBranches,
  type SessionPrBranchAdmission,
} from "./session-pr-links";
import type { SessionPopulation } from "./session-pr-links-sql";

export type MergedPrBranchRef = {
  branchArtifactId: string;
  mergedAtMs: number;
  admissionKind: MergedPrBranchAdmissionKind;
  prIdentity: string | null;
};

export type MergedPrScope = {
  prs: NormalizedPr[];
  mergedBranches: MergedPrBranchRef[];
};

export type AgentSessionDeliveryMetrics = {
  mergedPrCount: number | null;
  medianPrSize: number | null;
  mergedLocPerDollar: number | null;
};

const EMPTY_METRICS: AgentSessionDeliveryMetrics = {
  mergedPrCount: null,
  medianPrSize: null,
  mergedLocPerDollar: null,
};

const mergedPrSelect = {
  number: true,
  prState: true,
  mergedAt: true,
  additions: true,
  deletions: true,
  lastVerifiedAt: true,
  repositoryId: true,
  repositoryFullName: true,
  repository: { select: { fullName: true } },
} satisfies Prisma.PullRequestDetailSelect;

type MergedPrRecord = Prisma.PullRequestDetailGetPayload<{
  select: typeof mergedPrSelect;
}> &
  LinkedBranchArtifact;

export async function collectMergedPrsForScope<Continued = undefined>(
  organizationId: string,
  population: SessionPopulation,
  mergedWithin: DeliveryWindow | null = null,
  limiter?: LimitFunction,
  continueOnSnapshot?: (
    mergedBranches: readonly MergedPrBranchRef[],
    oneAtATime: LimitFunction
  ) => Promise<Continued>
): Promise<MergedPrScope & { continued?: Continued }> {
  if (!(await hasMatchingSessionPrLinks(organizationId, population))) {
    return { prs: [], mergedBranches: [] };
  }

  const prsByIdentity = new Map<string, NormalizedPr>();
  const mergedBranches: MergedPrBranchRef[] = [];
  const { continued } = await findMergedPrsLinkedToSessions(
    organizationId,
    population,
    mergedPrSelect,
    mergedWithin,
    limiter,
    async ({ admissionByBranchId, details }, oneAtATime) => {
      for (const detail of details) {
        collectMergedPr(
          detail,
          prsByIdentity,
          admissionByBranchId,
          mergedBranches
        );
      }
      return await continueOnSnapshot?.(mergedBranches, oneAtATime);
    }
  );

  return { prs: [...prsByIdentity.values()], mergedBranches, continued };
}

export function computeDeliveryMetricsFromPrs(
  prs: NormalizedPr[],
  costUsd: number | null,
  mergeWindow: DeliveryWindow | null
): AgentSessionDeliveryMetrics {
  if (prs.length === 0) {
    return EMPTY_METRICS;
  }

  const window = resolveDeliveryWindow(mergeWindow);

  const sessions: NormalizedSession[] =
    costUsd === null ? [] : [{ startedAt: window.start, costUsd, tokens: 0 }];

  const rows = { prs, sessions, branches: [], window };
  const { values } = computeDeliveryKpiResult(rows);

  return {
    mergedPrCount: values.get(DeliveryKpiKey.MergedCount) || null,
    medianPrSize: values.get(DeliveryKpiKey.PrSize) ?? null,
    mergedLocPerDollar: resolveDeliveryLocPerDollar(
      values.get(DeliveryKpiKey.MergedLocPerDollar),
      prPopulations.mergedPrs(rows)
    ),
  };
}

function resolveDeliveryLocPerDollar(
  value: number | null | undefined,
  mergedInWindow: readonly NormalizedPr[]
): number | null {
  if (!(typeof value === "number" && Number.isFinite(value) && value >= 0)) {
    return null;
  }
  if (value !== 0) {
    return value;
  }
  const numeratorMeasured =
    mergedInWindow.length > 0 && mergedInWindow.every((pr) => pr.enriched);
  return numeratorMeasured ? 0 : null;
}

function collectMergedPr(
  detail: MergedPrRecord,
  prsByIdentity: Map<string, NormalizedPr>,
  admissionByBranchId: ReadonlyMap<string, SessionPrBranchAdmission>,
  mergedBranches: MergedPrBranchRef[]
): void {
  if (!detail.mergedAt) {
    return;
  }
  const additions = detail.additions ?? null;
  const deletions = detail.deletions ?? null;
  const mergedAtMs = detail.mergedAt.getTime();
  for (const admission of mergedPrLinkedBranches(detail, admissionByBranchId)) {
    const branchArtifactId = admission.branchArtifactId;
    const identity = mergedPrIdentity(detail, branchArtifactId);
    if (prsByIdentity.has(identity)) {
      continue;
    }
    mergedBranches.push({
      branchArtifactId,
      mergedAtMs,
      admissionKind: admission.admissionKind,
      prIdentity: admission.prIdentity,
    });
    prsByIdentity.set(identity, {
      state: NormalizedPrState.Merged,
      createdAt: mergedAtMs,
      mergedAt: mergedAtMs,
      closedAt: null,
      additions,
      deletions,
      enriched: additions !== null && deletions !== null,
      observedAt: mergedAtMs,
    });
  }
}

function resolveDeliveryWindow(
  mergeWindow: DeliveryWindow | null
): DeliveryWindow {
  if (mergeWindow === null) {
    return { start: 0, end: Number.MAX_SAFE_INTEGER };
  }
  return mergeWindow;
}

export function resolveDeliveryMergeWindow(
  startDate: string | undefined,
  endDate: string | undefined
): DeliveryWindow | null {
  const start = parseWindowBound(startDate);
  const end = parseWindowBound(endDate);
  if (start === null && end === null) {
    return null;
  }
  return {
    start: start ?? 0,
    end: end ?? Number.MAX_SAFE_INTEGER,
  };
}

function parseWindowBound(value: string | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
