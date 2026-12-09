import { z } from "zod";
import {
  type AnalysisEtaWireShape,
  ONBOARDING_INVENTORY_NO_REVISION,
  OnboardingHarness,
  OnboardingHarnessOutcome,
  OnboardingInventoryCompleteness,
  OnboardingInventoryStatus,
  type OnboardingInventoryWire,
  type OnboardingLocalStateWire,
} from "./onboarding-local-state-contract.js";
import {
  AnalysisEtaConfidence,
  AnalysisEtaKind,
  AnalysisEtaUnavailableReason,
} from "./transcript-analysis-eta-contract.js";

const wireByteCount = z.number().refine(Number.isSafeInteger).nonnegative();

const wireFiniteAmount = z.number().refine(Number.isFinite).nonnegative();

const ANALYSIS_ETA_FALLBACK_VERSION = 1;

const harnessSchema = z.enum([
  OnboardingHarness.Claude,
  OnboardingHarness.Codex,
  OnboardingHarness.OpenCode,
]);

const completenessSchema = z.enum([
  OnboardingInventoryCompleteness.Complete,
  OnboardingInventoryCompleteness.Partial,
  OnboardingInventoryCompleteness.Unavailable,
]);

const outcomeSchema = z.enum([
  OnboardingHarnessOutcome.Measured,
  OnboardingHarnessOutcome.Absent,
  OnboardingHarnessOutcome.Disabled,
  OnboardingHarnessOutcome.Impaired,
]);

const measuredInventorySchema = z.object({
  status: z.literal(OnboardingInventoryStatus.Measured),
  inventoryRevision: wireByteCount,
  parseCompleteness: completenessSchema,
  uploadCompleteness: completenessSchema,
  discoveredBytes: wireByteCount,
  eligibleParseBytes: wireByteCount,
  excludedBytes: wireByteCount,
  physicalBytes: wireByteCount,
  attributableRawBytes: wireByteCount,
  enumeratedHarnesses: z.array(harnessSchema),
  evidence: z.array(
    z.object({ harness: harnessSchema, outcome: outcomeSchema })
  ),
  sessionsByHarness: z
    .array(
      z.object({
        harness: harnessSchema,
        sessionCount: wireByteCount.refine((count) => count > 0),
      })
    )
    .refine(
      (rows) => new Set(rows.map((row) => row.harness)).size === rows.length
    )
    .optional()
    .catch(undefined),
  parsedBytes: wireByteCount.optional().catch(undefined),
});

const unavailableInventorySchema = z.object({
  status: z.literal(OnboardingInventoryStatus.Unavailable),
});

const analysisEtaSchema = z.looseObject({
  contractVersion: wireByteCount,
  inventoryRevision: wireByteCount,
  kind: z.string(),
});

const CREDIBLE_ETA_BY_KIND: Record<AnalysisEtaKind, z.ZodTypeAny> = {
  [AnalysisEtaKind.Measured]: z.looseObject({
    remainingMs: wireFiniteAmount,
    rawRemainingMs: wireFiniteAmount,
    remainingBytes: wireByteCount,
    throughputBytesPerMs: z.number().refine(Number.isFinite).positive(),
    confidence: z.enum([
      AnalysisEtaConfidence.Provisional,
      AnalysisEtaConfidence.Established,
    ]),
    retainedSampleCount: wireByteCount,
    activeElapsedMs: wireFiniteAmount,
  }),
  [AnalysisEtaKind.Calculating]: z.looseObject({
    retainedSampleCount: wireByteCount,
    activeElapsedMs: wireFiniteAmount,
  }),
  [AnalysisEtaKind.Unavailable]: z.looseObject({ reason: z.string().min(1) }),
  [AnalysisEtaKind.Complete]: z.looseObject({}),
};

const CREDIBLE_ETA_LOOKUP = new Map<string, z.ZodTypeAny>(
  Object.entries(CREDIBLE_ETA_BY_KIND)
);

const WITHDRAWN_ETA = {
  contractVersion: ANALYSIS_ETA_FALLBACK_VERSION,
  inventoryRevision: ONBOARDING_INVENTORY_NO_REVISION,
  kind: AnalysisEtaKind.Unavailable,
  reason: AnalysisEtaUnavailableReason.ProgressIndeterminate,
} as const;

const onboardingLocalStateSchema = z.object({
  contractVersion: z.number(),
  computeTargetId: z.string().min(1).nullish(),
  attemptId: z.string().min(1).nullish(),
  inventory: z.union([measuredInventorySchema, unavailableInventorySchema]),
  analysisEta: analysisEtaSchema,
});

export function parseOnboardingLocalState(
  value: unknown
): OnboardingLocalStateWire | null {
  const parsed = onboardingLocalStateSchema.safeParse(value);
  if (parsed.success) {
    return toWire(withCredibleEta(withAgreedRevision(parsed.data)));
  }
  return degradeInventory(value);
}

function withAgreedRevision(data: ParsedEnvelope): ParsedEnvelope {
  if (data.inventory.status !== OnboardingInventoryStatus.Measured) {
    return data;
  }
  if (data.inventory.inventoryRevision === data.analysisEta.inventoryRevision) {
    return data;
  }
  return {
    ...data,
    inventory: { status: OnboardingInventoryStatus.Unavailable },
    analysisEta: { ...WITHDRAWN_ETA },
  };
}

function withCredibleEta(data: ParsedEnvelope): ParsedEnvelope {
  const credible = CREDIBLE_ETA_LOOKUP.get(data.analysisEta.kind);
  if (credible?.safeParse(data.analysisEta).success) {
    return data;
  }
  return {
    ...data,
    analysisEta: {
      ...WITHDRAWN_ETA,
      inventoryRevision: data.analysisEta.inventoryRevision,
    },
  };
}

type ParsedEnvelope = z.infer<typeof onboardingLocalStateSchema>;

function toWire(data: ParsedEnvelope): OnboardingLocalStateWire {
  const { computeTargetId, attemptId, ...rest } = data;
  return {
    contractVersion: rest.contractVersion,
    inventory: rest.inventory as OnboardingInventoryWire,
    analysisEta: rest.analysisEta as AnalysisEtaWireShape,
    ...(computeTargetId ? { computeTargetId } : {}),
    ...(attemptId ? { attemptId } : {}),
  };
}

function degradeInventory(value: unknown): OnboardingLocalStateWire | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const source = value as Record<string, unknown>;
  const eta = source.analysisEta;
  if (!eta || typeof eta !== "object") {
    return null;
  }
  const degraded = {
    ...source,
    inventory: { status: OnboardingInventoryStatus.Unavailable },
    analysisEta: {
      contractVersion:
        (eta as AnalysisEtaWireShape).contractVersion ??
        ANALYSIS_ETA_FALLBACK_VERSION,
      inventoryRevision: 0,
      kind: "unavailable",
      reason: "progress-indeterminate",
    },
  };
  const parsed = onboardingLocalStateSchema.safeParse(degraded);
  if (!parsed.success) {
    return null;
  }
  return toWire(parsed.data);
}
