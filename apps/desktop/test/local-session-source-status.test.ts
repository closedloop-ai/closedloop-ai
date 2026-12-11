import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  type AgentMonitorIpcDeps,
  registerAgentMonitorIpcHandlers,
} from "../src/main/ipc/agent-monitor-ipc.js";
import { AgentMonitorIpcChannel } from "../src/shared/agent-monitor-ipc-channel.js";
import {
  type AgentMonitorLocalSessionSourcePayload,
  LOCAL_SESSION_SOURCE_STATUSES,
  type LocalSessionSourceStatus,
  normalizeAgentMonitorLocalSessionSourceStatus,
} from "../src/shared/local-session-source-status.js";

type IpcHandler = (event: unknown, payload?: unknown) => unknown;

const UNKNOWN_STATUS = "unexpected-ready";

function readAgentMonitorUrlPayload(
  status: LocalSessionSourceStatus
): AgentMonitorLocalSessionSourcePayload {
  const handlers = new Map<string, IpcHandler>();
  const deps: Partial<AgentMonitorIpcDeps> = {
    isTrustedSender: () => true,
    getAgentMonitorUrl: () => null,
    isAgentMonitorReady: () => false,
    isPlanExtractionEnabled: () => false,
    getLocalSessionSourceStatus: () => status,
  };
  registerAgentMonitorIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    deps as AgentMonitorIpcDeps
  );
  return handlers.get(AgentMonitorIpcChannel.GetAgentMonitorUrl)?.(
    null
  ) as AgentMonitorLocalSessionSourcePayload;
}

describe("agent-monitor readiness payload round trip", () => {
  test("every produced status survives normalization unchanged", () => {
    for (const status of Object.values(LOCAL_SESSION_SOURCE_STATUSES)) {
      const payload = readAgentMonitorUrlPayload(status);

      assert.equal(
        payload.localSessionSourceStatus,
        status,
        `producer dropped or renamed the status for ${status}`
      );
      assert.equal(
        normalizeAgentMonitorLocalSessionSourceStatus(payload),
        status
      );
    }
  });

  test("the additive status wins over the legacy ready boolean", () => {
    const payload = readAgentMonitorUrlPayload(
      LOCAL_SESSION_SOURCE_STATUSES.ready
    );

    assert.equal(payload.ready, false);
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus(payload),
      LOCAL_SESSION_SOURCE_STATUSES.ready
    );
  });
});

describe("normalizeAgentMonitorLocalSessionSourceStatus version skew", () => {
  test("a legacy payload with only ready:true maps to ready", () => {
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus({ ready: true }),
      LOCAL_SESSION_SOURCE_STATUSES.ready
    );
  });

  test("a legacy payload with ready:false maps to starting, not unavailable", () => {
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus({ ready: false }),
      LOCAL_SESSION_SOURCE_STATUSES.starting
    );
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus({}),
      LOCAL_SESSION_SOURCE_STATUSES.starting
    );
  });

  test("an unknown additive status fails closed to starting", () => {
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus({
        localSessionSourceStatus: UNKNOWN_STATUS,
        ready: true,
      }),
      LOCAL_SESSION_SOURCE_STATUSES.starting
    );
  });

  test("an explicit undefined status still fails closed, ignoring ready:true", () => {
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus({
        localSessionSourceStatus: undefined,
        ready: true,
      }),
      LOCAL_SESSION_SOURCE_STATUSES.starting
    );
  });

  test("a missing payload maps to starting", () => {
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus(null),
      LOCAL_SESSION_SOURCE_STATUSES.starting
    );
    assert.equal(
      normalizeAgentMonitorLocalSessionSourceStatus(undefined),
      LOCAL_SESSION_SOURCE_STATUSES.starting
    );
  });
});
