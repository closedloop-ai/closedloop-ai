import { AgentMonitorIpcChannel } from "../../shared/agent-monitor-ipc-channel.js";
import type { AgentMonitorHooksResult } from "../../shared/contracts.js";
import type { LocalSessionSourceStatus } from "../../shared/local-session-source-status.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: AgentMonitorIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

export type AgentMonitorIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  getAgentMonitorUrl: () => string | null;
  isAgentMonitorReady: () => boolean;
  isPlanExtractionEnabled: () => boolean;
  getLocalSessionSourceStatus: () => LocalSessionSourceStatus;
  setImportPaused: (paused: boolean) => void;
  restartCollectors: () => void | Promise<void>;
  openClaudeDashboard: () => void;
  isHooksEnabled: () => boolean;
  setHooksEnabled: (enabled: boolean) => AgentMonitorHooksResult;
  isGoldenMode: () => boolean;
};

export function registerAgentMonitorIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: AgentMonitorIpcDeps
): void {
  ipcMainLike.handle(AgentMonitorIpcChannel.GetAgentMonitorUrl, () => ({
    url: deps.getAgentMonitorUrl(),
    ready: deps.isAgentMonitorReady(),
    planExtractionEnabled: deps.isPlanExtractionEnabled(),
    localSessionSourceStatus: deps.getLocalSessionSourceStatus(),
  }));
  ipcMainLike.handle(
    AgentMonitorIpcChannel.GetAgentMonitorIngestProgress,
    () => null
  );
  ipcMainLike.handle(
    AgentMonitorIpcChannel.SetAgentMonitorImportPaused,
    (event, paused) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      deps.setImportPaused(paused === true);
    }
  );
  ipcMainLike.handle(AgentMonitorIpcChannel.ReimportAgentSessions, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return deps.restartCollectors();
  });
  ipcMainLike.handle(AgentMonitorIpcChannel.ReprocessAgentLogs, () => ({
    ok: false,
    error: "Reprocessing is not available for the SQLite dashboard.",
  }));
  ipcMainLike.handle(AgentMonitorIpcChannel.OpenAgentMonitor, () =>
    deps.openClaudeDashboard()
  );
  ipcMainLike.handle(AgentMonitorIpcChannel.GetAgentMonitorHooksEnabled, () =>
    deps.isHooksEnabled()
  );
  ipcMainLike.handle(
    AgentMonitorIpcChannel.SetAgentMonitorHooksEnabled,
    (event, enabled) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      if (deps.isGoldenMode()) {
        return {
          ok: false,
          enabled: false,
          error: "Golden mode: live-capture hooks are disabled.",
        };
      }
      const result = deps.setHooksEnabled(enabled === true);
      if (result.ok) {
        Promise.resolve(deps.restartCollectors()).catch(() => undefined);
      }
      return result;
    }
  );
}
