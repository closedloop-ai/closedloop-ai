/**
 * @file agent-session-sync-empty-store-announcement.test.ts
 * @description ISS-14953 — a Desktop whose local store holds no sessions sends
 * one empty batch, driven through the real `AgentSessionSyncService`.
 */
import assert from "node:assert/strict";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterEach, beforeEach, test, vi } from "vitest";
import type { AgentSessionSyncBatch } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import { createDesktopSyncLanes } from "../src/main/agent-sync/desktop-sync-lane-composition.js";
import {
  EMPTY_STORE_RETRY_BASE_MS,
  isLocalSessionImportSettled,
  type LocalSessionImportReport,
} from "../src/main/agent-sync/empty-session-store-announcement.js";
import {
  type DesktopAgentSessionsAck,
  DesktopAgentSessionsAckReason,
} from "../src/main/cloud/cloud-protocol.js";
import { IngestProgressTracker } from "../src/main/collectors/engine/collector-manager-ingest-progress.js";
import { settle } from "./agent-session-sync-service-fixture.js";
import { fakeDesktopSyncLaneDeps } from "./fake-desktop-sync-lane-deps.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const TARGET_A = "target-iss-14953-a";
const TARGET_B = "target-iss-14953-b";
const IDLE_PASSES = 4;
const SETTLED_REPORT: LocalSessionImportReport = {
  complete: true,
  preparing: false,
  quarantinedCount: 0,
};

const services: AgentSessionSyncService[] = [];
const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  for (const service of services.splice(0)) {
    service.stop();
  }
  vi.useRealTimers();
  globalThis.fetch = originalFetch;
});

test("a store with no sessions sends exactly one empty batch", async () => {
  const lane = startLane({
    getDataSyncLevel: () => DataSyncLevel.Full,
  });

  await runPasses(lane.service, IDLE_PASSES);
  lane.service.resetSourceState();
  await runPasses(lane.service, IDLE_PASSES);

  assert.equal(lane.sent.length, 1);
  assert.deepEqual(lane.sent[0]?.sessions, []);
  assert.equal(lane.sent[0]?.sessionCount, 0);
  assert.equal(lane.sent[0]?.dataSyncLevel, DataSyncLevel.Full);
});

test("each compute target is told once", async () => {
  let target = TARGET_A;
  const lane = startLane({ getSyncComputeTargetId: () => target });

  await runPasses(lane.service, IDLE_PASSES);
  target = TARGET_B;
  await runPasses(lane.service, IDLE_PASSES);
  target = TARGET_A;
  await runPasses(lane.service, IDLE_PASSES);

  assert.equal(lane.sent.length, 2);
});

test("a store with sessions sends no empty batch, including once nothing is pending", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("iss-14953-session", "2026-12-01T10:00:00.000Z"),
  ]);
  const lane = startLane({ getSource: () => source });

  await runPasses(lane.service, IDLE_PASSES);

  assert.deepEqual(
    lane.sent.map((batch) => batch.sessionCount),
    [1]
  );
  assert.equal(lane.service.getSyncProgress().caughtUp, true);
});

test("a failed store read sends nothing until a read succeeds", async () => {
  const source = new FakeSyncSource([]);
  const read = vi
    .spyOn(source, "listAllSessionCursorRows")
    .mockImplementation(() => {
      throw new Error("db host unavailable");
    });
  const lane = startLane({ getSource: () => source });

  await runPasses(lane.service, IDLE_PASSES);
  assert.equal(lane.sent.length, 0);

  read.mockRestore();
  await runPasses(lane.service, IDLE_PASSES);
  assert.equal(lane.sent.length, 1);
});

test("an unsettled import sends nothing until it settles", async () => {
  let report: LocalSessionImportReport = SETTLED_REPORT;
  const lane = startLane({
    isLocalSessionImportSettled: () => isLocalSessionImportSettled(report),
  });
  const unsettled: LocalSessionImportReport[] = [
    { ...SETTLED_REPORT, complete: false },
    { ...SETTLED_REPORT, preparing: true },
    { ...SETTLED_REPORT, quarantinedCount: 1 },
    { ...SETTLED_REPORT, hasOutstandingSources: true },
  ];

  for (const next of unsettled) {
    report = next;
    await runPasses(lane.service, IDLE_PASSES);
    assert.equal(lane.sent.length, 0, JSON.stringify(next));
  }

  report = SETTLED_REPORT;
  await runPasses(lane.service, IDLE_PASSES);
  assert.equal(lane.sent.length, 1);
});

test("a runtime that cannot prove the import settled sends nothing", async () => {
  const lane = startLane({ isLocalSessionImportSettled: undefined });

  await runPasses(lane.service, IDLE_PASSES);

  assert.equal(lane.sent.length, 0);
});

test("nothing is sent without consent or a ready transport", async () => {
  const unconsented = startLane({ isCloudSyncTierAllowed: () => false });
  const signedOut = startLane({ isHttpReady: () => false });
  const noTarget = startLane({ getSyncComputeTargetId: () => null });

  for (const lane of [unconsented, signedOut, noTarget]) {
    await runPasses(lane.service, IDLE_PASSES);
    assert.equal(lane.sent.length, 0);
  }
});

