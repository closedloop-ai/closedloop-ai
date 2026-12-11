import { z } from "zod";
import {
  AttributionTier,
  Collection,
  Completeness,
  REQUIRED_COLLECTIONS,
  UsageKind,
} from "./constants.ts";
import {
  attributionCount,
  attributionId,
  dateBucket,
  priceKey,
  recipient,
  requestTime,
  stamp,
} from "./primitives.ts";

export const capabilityProfile = z.strictObject({
  threadId: attributionId,
  capabilities: z.array(
    z.enum({
      RequestLog: "has_request_log",
      CacheLifetime: "has_cache_lifetime_split",
      ResponseUsage: "has_per_response_usage",
      NestedExecutions: "has_nested_executions",
    })
  ),
});

export const DiagnosticReason = {
  IncompleteInput: "incomplete_input",
  AmbiguousLaunch: "ambiguous_launch",
  UncommittedWork: "uncommitted_work",
  UnresolvedBranch: "unresolved_branch_identity",
} as const;

export const diagnosticReason = z.enum(DiagnosticReason);
export const diagnostic = z.strictObject({
  reason: diagnosticReason,
  count: attributionCount,
  signature: z.array(
    z.enum({ Assistant: "assistant", Usage: "usage", Launch: "launch" })
  ),
});

export const resultIdentity = {
  sessionId: attributionId,
  extentBytes: attributionCount,
  inputRevision: attributionCount,
  stamp,
};
export const resultManifest = z
  .strictObject({
    ...resultIdentity,
    capabilityProfile: z.array(capabilityProfile),
    completeness: z.enum(Completeness),
    reasonCounts: z.array(
      z.strictObject({ reason: diagnosticReason, count: attributionCount })
    ),
    collections: z.array(z.enum(Collection)),
    recordedFolder: z
      .strictObject({ repo: attributionId, path: attributionId })
      .optional(),
  })
  .check((ctx) => {
    const collections = new Set(ctx.value.collections);
    if (
      collections.size !== ctx.value.collections.length ||
      REQUIRED_COLLECTIONS.some((name) => !collections.has(name))
    ) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        message: "Invalid collection inventory",
      });
    }
  });
export type AttributionManifestV1 = z.infer<typeof resultManifest>;

export const usageCell = z.strictObject({
  usageKind: z.enum(UsageKind),
  units: attributionCount,
  measuredSummary: attributionCount.optional(),
  measuredInjected: attributionCount.optional(),
  measuredRebuilds: attributionCount.optional(),
});

export const measured = { date: dateBucket, priceKey, units: attributionCount };
export const allocation = z.strictObject({
  ...measured,
  recipient,
  tier: z.enum(AttributionTier),
  reason: z.string(),
  firstAppearanceOrdinal: attributionCount,
  usageBreakdown: z.array(usageCell).optional(),
});

export const RequestRowKind = {
  Request: "request",
  Class: "class",
  Allocation: "allocation",
} as const;
const requestRowIdentity = { requestRef: attributionId };
export const requestPricing = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal(RequestRowKind.Request),
    ...requestRowIdentity,
    time: requestTime,
    priceKey: priceKey.omit({ unitKind: true }),
    fullPromptTokens: attributionCount,
  }),
  z.strictObject({
    kind: z.literal(RequestRowKind.Class),
    ...requestRowIdentity,
    priceKey,
    units: attributionCount,
  }),
  z.strictObject({
    kind: z.literal(RequestRowKind.Allocation),
    ...requestRowIdentity,
    allocation,
  }),
]);

export const ReconciliationCause = {
  Advisor: "advisor",
  Compaction: "compaction",
  Inherited: "inherited",
  Repeated: "repeated",
  CounterCorrection: "counterCorrection",
} as const;
export const reconciliation = z.strictObject({
  requestRef: attributionId,
  priceKey,
  legacyTotal: attributionCount,
  engineTotal: attributionCount,
  engineOnly: z.array(
    z.strictObject({
      cause: z.enum(ReconciliationCause),
      units: attributionCount,
    })
  ),
  legacyOnly: z.array(
    z.strictObject({
      cause: z.enum(ReconciliationCause),
      units: attributionCount,
    })
  ),
  matchedChanges: z.array(
    z.strictObject({
      legacyUnits: attributionCount,
      engineUnits: attributionCount,
    })
  ),
});

export const claim = z.strictObject({
  claimId: attributionId,
  parentSessionId: attributionId,
  childSessionId: attributionId,
});
export const Basis = {
  Effect: "effect",
  Use: "use",
  Trace: "trace",
  Scope: "scope",
  Request: "request",
  Segment: "segment",
  Launch: "launch",
  Remainder: "remainder",
  Unknown: "unknown",
} as const;

export const KnownAllocationReason = {
  ConfirmedEffect: "confirmed_effect",
  TracedUse: "traced_use",
  TaskPreparation: "task_preparation",
  TaskFollowup: "task_followup",
  ClosedBeforeCommit: "closed_before_commit",
  ExactObject: "exact_object",
  ExplicitTask: "explicit_task",
  Worktree: "worktree",
  WorkingArtifact: "working_artifact",
  CompleteWitness: "complete_output_witness",
  PaidAction: "paid_action",
  ChildDeliverable: "child_deliverable",
  PeerWork: "peer_work",
  NoArtifact: "established_local_work",
  Orchestration: "orchestration",
  MissingEvidence: "missing_recipient_evidence",
  Conflict: "conflicting_recipient_evidence",
  UnverifiedEffect: "unverified_effect",
  MissingLaunch: "missing_launch_evidence",
  UnmeasuredWeights: "unmeasured_multiple_consumers",
} as const;

export const resultRow = z.discriminatedUnion("collection", [
  z.strictObject({
    collection: z.literal(Collection.DailyTotals),
    ordinal: attributionCount,
    payload: z.strictObject(measured),
  }),
  z.strictObject({
    collection: z.literal(Collection.Allocations),
    ordinal: attributionCount,
    payload: allocation,
  }),
  z.strictObject({
    collection: z.literal(Collection.Reasons),
    ordinal: attributionCount,
    payload: z.strictObject({ reason: z.string(), count: attributionCount }),
  }),
  z.strictObject({
    collection: z.literal(Collection.Evidence),
    ordinal: attributionCount,
    payload: z.strictObject({
      ordinal: attributionCount,
      basis: z.enum(Basis),
      recipient,
    }),
  }),
  z.strictObject({
    collection: z.literal(Collection.Overhead),
    ordinal: attributionCount,
    payload: z.strictObject(measured),
  }),
  z.strictObject({
    collection: z.literal(Collection.Reconciliation),
    ordinal: attributionCount,
    payload: reconciliation,
  }),
  z.strictObject({
    collection: z.literal(Collection.LaunchClaims),
    ordinal: attributionCount,
    payload: claim,
  }),
  z.strictObject({
    collection: z.literal(Collection.RequestPricing),
    ordinal: attributionCount,
    payload: requestPricing,
  }),
  z.strictObject({
    collection: z.literal(Collection.Diagnostics),
    ordinal: attributionCount,
    payload: diagnostic,
  }),
]);
export type AttributionRowV1 = z.infer<typeof resultRow>;

export const attributionResultV1 = z.strictObject({
  manifest: resultManifest,
  rows: z.array(resultRow),
});
export type AttributionResultV1 = z.infer<typeof attributionResultV1>;
