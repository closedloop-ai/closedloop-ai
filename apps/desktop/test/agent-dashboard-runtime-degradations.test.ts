import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { AgentDashboardDesignSystemRuntime } from "../src/main/dashboard/agent-dashboard-design-system-runtime.js";
import {
  buildAgentDashboardRuntimeProgressGetters,
  buildOnboardingParseProgressReader,
  buildTranscriptForceSyncOversized,
} from "../src/main/ipc/agent-dashboard-runtime-degradations.js";
import { PARSE_PROGRESS_UNMEASURED } from "../src/main/onboarding/onboarding-parse-progress.js";
import type { TranscriptSyncService } from "../src/main/transcript-sync/transcript-sync-service.js";
import { AnalysisParserActivity } from "../src/shared/transcript-analysis-eta-contract.js";

const INGEST = { imported: 3, total: 10 };
const MAINTENANCE = { phase: "vacuum" };
const SECOND_INGEST = { imported: 9, total: 10 };
const BLOCKS = [{ path: "/tmp/blocked.jsonl", reason: "eperm" }];

function fakeRuntime(): AgentDashboardDesignSystemRuntime {
  return {
    getIngestProgress: () => INGEST,
    getFileAccessBlocks: () => BLOCKS,
    getMaintenanceProgress: () => MAINTENANCE,
  } as unknown as AgentDashboardDesignSystemRuntime;
}

describe("ISS-8143 — the runtime-info getters degrade when the runtime is absent", () => {
  test("an absent runtime yields null / [] / null, not a throw", () => {
    const getters = buildAgentDashboardRuntimeProgressGetters(() => null);

    assert.equal(getters.getIngestProgress(), null);
    assert.deepEqual(getters.getFileAccessBlocks(), []);
    assert.equal(getters.getMaintenanceProgress(), null);
  });

  test("a live runtime is forwarded verbatim", () => {
    const getters = buildAgentDashboardRuntimeProgressGetters(fakeRuntime);

    assert.equal(getters.getIngestProgress(), INGEST);
    assert.equal(getters.getFileAccessBlocks(), BLOCKS);
    assert.equal(getters.getMaintenanceProgress(), MAINTENANCE);
  });

  test("the runtime is re-read on EVERY call, never captured at build time", () => {
    let runtime: AgentDashboardDesignSystemRuntime | null = null;
    const getters = buildAgentDashboardRuntimeProgressGetters(() => runtime);

    assert.equal(getters.getIngestProgress(), null);
    assert.deepEqual(getters.getFileAccessBlocks(), []);

    runtime = fakeRuntime();

    assert.equal(
      getters.getIngestProgress(),
      INGEST,
      "the SAME getter must see a runtime that came up after it was built"
    );
    assert.equal(getters.getFileAccessBlocks(), BLOCKS);
    assert.equal(getters.getMaintenanceProgress(), MAINTENANCE);

    runtime = null;

    assert.equal(getters.getIngestProgress(), null);
    assert.deepEqual(getters.getFileAccessBlocks(), []);
  });

  test("a REPLACED runtime is followed, not the first live one seen", () => {
    const second = {
      getIngestProgress: () => SECOND_INGEST,
    } as unknown as AgentDashboardDesignSystemRuntime;
    let runtime: AgentDashboardDesignSystemRuntime | null = fakeRuntime();
    const getters = buildAgentDashboardRuntimeProgressGetters(() => runtime);

    assert.equal(getters.getIngestProgress(), INGEST);

    runtime = second;

    assert.equal(
      getters.getIngestProgress(),
      SECOND_INGEST,
      "the getter must follow a rebuilt runtime, not the one it first saw"
    );
  });
});

describe("ISS-8143 — force-archive degrades when the transcript lane is absent", () => {
  test("a null lane resolves an unavailable result rather than throwing", async () => {
    const forceSyncOversized = buildTranscriptForceSyncOversized(() => null);

    assert.deepEqual(await forceSyncOversized("session-1", "file-1"), {
      kind: "unavailable",
    });
  });

  test("a live lane receives both arguments and its result is returned", async () => {
    const calls: [string, string][] = [];
    const lane = {
      forceSyncOversized: (externalSessionId: string, fileKey: string) => {
        calls.push([externalSessionId, fileKey]);
        return Promise.resolve({ kind: "queued" as const });
      },
    } as unknown as TranscriptSyncService;

    const forceSyncOversized = buildTranscriptForceSyncOversized(() => lane);
    const result = await forceSyncOversized("session-1", "file-1");

    assert.deepEqual(calls, [["session-1", "file-1"]]);
    assert.deepEqual(result, { kind: "queued" });
  });

  test("the lane is re-read on EVERY call, never captured at build time", async () => {
    let lane: TranscriptSyncService | null = null;
    const forceSyncOversized = buildTranscriptForceSyncOversized(() => lane);

    assert.deepEqual(await forceSyncOversized("session-1", "file-1"), {
      kind: "unavailable",
    });

    lane = {
      forceSyncOversized: () => Promise.resolve({ kind: "queued" as const }),
    } as unknown as TranscriptSyncService;

    assert.deepEqual(
      await forceSyncOversized("session-1", "file-1"),
      { kind: "queued" },
      "the SAME bound action must follow a lane built after it"
    );

    lane = {
      forceSyncOversized: () =>
        Promise.resolve({ kind: "unsupported" as const }),
    } as unknown as TranscriptSyncService;

    assert.deepEqual(
      await forceSyncOversized("session-1", "file-1"),
      { kind: "unsupported" },
      "the bound action must follow a REPLACED lane, not the first live one"
    );
  });
});

describe("ISS-8346 — the onboarding parse-progress reader follows the runtime", () => {
  const READING = {
    activity: AnalysisParserActivity.Running,
    remainingBytes: 4096,
  };
  const HARNESSES = ["claude", "codex"];

  test("an absent runtime states no remainder rather than a zero", () => {
    const read = buildOnboardingParseProgressReader(() => null);

    assert.deepEqual(read(HARNESSES), PARSE_PROGRESS_UNMEASURED);
  });

  test("the harnesses the caller named reach the runtime unchanged", () => {
    const asked: (readonly string[])[] = [];
    const read = buildOnboardingParseProgressReader(
      () =>
        ({
          readParseProgress: (harnesses: readonly string[]) => {
            asked.push(harnesses);
            return READING;
          },
        }) as unknown as AgentDashboardDesignSystemRuntime
    );

    assert.equal(read(HARNESSES), READING);
    assert.deepEqual(asked, [HARNESSES]);
  });

  test("the runtime is re-read on EVERY call, never captured at build time", () => {
    let runtime: AgentDashboardDesignSystemRuntime | null = null;
    const read = buildOnboardingParseProgressReader(() => runtime);

    assert.deepEqual(read(HARNESSES), PARSE_PROGRESS_UNMEASURED);

    runtime = {
      readParseProgress: () => READING,
    } as unknown as AgentDashboardDesignSystemRuntime;

    assert.equal(
      read(HARNESSES),
      READING,
      "the SAME reader must see a runtime that came up after it was built"
    );

    runtime = null;

    assert.deepEqual(read(HARNESSES), PARSE_PROGRESS_UNMEASURED);
  });
});
