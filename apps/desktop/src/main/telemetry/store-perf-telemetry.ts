import { Observability } from "./observability.js";
import {
  type MigrationStepDiagnostics,
  MigrationStepOutcome,
  type StorePerfDiagnostics,
  type TelemetryTraceContext,
} from "./telemetry-protocol.js";

export function reportStorePerfSample(sample: StorePerfDiagnostics): void {
  const trace: TelemetryTraceContext = {};
  const total = sample.families.reduce((sum, family) => sum + family.count, 0);
  const slow = sample.families.reduce(
    (sum, family) => sum + family.slowCount,
    0
  );
  Observability.getTelemetryEmitter().emit({
    severity: "info",
    category: "store.perf.sample",
    message: `Local store ran ${total} statement(s) in ${sample.windowMs}ms, ${slow} at or over ${sample.slowQueryThresholdMs}ms.`,
    trace,
    diagnostics: { storePerf: sample },
  });
}

export function reportMigrationStep(step: MigrationStepDiagnostics): void {
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: step.outcome === MigrationStepOutcome.Failed ? "error" : "info",
    category: "store.migration.step",
    message: `Local store migration ${step.name} ${step.outcome} in ${step.durationMs}ms.`,
    trace,
    diagnostics: { migrationStep: step },
  });
}
