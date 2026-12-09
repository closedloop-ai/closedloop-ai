import {
  type AnalysisEtaWireShape,
  ONBOARDING_INVENTORY_NO_REVISION,
  ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
  OnboardingHarness,
  OnboardingHarnessOutcome,
  OnboardingInventoryCompleteness,
  OnboardingInventoryStatus,
  type OnboardingInventoryWire,
  type OnboardingLocalStateWire,
} from "../../shared/onboarding-local-state-contract.js";
import {
  ANALYSIS_ETA_CONTRACT_VERSION,
  AnalysisEtaKind,
  AnalysisEtaUnavailableReason,
  toAnalysisEtaWire,
} from "../../shared/transcript-analysis-eta-contract.js";
import {
  type AnalysisEtaDeps,
  type AnalysisEtaFold,
  createAnalysisEta,
} from "../transcript-sync/transcript-analysis-eta.js";
import type {
  TranscriptByteInventory,
  TranscriptHarnessOutcome,
  TranscriptInventoryCompleteness,
} from "../transcript-sync/transcript-byte-inventory-types.js";
import {
  ByteProgressKind,
  createParseProgress,
  type ParseProgressFold,
  type ParseProgressState,
} from "../transcript-sync/transcript-byte-progress.js";
import {
  runTranscriptInventorySweep,
  type TranscriptInventorySweepOptions,
} from "../transcript-sync/transcript-inventory-worker-runner.js";
import type { TranscriptSourceHarness } from "../transcript-sync/transcript-sync-types.js";
import type { OnboardingParseProgressReading } from "./onboarding-parse-progress.js";

const INVENTORY_WIRE_OMITTED = [
  "eligibleFiles",
  "impairments",
  "exclusionsByReason",
  "uploadExclusionsByReason",
] as const;

const HARNESS_TO_WIRE: Record<TranscriptSourceHarness, OnboardingHarness> = {
  claude: OnboardingHarness.Claude,
  codex: OnboardingHarness.Codex,
  opencode: OnboardingHarness.OpenCode,
};

const OUTCOME_TO_WIRE: Record<
  TranscriptHarnessOutcome,
  OnboardingHarnessOutcome
> = {
  measured: OnboardingHarnessOutcome.Measured,
  absent: OnboardingHarnessOutcome.Absent,
  disabled: OnboardingHarnessOutcome.Disabled,
  impaired: OnboardingHarnessOutcome.Impaired,
};

const COMPLETENESS_TO_WIRE: Record<
  TranscriptInventoryCompleteness,
  OnboardingInventoryCompleteness
> = {
  complete: OnboardingInventoryCompleteness.Complete,
  partial: OnboardingInventoryCompleteness.Partial,
  unavailable: OnboardingInventoryCompleteness.Unavailable,
};

export const INVENTORY_PROJECTION_WITNESS: Record<
  Exclude<
    keyof TranscriptByteInventory,
    (typeof INVENTORY_WIRE_OMITTED)[number]
  >,
  true
> = {
  attributableRawBytes: true,
  discoveredBytes: true,
  eligibleParseBytes: true,
  enumeratedHarnesses: true,
  evidence: true,
  excludedBytes: true,
  inventoryRevision: true,
  parseCompleteness: true,
  physicalBytes: true,
  sessionsByHarness: true,
  uploadCompleteness: true,
};

export type OnboardingLocalStateSourceDeps = {
  transcriptStateDir: () => string;
  getComputeTargetId: () => string | null;
  runSweep?: (
    stateDir: string,
    options: TranscriptInventorySweepOptions
  ) => Promise<TranscriptByteInventory | null>;
  onMalformedSweepReply?: () => void;
  readParseProgress?: (
    harnesses: readonly TranscriptSourceHarness[]
  ) => OnboardingParseProgressReading;
  analysisEtaDeps?: AnalysisEtaDeps;
};

export type OnboardingLocalStateSource = {
  read: (attemptId?: string) => OnboardingLocalStateWire;
};

