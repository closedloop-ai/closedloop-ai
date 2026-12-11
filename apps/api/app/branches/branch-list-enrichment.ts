import "server-only";

import { log } from "@repo/observability/log";
import { setAppSpanAttributes } from "@repo/observability/tracing/spans";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";
import {
  type BranchProductReadWorkload,
  withBranchProductReadSnapshot,
} from "./branch-product-read-snapshot";

export const BranchListEnrichmentRead = {
  Identity: "identity",
  SessionBranchDivisor: "session_branch_divisor",
  GlobalDivisorCandidates: "global_divisor_candidates",
  PushLoc: "push_loc",
  MetricFacts: "metric_facts",
  CustomFieldValues: "custom_field_values",
  SessionModel: "session_model",
} as const;
export type BranchListEnrichmentRead =
  (typeof BranchListEnrichmentRead)[keyof typeof BranchListEnrichmentRead];

export const BranchListEnrichmentFailureKind = {
  ProgrammingError: "programming_error",
  ReadError: "read_error",
} as const;
export type BranchListEnrichmentFailureKind =
  (typeof BranchListEnrichmentFailureKind)[keyof typeof BranchListEnrichmentFailureKind];

export type BranchListEnrichmentDomain = {
  readonly skip: ReadonlySet<BranchListEnrichmentRead>;
  failed: boolean;
  readonly unavailable: Set<BranchListEnrichmentRead>;
};

export function createBranchListEnrichmentDomain(
  skip: Iterable<BranchListEnrichmentRead> = []
): BranchListEnrichmentDomain {
  const skipSet = new Set(skip);
  return { skip: skipSet, failed: false, unavailable: new Set(skipSet) };
}

type BranchProductReadSnapshotClient = Parameters<
  Parameters<typeof withBranchProductReadSnapshot>[1]
>[0];

export async function readBranchListFailingOpen<Result>(
  organizationId: string,
  read: (
    db: BranchProductReadSnapshotClient,
    domain: BranchListEnrichmentDomain
  ) => Promise<Result>,
  workload: BranchProductReadWorkload
): Promise<Result> {
  return await retryWithoutFailedBranchListEnrichment(
    organizationId,
    (domain) =>
      withBranchProductReadSnapshot(
        organizationId,
        (db) => read(db, domain),
        workload
      )
  );
}

export async function runBranchListEnrichmentRead<Value>(params: {
  read: BranchListEnrichmentRead;
  domain: BranchListEnrichmentDomain;
  context: BranchListEnrichmentContext;
  load: () => Promise<Value>;
  unavailable: () => Value;
}): Promise<Value> {
  if (params.domain.skip.has(params.read)) {
    return params.unavailable();
  }
  try {
    return await params.load();
  } catch (error) {
    markBranchListEnrichmentUnavailable({
      read: params.read,
      domain: params.domain,
      context: params.context,
      error,
    });
    return params.unavailable();
  }
}

export function markBranchListEnrichmentUnavailable(params: {
  read: BranchListEnrichmentRead;
  domain: BranchListEnrichmentDomain;
  context: BranchListEnrichmentContext;
  error: unknown;
}): void {
  params.domain.failed = true;
  params.domain.unavailable.add(params.read);
  reportBranchListEnrichmentFailedOpen(
    params.read,
    params.error,
    params.context
  );
}

export type BranchListEnrichmentContext = {
  organizationId: string;
  rowCount?: number;
  sessionCount?: number;
};

const BRANCH_LIST_ENRICHMENT_FAILED_OPEN_EVENT =
  "[branches-list] enrichment read failed open";
const BRANCH_LIST_ENRICHMENT_SUPPRESSED_EVENT =
  "[branches-list] enrichment read failed open (suppressed)";
const BRANCH_LIST_ENRICHMENT_RECOVERED_EVENT =
  "[branches-list] enrichment failure aborted the snapshot; retried without it";

type BranchListEnrichmentThrottleScope = {
  organizationId: string;
  read: BranchListEnrichmentRead;
  failureKind: BranchListEnrichmentFailureKind;
};

export const branchListEnrichmentFailureThrottle =
  new FixedWindowEmissionThrottle<BranchListEnrichmentThrottleScope>({
    onFlush: (scope, suppressedCount, cause) =>
      logBranchListEnrichmentSuppressed(scope, suppressedCount, cause),
  });

export function reportBranchListEnrichmentFailedOpen(
  read: BranchListEnrichmentRead,
  error: unknown,
  context: BranchListEnrichmentContext
): void {
  const failureKind = branchListEnrichmentFailureKind(error);
  const now = Date.now();
  branchListEnrichmentFailureThrottle.drainExpired(now);
  const scope = { organizationId: context.organizationId, read, failureKind };
  const decision = branchListEnrichmentFailureThrottle.record(
    `${context.organizationId}\u0000${read}\u0000${failureKind}`,
    scope,
    now
  );
  if (decision.flushedSuppressedCount > 0) {
    logBranchListEnrichmentSuppressed(
      scope,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  setAppSpanAttributes({
    "branches.list.enrichment.failed_open": true,
    "branches.list.enrichment.failed_open.read": read,
    "branches.list.enrichment.failed_open.failure_kind": failureKind,
  });
  if (!decision.emit) {
    return;
  }
  log.error(BRANCH_LIST_ENRICHMENT_FAILED_OPEN_EVENT, {
    ...context,
    read,
    failureKind,
    errorName: error instanceof Error ? error.name : typeof error,
    error,
  });
}

function logBranchListEnrichmentSuppressed(
  scope: BranchListEnrichmentThrottleScope,
  suppressedCount: number,
  cause: EmissionRollupCause
): void {
  log.error(BRANCH_LIST_ENRICHMENT_SUPPRESSED_EVENT, {
    ...scope,
    suppressedCount,
    cause,
  });
}

const branchListEnrichmentRecoveryEvent = createThrottledMonitoredEvent();
export const branchListEnrichmentRecoveryThrottle =
  branchListEnrichmentRecoveryEvent.throttle;

function reportBranchListEnrichmentRecovery(
  organizationId: string,
  domain: BranchListEnrichmentDomain,
  error: unknown
): void {
  const unavailableReads = [...domain.unavailable].sort();
  branchListEnrichmentRecoveryEvent.drainExpired(Date.now());
  branchListEnrichmentRecoveryEvent.report(
    `${organizationId}\u0000${unavailableReads.join(",")}`,
    {
      event: BRANCH_LIST_ENRICHMENT_RECOVERED_EVENT,
      payload: { organizationId, unavailableReads },
    },
    { errorName: error instanceof Error ? error.name : typeof error, error }
  );
  setAppSpanAttributes({
    "branches.list.enrichment.snapshot_retried": true,
  });
}

function branchListEnrichmentFailureKind(
  error: unknown
): BranchListEnrichmentFailureKind {
  const isProgrammingDefect =
    error instanceof TypeError ||
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError;
  if (isProgrammingDefect) {
    return BranchListEnrichmentFailureKind.ProgrammingError;
  }
  return BranchListEnrichmentFailureKind.ReadError;
}

export async function retryWithoutFailedBranchListEnrichment<Result>(
  organizationId: string,
  attempt: (domain: BranchListEnrichmentDomain) => Promise<Result>
): Promise<Result> {
  const firstPass = createBranchListEnrichmentDomain();
  try {
    return await attempt(firstPass);
  } catch (error) {
    if (!firstPass.failed) {
      throw error;
    }
    reportBranchListEnrichmentRecovery(organizationId, firstPass, error);
    return await attempt(
      createBranchListEnrichmentDomain(firstPass.unavailable)
    );
  }
}
