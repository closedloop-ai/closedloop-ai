import { Harness } from "@repo/lib/harness/types";
import { AGENT_MONITOR_PORT } from "../../shared/contracts.js";
import { AgentHookListener } from "../agent-monitor/agent-monitor-listener.js";
import { isClaudeLiveHookEnabled } from "../agent-monitor/claude-live-hook-flag.js";
import {
  type CollectorEnabledState,
  getActiveCollectionMode,
  type HooksInstalledState,
} from "../collectors/engine/collection-mode.js";
import type { MutualExclusivityMonitor } from "../collectors/engine/mutual-exclusivity-monitor.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { resolveLoopbackListenerPort } from "../lifecycle/loopback-port-isolation.js";
import { ClaudeCodeSignalDropReason } from "../otel/claude-code-signal-drop.js";
import { OtlpHttpReceiver } from "../telemetry/otlp-http-receiver.js";
import { DEFAULT_OTLP_RECEIVER_PORT } from "../telemetry/otlp-receiver-state.js";
import {
  claudeCaptureGate,
  createOtlpExportCallbacks,
} from "../telemetry/otlp-receiver-wiring.js";
import type {
  AgentCaptureCoreOptions,
  AgentDashboardLog,
} from "./agent-dashboard-runtime-options.js";

export type AgentCaptureReceivers = {
  otlpReceiver: OtlpHttpReceiver;
  hookListener: AgentHookListener;
};

export function createAgentCaptureReceivers(deps: {
  options: AgentCaptureCoreOptions;
  agentDatabase: DbHostAgentDatabase;
  isPackaged: boolean;
  currentHooksState: () => HooksInstalledState;
  currentCollectorEnabledState: () => CollectorEnabledState;
  mutualExclusivityMonitor: MutualExclusivityMonitor;
  log: AgentDashboardLog;
}): AgentCaptureReceivers {
  const { options, agentDatabase, log } = deps;
  const collectorsLog = (message: string): void =>
    log("agent-collectors", message);
  const loopbackPort = (defaultPort: number): number =>
    resolveLoopbackListenerPort(defaultPort, process.argv, {
      isPackaged: deps.isPackaged,
    });

  const otlpLog = (message: string) => log("otlp-http-receiver", message);
  const recordClaudeSignalDrop = async (input: {
    harness: string;
    reason: ClaudeCodeSignalDropReason;
    count: number;
  }): Promise<void> => {
    try {
      await agentDatabase.claudeCodeOtel.recordSignalDrop(input);
    } catch (error) {
      otlpLog(
        `failed to record a dropped Claude signal: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };
  const otlpReceiver = new OtlpHttpReceiver({
    port: loopbackPort(DEFAULT_OTLP_RECEIVER_PORT),
    log: otlpLog,
    onBindError: (reason) => {
      collectorsLog(`OTLP receiver unavailable: ${reason}`);
    },
    ...createOtlpExportCallbacks({
      log: otlpLog,
      isClaudeCaptureEnabled: claudeCaptureGate({
        isOtelCaptureEnabled: () =>
          options.isClaudeCodeOtelCaptureEnabled?.() ?? false,
        isClaudeCollectorEnabled: () =>
          deps.currentCollectorEnabledState()[Harness.Claude] !== false,
      }),
      persistClaudeSignals: (signals) =>
        agentDatabase.claudeCodeOtel.persistSignals(signals),
      recordSignalDrop: (input) => {
        recordClaudeSignalDrop(input).catch(ignoreSettled);
      },
      persistCodexBatch: (batch) => agentDatabase.codexOtel.persistBatch(batch),
    }),
    onExportDropped: (harness) => {
      recordClaudeSignalDrop({
        harness,
        reason: ClaudeCodeSignalDropReason.ReceiverBackpressure,
        count: 1,
      }).catch(ignoreSettled);
    },
  });

  const hookListener = new AgentHookListener({
    port: loopbackPort(AGENT_MONITOR_PORT),
    lifecycle: {
      processEvent: (hookType, data, harness) => {
        if (!isClaudeLiveHookEnabled()) {
          return false;
        }
        if (
          getActiveCollectionMode(
            harness,
            deps.currentHooksState(),
            deps.currentCollectorEnabledState()
          ) === "disabled"
        ) {
          return false;
        }
        deps.mutualExclusivityMonitor.record(
          harness,
          typeof data.session_id === "string" ? data.session_id : null,
          "hooks"
        );
        options.onTranscriptHookEvent?.(hookType, data);
        return agentDatabase.processEvent(hookType, data, harness);
      },
    },
    onSessionMeshHookEvent: options.onSessionMeshHookEvent,
    log: (message: string) => log("agent-monitor-listener", message),
    onBindError: options.onTerminalFailure,
  });

  return { otlpReceiver, hookListener };
}

function ignoreSettled(): void {}