export function createOnboardingLocalStateSource(
  deps: OnboardingLocalStateSourceDeps
): OnboardingLocalStateSource {
  const runSweep = deps.runSweep ?? runTranscriptInventorySweep;
  let sweepStarted = false;
  let inventory: TranscriptByteInventory | null = null;
  let fold: AnalysisEtaFold | null = null;
  let parseProgress: ParseProgressFold | null = null;

  const startSweepOnce = (): void => {
    if (sweepStarted) {
      return;
    }
    sweepStarted = true;
    runSweep(deps.transcriptStateDir(), {
      onMalformedReply: deps.onMalformedSweepReply,
    })
      .then((measured) => {
        if (!measured) {
          return;
        }
        inventory = measured;
        fold = fold
          ? fold.rebase(measured)
          : createAnalysisEta(measured, deps.analysisEtaDeps);
        parseProgress = createParseProgress(measured);
      })
      .catch(() => {});
  };

  const reportParseProgress = (
    measured: TranscriptByteInventory,
    estimate: AnalysisEtaFold,
    parseFold: ParseProgressFold
  ): ParseProgressState | null => {
    const reading = deps.readParseProgress?.(measured.enumeratedHarnesses);
    if (!reading) {
      return null;
    }
    const parse = toParseState(measured, parseFold, reading.remainingBytes);
    estimate.report({
      activity: reading.activity,
      parse,
      revision: measured.inventoryRevision,
    });
    return parse;
  };

  const read = (attemptId?: string): OnboardingLocalStateWire => {
    startSweepOnce();
    const measured = inventory;
    const estimate = fold;
    const parseFold = parseProgress;
    const parse =
      measured && estimate && parseFold
        ? reportParseProgress(measured, estimate, parseFold)
        : null;
    const computeTargetId = deps.getComputeTargetId();
    return {
      contractVersion: ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
      inventory: projectInventory(inventory, parse),
      analysisEta: fold ? toAnalysisEtaWire(fold.current()) : NO_SWEEP_ETA,
      ...(computeTargetId ? { computeTargetId } : {}),
      ...(attemptId ? { attemptId } : {}),
    };
  };

  return { read };
}

const NO_SWEEP_ETA: AnalysisEtaWireShape = {
  contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
  inventoryRevision: ONBOARDING_INVENTORY_NO_REVISION,
  kind: AnalysisEtaKind.Unavailable,
  reason: AnalysisEtaUnavailableReason.ProgressIndeterminate,
};

function projectInventory(
  measured: TranscriptByteInventory | null,
  parse: ParseProgressState | null
): OnboardingInventoryWire {
  if (!measured) {
    return { status: OnboardingInventoryStatus.Unavailable };
  }
  const parsedBytes =
    parse?.kind === ByteProgressKind.Measured
      ? { parsedBytes: parse.processedBytes }
      : {};
  return {
    ...parsedBytes,
    status: OnboardingInventoryStatus.Measured,
    inventoryRevision: measured.inventoryRevision,
    parseCompleteness: COMPLETENESS_TO_WIRE[measured.parseCompleteness],
    uploadCompleteness: COMPLETENESS_TO_WIRE[measured.uploadCompleteness],
    discoveredBytes: measured.discoveredBytes,
    eligibleParseBytes: measured.eligibleParseBytes,
    excludedBytes: measured.excludedBytes,
    physicalBytes: measured.physicalBytes,
    attributableRawBytes: measured.attributableRawBytes,
    enumeratedHarnesses: measured.enumeratedHarnesses.map(
      (harness) => HARNESS_TO_WIRE[harness]
    ),
    evidence: measured.evidence.map((entry) => ({
      harness: HARNESS_TO_WIRE[entry.harness],
      outcome: OUTCOME_TO_WIRE[entry.outcome],
    })),
    sessionsByHarness: measured.sessionsByHarness.map((entry) => ({
      harness: HARNESS_TO_WIRE[entry.harness],
      sessionCount: entry.sessionCount,
    })),
  };
}

function toParseState(
  measured: TranscriptByteInventory,
  parseFold: ParseProgressFold,
  remainingBytes: number | null
): ParseProgressState {
  if (remainingBytes === null) {
    return { kind: ByteProgressKind.Indeterminate };
  }
  const processedBytes = Math.max(
    0,
    measured.eligibleParseBytes - remainingBytes
  );
  return parseFold.report(measured.inventoryRevision, processedBytes);
}
