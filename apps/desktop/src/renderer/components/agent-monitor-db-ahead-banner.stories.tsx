import type { ReactNode } from "react";
import { AgentMonitorRuntimeStatusKind } from "../../shared/agent-monitor-status";
import { __resetRuntimeStatusPollForTests } from "../hooks/use-runtime-status-poll";
import { AgentMonitorDbAheadBanner } from "./agent-monitor-db-ahead-banner";

const meta = {
  title: "Composites v1.0/Desktop Shell/Agent Monitor DB Ahead Banner",
  tags: ["deprecated"],
  component: AgentMonitorDbAheadBanner,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

export const DbAhead = {
  render: () =>
    renderScenario({
      caption: "DB ahead of the app - the banner's only visible state.",
      status: {
        agentMonitor: {
          kind: AgentMonitorRuntimeStatusKind.Failed,
          dbAhead: true,
          reason:
            "The local Agent Monitor database was created by a newer version.",
        },
      },
    }),
};

export const Ready = {
  render: () =>
    renderScenario({
      caption: "Runtime ready - no banner.",
      status: {
        agentMonitor: {
          kind: AgentMonitorRuntimeStatusKind.Ready,
          dbAhead: false,
          reason: null,
        },
      },
    }),
};

export const OtherFailure = {
  render: () =>
    renderScenario({
      caption: "Runtime failed, but not DB-ahead - no banner.",
      status: {
        agentMonitor: {
          kind: AgentMonitorRuntimeStatusKind.Failed,
          dbAhead: false,
          reason: "The Agent Monitor could not start.",
        },
      },
    }),
};

export const ReadyClaimingDbAhead = {
  render: () =>
    renderScenario({
      caption: "Malformed payload (ready + dbAhead) - no banner.",
      status: {
        agentMonitor: {
          kind: AgentMonitorRuntimeStatusKind.Ready,
          dbAhead: true,
          reason: "should be ignored",
        },
      },
    }),
};

export const FieldAbsent = {
  render: () =>
    renderScenario({
      caption: "Older main process, field absent - no banner.",
      status: {},
    }),
};

type DbAheadScenario = {
  caption: string;
  status: unknown;
};

function installRuntimeStatusFixture(status: unknown): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      checkForUpdate: () => Promise.resolve(),
      getRuntimeStatus: () => Promise.resolve(status),
    },
    writable: true,
  });
}

function renderScenario({ caption, status }: DbAheadScenario): ReactNode {
  __resetRuntimeStatusPollForTests();
  installRuntimeStatusFixture(status);
  return (
    <div className="flex flex-col">
      <AgentMonitorDbAheadBanner />
      <p className="px-4 py-3 text-muted-foreground text-sm">{caption}</p>
    </div>
  );
}
