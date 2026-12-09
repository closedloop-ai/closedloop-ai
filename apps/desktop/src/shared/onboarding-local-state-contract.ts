export const ONBOARDING_LOCAL_STATE_CHANNEL =
  "desktop:get-onboarding-local-state";

export const ONBOARDING_LOCAL_STATE_CONTRACT_VERSION = 2;

export const OnboardingInventoryStatus = {
  Measured: "measured",
  Unavailable: "unavailable",
} as const;
export type OnboardingInventoryStatus =
  (typeof OnboardingInventoryStatus)[keyof typeof OnboardingInventoryStatus];

export const OnboardingHarness = {
  Claude: "claude",
  Codex: "codex",
  OpenCode: "opencode",
} as const;
export type OnboardingHarness =
  (typeof OnboardingHarness)[keyof typeof OnboardingHarness];

export const OnboardingHarnessOutcome = {
  Measured: "measured",
  Absent: "absent",
  Disabled: "disabled",
  Impaired: "impaired",
} as const;
export type OnboardingHarnessOutcome =
  (typeof OnboardingHarnessOutcome)[keyof typeof OnboardingHarnessOutcome];

export const OnboardingInventoryCompleteness = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
} as const;
export type OnboardingInventoryCompleteness =
  (typeof OnboardingInventoryCompleteness)[keyof typeof OnboardingInventoryCompleteness];

export const ONBOARDING_INVENTORY_NO_REVISION = 0;

export type OnboardingHarnessEvidenceWire = {
  harness: OnboardingHarness;
  outcome: OnboardingHarnessOutcome;
};

export type OnboardingHarnessSessionCountWire = {
  harness: OnboardingHarness;
  sessionCount: number;
};

export type OnboardingInventoryWire =
  | {
      status: typeof OnboardingInventoryStatus.Measured;
      inventoryRevision: number;
      parseCompleteness: OnboardingInventoryCompleteness;
      uploadCompleteness: OnboardingInventoryCompleteness;
      discoveredBytes: number;
      eligibleParseBytes: number;
      excludedBytes: number;
      physicalBytes: number;
      attributableRawBytes: number;
      enumeratedHarnesses: readonly OnboardingHarness[];
      evidence: readonly OnboardingHarnessEvidenceWire[];
      sessionsByHarness?: readonly OnboardingHarnessSessionCountWire[];
      parsedBytes?: number;
    }
  | { status: typeof OnboardingInventoryStatus.Unavailable };

export type OnboardingLocalStateWire = {
  contractVersion: number;
  computeTargetId?: string;
  attemptId?: string;
  inventory: OnboardingInventoryWire;
  analysisEta: AnalysisEtaWireShape;
};

export type AnalysisEtaWireShape = {
  contractVersion: number;
  inventoryRevision: number;
  kind: string;
  reason?: string;
  remainingMs?: number;
  rawRemainingMs?: number;
  remainingBytes?: number;
  throughputBytesPerMs?: number;
  confidence?: string;
  retainedSampleCount?: number;
  activeElapsedMs?: number;
};
