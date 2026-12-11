import { describe, expect, it } from "vitest";
import { buildAgentComponentInvocationSyncSourceKey } from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import {
  type AgentSessionSyncSource,
  buildAgentComponentSyncSourceKey,
  buildAgentSessionSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  buildSyncBurndownReporter,
  type DesktopSyncLaneDeps,
} from "../src/main/agent-sync/desktop-sync-lane-composition.js";
import type { SyncBurndownQuery } from "../src/main/database/sync-burndown-store.js";
import {
  type SyncBurndownSnapshot,
  SyncLaneDrainState,
  SyncLaneId,
} from "../src/shared/sync-burndown-contract.js";
import { fakeDesktopSyncLaneDeps } from "./fake-desktop-sync-lane-deps.js";
import { emptySample } from "./sync-burndown-reporter-harness.js";

type Sampled = {
  query: SyncBurndownQuery | undefined;
  states: Partial<Record<SyncLaneId, string>>;
};

async function sample(
  overrides: Partial<DesktopSyncLaneDeps>
): Promise<Sampled> {
  const queries: SyncBurndownQuery[] = [];
  const snapshots: SyncBurndownSnapshot[] = [];
  const deps = fakeDesktopSyncLaneDeps({
    getSyncSource: () => {
      const source: Pick<AgentSessionSyncSource, "readSyncBurndown"> = {
        readSyncBurndown: (query: SyncBurndownQuery) => {
          queries.push(query);
          return Promise.resolve(emptySample());
        },
      };
      return source as AgentSessionSyncSource;
    },
    onSyncBurndownSample: (snapshot) => snapshots.push(snapshot),
    ...overrides,
  });

  await buildSyncBurndownReporter(deps, () => null).sampleOnce();

  const states: Partial<Record<SyncLaneId, string>> = {};
  for (const lane of snapshots.at(-1)?.lanes ?? []) {
    states[lane.lane] = lane.state;
  }
  return { query: queries[0], states };
}

const ONLINE: Partial<DesktopSyncLaneDeps> = {
  getSyncComputeTargetId: () => "ct-1",
  getTranscriptComputeTargetId: () => "ct-1",
  isHttpAgentSessionSyncReady: () => true,
  isSessionMetadataSyncTierAllowed: () => true,
  isInitialSessionProjectionReady: () => true,
};

describe("composed burn-down reporter source keys", () => {
  it("builds every lane key from the bound compute target", async () => {
    const { query } = await sample({
      ...ONLINE,
      isSyncMonitoredActivitySupported: () => true,
    });

    expect(query?.sessionSourceKey).toBe(
      buildAgentSessionSyncSourceKey("ct-1", true)
    );
    expect(query?.invocationSourceKey).toBe(
      buildAgentComponentInvocationSyncSourceKey("ct-1")
    );
    expect(query?.componentSourceKey).toBe(
      buildAgentComponentSyncSourceKey("ct-1")
    );
    expect(query?.transcriptComputeTargetId).toBe("ct-1");
  });

  it("keys the session lane as unmonitored when the capability is not declared", async () => {
    const { query } = await sample(ONLINE);

    expect(query?.sessionSourceKey).toBe(
      buildAgentSessionSyncSourceKey("ct-1", false)
    );
    expect(query?.sessionSourceKey).not.toBe(
      buildAgentSessionSyncSourceKey("ct-1", true)
    );
  });

  it("leaves every target-scoped key null with no compute target", async () => {
    const { query } = await sample({
      ...ONLINE,
      getSyncComputeTargetId: () => null,
      getTranscriptComputeTargetId: () => null,
    });

    expect(query?.sessionSourceKey).toBeNull();
    expect(query?.invocationSourceKey).toBeNull();
    expect(query?.componentSourceKey).toBeNull();
  });
});

describe("composed burn-down reporter lane gates", () => {
  it("reports session, invocation, and component lanes drained when every gate is open", async () => {
    const { states } = await sample(ONLINE);

    expect(states[SyncLaneId.SessionMetadata]).toBe(SyncLaneDrainState.Drained);
    expect(states[SyncLaneId.InvocationParts]).toBe(SyncLaneDrainState.Drained);
    expect(states[SyncLaneId.ComponentInventory]).toBe(
      SyncLaneDrainState.Drained
    );
  });

  it("shuts the session and invocation lanes when the session tier is not allowed", async () => {
    const { states } = await sample({
      ...ONLINE,
      isSessionMetadataSyncTierAllowed: () => false,
    });

    expect(states[SyncLaneId.SessionMetadata]).toBe(
      SyncLaneDrainState.NeverStarted
    );
    expect(states[SyncLaneId.InvocationParts]).toBe(
      SyncLaneDrainState.NeverStarted
    );
    expect(states[SyncLaneId.ComponentInventory]).toBe(
      SyncLaneDrainState.Drained
    );
  });

  it("shuts the session and invocation lanes until the initial projection is ready", async () => {
    const { states } = await sample({
      ...ONLINE,
      isInitialSessionProjectionReady: () => false,
    });

    expect(states[SyncLaneId.SessionMetadata]).toBe(
      SyncLaneDrainState.NeverStarted
    );
    expect(states[SyncLaneId.InvocationParts]).toBe(
      SyncLaneDrainState.NeverStarted
    );
  });

  it("shuts the invocation and component lanes when only the transcript target is missing", async () => {
    const { states } = await sample({
      ...ONLINE,
      getTranscriptComputeTargetId: () => null,
    });

    expect(states[SyncLaneId.SessionMetadata]).toBe(SyncLaneDrainState.Drained);
    expect(states[SyncLaneId.InvocationParts]).toBe(
      SyncLaneDrainState.NeverStarted
    );
    expect(states[SyncLaneId.ComponentInventory]).toBe(
      SyncLaneDrainState.NeverStarted
    );
  });

  it("shuts the component lane when HTTP sync is not ready", async () => {
    const { states } = await sample({
      ...ONLINE,
      isHttpAgentSessionSyncReady: () => false,
    });

    expect(states[SyncLaneId.ComponentInventory]).toBe(
      SyncLaneDrainState.NeverStarted
    );
    expect(states[SyncLaneId.SessionMetadata]).toBe(
      SyncLaneDrainState.NeverStarted
    );
  });
});
