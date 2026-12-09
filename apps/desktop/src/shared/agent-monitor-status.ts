export const AgentMonitorRuntimeStatusKind = {
  Ready: "ready",
  Starting: "starting",
  Failed: "failed",
} as const;

export type AgentMonitorRuntimeStatusKind =
  (typeof AgentMonitorRuntimeStatusKind)[keyof typeof AgentMonitorRuntimeStatusKind];

export type AgentMonitorRuntimeStatus = {
  readonly kind: AgentMonitorRuntimeStatusKind;
  readonly dbAhead: boolean;
  readonly reason: string | null;
  readonly inconsistentMigrationHistory?: boolean;
};

export const STARTING_AGENT_MONITOR_RUNTIME_STATUS: AgentMonitorRuntimeStatus =
  {
    kind: AgentMonitorRuntimeStatusKind.Starting,
    dbAhead: false,
    reason: null,
  } as const;

export const READY_AGENT_MONITOR_RUNTIME_STATUS: AgentMonitorRuntimeStatus = {
  kind: AgentMonitorRuntimeStatusKind.Ready,
  dbAhead: false,
  reason: null,
} as const;

export function resolveCaptureLivenessStatus(
  runtimeStatus: AgentMonitorRuntimeStatus,
  captureTerminallyFailed: boolean
): AgentMonitorRuntimeStatusKind {
  if (captureTerminallyFailed) {
    return AgentMonitorRuntimeStatusKind.Failed;
  }
  return runtimeStatus.kind;
}