test("consent withdrawn or the target switched during the store read sends nothing", async () => {
  for (const change of ["consent", "target"] as const) {
    let consented = true;
    let target = TARGET_A;
    const source = new FakeSyncSource([]);
    let reads = 0;
    vi.spyOn(source, "listAllSessionCursorRows").mockImplementation(() => {
      reads += 1;
      // The first read is the initial walk's; the second is the empty check.
      if (reads === 2) {
        consented = change !== "consent";
        target = change === "target" ? TARGET_B : TARGET_A;
      }
      return [];
    });
    const lane = startLane({
      getSource: () => source,
      isCloudSyncTierAllowed: () => consented,
      getSyncComputeTargetId: () => target,
    });

    await settle(lane.service);

    assert.equal(reads, 2, change);
    assert.equal(lane.sent.length, 0, change);
    lane.service.stop();
  }
});

test("a rejected or thrown send is retried after its backoff, then stops", async () => {
  const outcomes: Array<() => Promise<DesktopAgentSessionsAck>> = [
    () =>
      Promise.resolve({
        accepted: false,
        reason: DesktopAgentSessionsAckReason.IngestionFailed,
      }),
    () => Promise.reject(new Error("socket hang up")),
  ];
  const sent: AgentSessionSyncBatch[] = [];
  const lane = startLane({
    sendBatch: (batch) => {
      sent.push(batch);
      return outcomes.shift()?.() ?? Promise.resolve({ accepted: true });
    },
  });

  await runPasses(lane.service, IDLE_PASSES);
  assert.equal(sent.length, 1, "idle passes inside the backoff stay silent");

  vi.advanceTimersByTime(EMPTY_STORE_RETRY_BASE_MS);
  await runPasses(lane.service, IDLE_PASSES);
  assert.equal(sent.length, 2);

  vi.advanceTimersByTime(EMPTY_STORE_RETRY_BASE_MS * 2);
  await runPasses(lane.service, IDLE_PASSES);
  assert.equal(sent.length, 3);

  vi.advanceTimersByTime(EMPTY_STORE_RETRY_BASE_MS * 100);
  await runPasses(lane.service, IDLE_PASSES);
  assert.equal(sent.length, 3);
});

test("the composed lane POSTs the empty batch once its import settles", async () => {
  const bodies: AgentSessionSyncBatch[] = [];
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as AgentSessionSyncBatch);
    return Promise.resolve(
      Response.json({
        success: true,
        data: { synced: true, acceptedSessionIds: [] },
      })
    );
  }) as typeof fetch;
  let settled = false;
  const source = new FakeSyncSource([]);
  const { agentSessionSync } = createDesktopSyncLanes(
    fakeDesktopSyncLaneDeps({
      desktopSessionManager: {
        getAccessToken: () => Promise.resolve("session-token"),
        getAccountAdmission: () => null,
        getIdentity: () => null,
        invalidateAccessToken: () => undefined,
      },
      getSyncComputeTargetId: () => TARGET_A,
      isHttpAgentSessionSyncReady: () => true,
      isLocalSessionImportSettled: () => settled,
      getSyncSource: () => source,
    })
  );
  services.push(agentSessionSync);
  agentSessionSync.start();
  await runPasses(agentSessionSync, IDLE_PASSES);
  assert.equal(bodies.length, 0);

  settled = true;
  await runPasses(agentSessionSync, IDLE_PASSES);

  assert.equal(bodies.length, 1);
  assert.deepEqual(bodies[0]?.sessions, []);
});

test("the import tracker flags sources a pass left behind", () => {
  const settledTracker = () =>
    new IngestProgressTracker(() => undefined, {
      now: () => 0,
      schedule: () => () => undefined,
    });
  const neverBegan = settledTracker();
  const clean = settledTracker();
  clean.beginPass("claude", 1);
  clean.advance("claude", 0, 0, true);
  clean.settlePass("claude");
  const retryable = settledTracker();
  retryable.beginPass("claude", 1);
  retryable.advance("claude", 0, 0, false);
  retryable.settlePass("claude");
  const abandoned = settledTracker();
  abandoned.beginPass("claude", 1);
  abandoned.abandonPass("claude", "write failed");

  assert.equal(neverBegan.snapshot().hasOutstandingSources, undefined);
  assert.equal(clean.snapshot().hasOutstandingSources, undefined);
  assert.equal(retryable.snapshot().hasOutstandingSources, true);
  assert.equal(abandoned.snapshot().hasOutstandingSources, true);
});

function startLane(overrides: Partial<AgentSessionSyncServiceOptions> = {}) {
  const sent: AgentSessionSyncBatch[] = [];
  const source = new FakeSyncSource([]);
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => TARGET_A,
    isLocalSessionImportSettled: () => true,
    sendBatch: (batch) => {
      sent.push(batch);
      return Promise.resolve({ accepted: true });
    },
    ...overrides,
  });
  services.push(service);
  service.start();
  return { service, sent };
}

async function runPasses(
  service: AgentSessionSyncService,
  passes: number
): Promise<void> {
  for (let pass = 0; pass < passes; pass++) {
    await settle(service);
    service.refresh();
  }
  await settle(service);
}
