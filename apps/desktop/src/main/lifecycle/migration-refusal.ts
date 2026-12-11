import { AppBootFailureKind } from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import {
  type AgentMonitorRuntimeStatus,
  AgentMonitorRuntimeStatusKind,
} from "../../shared/agent-monitor-status.js";
import { isStoreOpenTimeoutError } from "../../shared/transient-db-host-error.js";

export const MigrationRefusalKind = {
  ChecksumDrift: "checksum_drift",
  Downgrade: "downgrade",
  BaselineMissing: "baseline_missing",
  HistoryGap: "history_gap",
} as const;

export type MigrationRefusalKind =
  (typeof MigrationRefusalKind)[keyof typeof MigrationRefusalKind];

export class DesktopMigrationError extends Error {
  readonly kind: MigrationRefusalKind;
  constructor(kind: MigrationRefusalKind, message: string) {
    super(message);
    this.name = "DesktopMigrationError";
    this.kind = kind;
  }
}

export function userFacingMigrationRefusal(kind: MigrationRefusalKind): string {
  switch (kind) {
    case MigrationRefusalKind.Downgrade:
      return "The local Agent Monitor database was created by a newer version of Closedloop. Please update to the latest version.";
    case MigrationRefusalKind.ChecksumDrift:
    case MigrationRefusalKind.HistoryGap:
      return "The local Agent Monitor database has an inconsistent migration history and can't be opened safely.";
    case MigrationRefusalKind.BaselineMissing:
      return "The Agent Monitor database couldn't be initialized due to an inconsistent app build.";
    default:
      return "The Agent Monitor database couldn't be opened.";
  }
}

export function isDbAheadOfAppError(error: unknown): boolean {
  return (
    error instanceof DesktopMigrationError &&
    error.kind === MigrationRefusalKind.Downgrade
  );
}

export function toMigrationRefusalKind(
  value: unknown
): MigrationRefusalKind | null {
  for (const kind of Object.values(MigrationRefusalKind)) {
    if (kind === value) {
      return kind;
    }
  }
  return null;
}

const GENERIC_BOOT_FAILURE_TELEMETRY_MESSAGE =
  "Agent Monitor runtime failed to initialize";

export function buildMigrationFailureTelemetryError(error: unknown): Error {
  if (error instanceof DesktopMigrationError) {
    const stable = new Error(migrationRefusalTelemetryMessage(error.kind));
    stable.name = error.name;
    stable.stack = undefined;
    return stable;
  }
  const stable = new Error(
    NON_REFUSAL_BOOT_FAILURE_TELEMETRY_MESSAGE[
      classifyNonRefusalBootFailureKind(error)
    ]
  );
  stable.stack = undefined;
  return stable;
}

const MIGRATION_REFUSAL_TELEMETRY_MESSAGE: Record<
  MigrationRefusalKind,
  string
> = {
  [MigrationRefusalKind.ChecksumDrift]:
    "Agent Monitor migration refused: applied migration checksum drift",
  [MigrationRefusalKind.HistoryGap]:
    "Agent Monitor migration refused: applied migration missing from this build",
  [MigrationRefusalKind.Downgrade]:
    "Agent Monitor migration refused: store created by a newer build",
  [MigrationRefusalKind.BaselineMissing]:
    "Agent Monitor migration refused: baseline missing from this build",
};

export function migrationRefusalTelemetryMessage(
  kind: MigrationRefusalKind
): string {
  return MIGRATION_REFUSAL_TELEMETRY_MESSAGE[kind];
}

const GENERIC_AGENT_MONITOR_FAILURE_REASON =
  "The Agent Monitor could not start. See logs for details.";

export function buildAgentMonitorFailureStatus(
  error: unknown
): AgentMonitorRuntimeStatus {
  const reason =
    error instanceof DesktopMigrationError
      ? userFacingMigrationRefusal(error.kind)
      : GENERIC_AGENT_MONITOR_FAILURE_REASON;
  return {
    kind: AgentMonitorRuntimeStatusKind.Failed,
    dbAhead: isDbAheadOfAppError(error),
    reason,
    ...(isInconsistentMigrationHistoryError(error)
      ? { inconsistentMigrationHistory: true }
      : {}),
  };
}

const MODULE_RESOLUTION_ERROR_CODES: ReadonlySet<string> = new Set([
  "ERR_MODULE_NOT_FOUND",
  "MODULE_NOT_FOUND",
]);

const NON_REFUSAL_BOOT_FAILURE_TELEMETRY_MESSAGE: Record<
  NonRefusalBootFailureKind,
  string
> = {
  [AppBootFailureKind.ModuleResolution]:
    "Agent Monitor runtime failed to initialize: module resolution failed",
  [AppBootFailureKind.StoreOpenTimeout]:
    "Agent Monitor runtime failed to initialize: store open exceeded its deadline",
  [AppBootFailureKind.Unknown]: GENERIC_BOOT_FAILURE_TELEMETRY_MESSAGE,
};

type NonRefusalBootFailureKind = Exclude<
  AppBootFailureKind,
  typeof AppBootFailureKind.MigrationRefusal
>;

function classifyNonRefusalBootFailureKind(
  error: unknown
): NonRefusalBootFailureKind {
  if (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    MODULE_RESOLUTION_ERROR_CODES.has(error.code)
  ) {
    return AppBootFailureKind.ModuleResolution;
  }
  if (isStoreOpenTimeoutError(error)) {
    return AppBootFailureKind.StoreOpenTimeout;
  }
  return AppBootFailureKind.Unknown;
}

export function classifyBootFailureKind(error: unknown): AppBootFailureKind {
  if (error instanceof DesktopMigrationError) {
    return AppBootFailureKind.MigrationRefusal;
  }
  return classifyNonRefusalBootFailureKind(error);
}

const INCONSISTENT_MIGRATION_HISTORY: Record<MigrationRefusalKind, boolean> = {
  [MigrationRefusalKind.ChecksumDrift]: true,
  [MigrationRefusalKind.HistoryGap]: true,
  [MigrationRefusalKind.Downgrade]: false,
  [MigrationRefusalKind.BaselineMissing]: false,
};

function isInconsistentMigrationHistoryError(error: unknown): boolean {
  return (
    error instanceof DesktopMigrationError &&
    INCONSISTENT_MIGRATION_HISTORY[error.kind]
  );
}
