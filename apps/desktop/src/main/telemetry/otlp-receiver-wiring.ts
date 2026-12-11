import { normalizeClaudeCodeOtelExport } from "../otel/claude-code-otel-normalizer.js";
import type { ClaudeCodeOtelSideTableSignal } from "../otel/claude-code-otel-signal-contract.js";
import type { ClaudeCodeOtelPersistenceSummary } from "../otel/claude-code-persistence.js";
import { ClaudeCodeSignalDropReason } from "../otel/claude-code-signal-drop.js";
import type { CodexOtelBatch } from "../otel/codex-otel-contract.js";
import { normalizeCodexOtelTraceExport } from "../otel/codex-otel-trace-normalizer.js";
import type {
  NormalizedOtlpExport,
  OtlpHttpReceiverOptions,
} from "./otlp-http-receiver.js";

export type OtlpExportWiring = {
  log: (message: string) => void;
  isClaudeCaptureEnabled: () => boolean;
  persistClaudeSignals: (
    signals: ClaudeCodeOtelSideTableSignal[]
  ) => Promise<ClaudeCodeOtelPersistenceSummary>;
  recordSignalDrop?: (input: {
    harness: string;
    reason: ClaudeCodeSignalDropReason;
    count: number;
  }) => void;
  persistCodexBatch?: (batch: CodexOtelBatch) => Promise<void>;
};

export type OtlpExportCallbacks = Required<
  Pick<OtlpHttpReceiverOptions, "onClaudeExport" | "onCodexExport">
>;

export function claudeCaptureGate(readers: {
  isOtelCaptureEnabled: () => boolean;
  isClaudeCollectorEnabled: () => boolean;
}): () => boolean {
  return () =>
    readers.isOtelCaptureEnabled() && readers.isClaudeCollectorEnabled();
}

export function createOtlpExportCallbacks(
  wiring: OtlpExportWiring
): OtlpExportCallbacks {
  return {
    onClaudeExport: (payload) => persistClaudeExport(payload, wiring),
    onCodexExport: (payload) => persistCodexExport(payload, wiring),
  };
}

async function persistClaudeExport(
  payload: NormalizedOtlpExport,
  wiring: OtlpExportWiring
): Promise<void> {
  wiring.log(
    `received Claude ${payload.kind} export with ${payload.resourceAttributes.length} resource batch(es)`
  );
  if (!wiring.isClaudeCaptureEnabled()) {
    return;
  }
  const { signals, unusable, keyCollisions } =
    normalizeClaudeCodeOtelExport(payload);
  wiring.log(
    `Claude ${payload.kind} export normalized: ${signals.length} signal(s), ${unusable} unusable`
  );
  if (keyCollisions > 0) {
    wiring.recordSignalDrop?.({
      harness: payload.harness,
      reason: ClaudeCodeSignalDropReason.NaturalKeyCollision,
      count: keyCollisions,
    });
  }
  const unreadable = unusable - keyCollisions;
  if (unreadable > 0) {
    wiring.recordSignalDrop?.({
      harness: payload.harness,
      reason: ClaudeCodeSignalDropReason.NormalizerUnusable,
      count: unreadable,
    });
  }
  if (signals.length === 0) {
    return;
  }
  const summary = await wiring.persistClaudeSignals(signals);
  if (summary.rejected > 0) {
    wiring.log(
      `Claude ${payload.kind} export persisted ${summary.accepted}, rejected ${summary.rejected}`
    );
    wiring.recordSignalDrop?.({
      harness: payload.harness,
      reason: ClaudeCodeSignalDropReason.PersistenceRejected,
      count: summary.rejected,
    });
  }
}

async function persistCodexExport(
  payload: NormalizedOtlpExport,
  wiring: OtlpExportWiring
): Promise<void> {
  wiring.log(
    `received Codex ${payload.kind} export with ${payload.resourceAttributes.length} resource batch(es)`
  );
  if (!wiring.persistCodexBatch) {
    return;
  }
  const { batch, unusable } = normalizeCodexOtelTraceExport(payload);
  if (unusable > 0) {
    wiring.recordSignalDrop?.({
      harness: payload.harness,
      reason: ClaudeCodeSignalDropReason.NormalizerUnusable,
      count: unusable,
    });
  }
  if (batch.spans.length === 0) {
    return;
  }
  wiring.log(
    `Codex ${payload.kind} export persisted ${batch.spans.length} span(s)`
  );
  try {
    await wiring.persistCodexBatch(batch);
  } catch (error) {
    wiring.recordSignalDrop?.({
      harness: payload.harness,
      reason: ClaudeCodeSignalDropReason.PersistenceRejected,
      count: batch.spans.length,
    });
    wiring.log(
      `Codex ${payload.kind} export failed to persist ${batch.spans.length} span(s): ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
