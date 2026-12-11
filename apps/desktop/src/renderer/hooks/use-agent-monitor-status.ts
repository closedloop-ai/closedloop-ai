import { useEffect, useRef, useState } from "react";
import {
  type AgentMonitorRuntimeStatus,
  AgentMonitorRuntimeStatusKind,
} from "../../shared/agent-monitor-status";
import {
  readRuntimeStatus,
  useRuntimeStatusValue,
} from "./use-runtime-status-poll";

function toAgentMonitorStatusKind(
  kind: string
): AgentMonitorRuntimeStatusKind | null {
  for (const known of Object.values(AgentMonitorRuntimeStatusKind)) {
    if (known === kind) {
      return known;
    }
  }
  return null;
}

export function parseAgentMonitorStatus(
  status: unknown
): AgentMonitorRuntimeStatus | null {
  const value = readRuntimeStatus(status).agentMonitor;
  if (typeof value !== "object" || value === null || !("kind" in value)) {
    return null;
  }
  const rawKind = value.kind;
  if (typeof rawKind !== "string") {
    return null;
  }
  const kind = toAgentMonitorStatusKind(rawKind);
  if (kind === null) {
    return null;
  }
  const failed = kind === AgentMonitorRuntimeStatusKind.Failed;
  const dbAhead =
    failed &&
    "dbAhead" in value &&
    typeof value.dbAhead === "boolean" &&
    value.dbAhead;
  const reason =
    failed && "reason" in value && typeof value.reason === "string"
      ? value.reason
      : null;
  const inconsistentMigrationHistory =
    failed &&
    "inconsistentMigrationHistory" in value &&
    value.inconsistentMigrationHistory === true;
  return {
    kind,
    dbAhead,
    reason,
    ...(inconsistentMigrationHistory
      ? { inconsistentMigrationHistory: true }
      : {}),
  };
}

export function useAgentMonitorStatus(
  active: boolean
): AgentMonitorRuntimeStatus | null {
  return useRuntimeStatusValue(active, parseAgentMonitorStatus);
}

export function useTerminalAgentMonitorStatus(): AgentMonitorRuntimeStatus | null {
  const [terminal, setTerminal] = useState(false);
  const lastStatusRef = useRef<AgentMonitorRuntimeStatus | null>(null);
  const polled = useAgentMonitorStatus(!terminal);

  useEffect(() => {
    if (polled === null) {
      return;
    }
    lastStatusRef.current = polled;
    if (polled.kind !== AgentMonitorRuntimeStatusKind.Starting) {
      setTerminal(true);
    }
  }, [polled]);

  return terminal ? lastStatusRef.current : polled;
}
