import {
  type AppTelemetry,
  AppTelemetrySchema,
  type ImportGroupLabel,
  ImportHealthEvent,
  type ImportIngestFailure,
  type ImportOutcome,
  type ImportParseDegradedSite,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import type { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import type { QuarantinedStageCounts } from "../../shared/ingest-quarantine-contract.js";
import { SourceTimeoutStage } from "../../shared/ingest-quarantine-contract.js";

export const IMPORT_GROUP_FAILED_EVENT_NAME = "import.group_failed";
export const IMPORT_HEALTH_EVENT_NAME = "import.health";
export const IMPORT_SOURCES_REMAINING_EVENT_NAME = "import.sources_remaining";
export const IMPORT_HARNESS_NOT_ADVANCING_EVENT_NAME =
  "import.harness_not_advancing";
export const IMPORT_INGEST_FAILED_EVENT_NAME = "import.ingest_failed";
export const IMPORT_WATCH_LOST_EVENT_NAME = "import.watch_lost";
export const IMPORT_MATERIALIZE_FAILED_EVENT_NAME = "import.materialize_failed";
export const IMPORT_MATERIALIZE_TIMED_OUT_EVENT_NAME =
  "import.materialize_timed_out";
export const IMPORT_HEALTH_LOGGER_NAME = "closedloop-desktop-import-health";

export type MaterializeImportHealthEvent =
  | typeof ImportHealthEvent.MaterializeFailed
  | typeof ImportHealthEvent.MaterializeTimedOut;

export type DesktopImportHealthEventInput =
  | {
      kind: typeof ImportHealthEvent.GroupFailed;
      groupLabel: ImportGroupLabel;
      count: number;
    }
  | {
      kind: typeof ImportHealthEvent.Pass;
      outcome: ImportOutcome;
      sessionsIncomplete: number;
      sessionsPendingRevision?: number;
      quarantinedByStage?: QuarantinedStageCounts;
    }
  | {
      kind: typeof ImportHealthEvent.IngestFailed;
      reason: ImportIngestFailure;
      count: number;
      degradedSite?: ImportParseDegradedSite;
    }
  | {
      kind: typeof ImportHealthEvent.SourcesRemaining;
      harness: TelemetryHarnessName;
      sourcesRemaining: number;
    }
  | {
      kind: typeof ImportHealthEvent.HarnessNotAdvancing;
      harness: TelemetryHarnessName;
      sourcesRemaining?: number;
    }
  | {
      kind: typeof ImportHealthEvent.WatchLost | MaterializeImportHealthEvent;
      harness: TelemetryHarnessName;
    };

type HarnessScopedImportHealthEventInput = Extract<
  DesktopImportHealthEventInput,
  { harness: TelemetryHarnessName }
>;

const HARNESS_SCOPED_IMPORT_HEALTH_EVENT_NAMES: Record<
  HarnessScopedImportHealthEventInput["kind"],
  string
> = {
  [ImportHealthEvent.SourcesRemaining]: IMPORT_SOURCES_REMAINING_EVENT_NAME,
  [ImportHealthEvent.HarnessNotAdvancing]:
    IMPORT_HARNESS_NOT_ADVANCING_EVENT_NAME,
  [ImportHealthEvent.WatchLost]: IMPORT_WATCH_LOST_EVENT_NAME,
  [ImportHealthEvent.MaterializeFailed]: IMPORT_MATERIALIZE_FAILED_EVENT_NAME,
  [ImportHealthEvent.MaterializeTimedOut]:
    IMPORT_MATERIALIZE_TIMED_OUT_EVENT_NAME,
};

export type DesktopImportHealthRecord = {
  name: string;
  attributes: AppTelemetry;
};

export function buildImportHealthRecord(
  input: DesktopImportHealthEventInput
): DesktopImportHealthRecord {
  if (input.kind === ImportHealthEvent.GroupFailed) {
    const groupAttributes: AppTelemetry = {
      [TelemetryAttribute.ImportEvent]: ImportHealthEvent.GroupFailed,
      [TelemetryAttribute.ImportGroupLabel]: input.groupLabel,
      [TelemetryAttribute.ImportGroupFailedCount]: input.count,
    };
    return {
      name: IMPORT_GROUP_FAILED_EVENT_NAME,
      attributes: AppTelemetrySchema.parse(groupAttributes),
    };
  }
  if (input.kind === ImportHealthEvent.IngestFailed) {
    const ingestAttributes: AppTelemetry = {
      [TelemetryAttribute.ImportEvent]: ImportHealthEvent.IngestFailed,
      [TelemetryAttribute.ImportIngestFailure]: input.reason,
      [TelemetryAttribute.ImportIngestFailedCount]: input.count,
      ...(input.degradedSite === undefined
        ? {}
        : {
            [TelemetryAttribute.ImportParseDegradedSite]: input.degradedSite,
          }),
    };
    return {
      name: IMPORT_INGEST_FAILED_EVENT_NAME,
      attributes: AppTelemetrySchema.parse(ingestAttributes),
    };
  }
  if (isHarnessScopedImportHealthEvent(input)) {
    const harnessAttributes: AppTelemetry = {
      [TelemetryAttribute.ImportEvent]: input.kind,
      [TelemetryAttribute.HarnessName]: input.harness,
    };
    if ("sourcesRemaining" in input && input.sourcesRemaining !== undefined) {
      harnessAttributes[TelemetryAttribute.ImportSourcesRemaining] =
        input.sourcesRemaining;
    }
    return {
      name: HARNESS_SCOPED_IMPORT_HEALTH_EVENT_NAMES[input.kind],
      attributes: AppTelemetrySchema.parse(harnessAttributes),
    };
  }
  const passAttributes: AppTelemetry = {
    [TelemetryAttribute.ImportEvent]: ImportHealthEvent.Pass,
    [TelemetryAttribute.ImportOutcome]: input.outcome,
    [TelemetryAttribute.ImportSessionsIncomplete]: input.sessionsIncomplete,
  };
  if (input.sessionsPendingRevision !== undefined) {
    passAttributes[TelemetryAttribute.ImportSessionsPendingRevision] =
      input.sessionsPendingRevision;
  }
  if (input.quarantinedByStage) {
    passAttributes[TelemetryAttribute.ImportSourcesQuarantinedParse] =
      input.quarantinedByStage[SourceTimeoutStage.Parse];
    passAttributes[TelemetryAttribute.ImportSourcesQuarantinedImport] =
      input.quarantinedByStage[SourceTimeoutStage.Import];
  }
  return {
    name: IMPORT_HEALTH_EVENT_NAME,
    attributes: AppTelemetrySchema.parse(passAttributes),
  };
}

function isHarnessScopedImportHealthEvent(
  input: DesktopImportHealthEventInput
): input is HarnessScopedImportHealthEventInput {
  return Object.hasOwn(HARNESS_SCOPED_IMPORT_HEALTH_EVENT_NAMES, input.kind);
}
