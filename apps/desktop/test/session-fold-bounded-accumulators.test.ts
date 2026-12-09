import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { SessionCursorRow } from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  addSessionToAnalyticsFold,
  createAnalyticsFold,
  finishAnalyticsFold,
} from "../src/main/session/session-analytics-fold.js";
import { SESSION_HYDRATION_WINDOW } from "../src/main/session/session-hydration-window.js";
import { getSharedAgentSessionUsage } from "../src/main/session/shared-agent-sessions-api.js";
import {
  addSessionToUsageSummaryFold,
  createUsageSummaryFold,
  finishUsageSummaryFold,
} from "../src/main/session/shared-agent-sessions-usage-summary.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

describe("session folds — bounded accumulators (ISS-6895)", () => {
  function retainedEntryCount(
    value: unknown,
    seen = new Set<object>()
  ): number {
    if (value === null || typeof value !== "object") {
      return 0;
    }
    if (seen.has(value)) {
      return 0;
    }
    seen.add(value);
    if (value instanceof Set) {
      return value.size;
    }
    if (value instanceof Map) {
      let total = value.size;
      for (const entry of value.values()) {
        total += retainedEntryCount(entry, seen);
      }
      return total;
    }
    if (Array.isArray(value)) {
      let total = value.length;
      for (const entry of value) {
        total += retainedEntryCount(entry, seen);
      }
      return total;
    }
    let total = 0;
    for (const entry of Object.values(value)) {
      total += retainedEntryCount(entry, seen);
    }
    return total;
  }

  function uniformSessions(count: number): SyncedAgentSession[] {
    const sessions: SyncedAgentSession[] = [];
    for (let index = 0; index < count; index++) {
      sessions.push(
        session({ id: `uniform-${String(index).padStart(6, "0")}` })
      );
    }
    return sessions;
  }

  test("the usage fold retains the same entries for 10x the rows at equal cardinality", () => {
    const foldSmall = createUsageSummaryFold();
    for (const uniform of uniformSessions(200)) {
      addSessionToUsageSummaryFold(foldSmall, uniform);
    }
    const foldLarge = createUsageSummaryFold();
    for (const uniform of uniformSessions(2000)) {
      addSessionToUsageSummaryFold(foldLarge, uniform);
    }

    assert.equal(
      retainedEntryCount(foldLarge),
      retainedEntryCount(foldSmall),
      `the usage accumulator retained ${retainedEntryCount(foldLarge)} entries for 2000 rows but ${retainedEntryCount(foldSmall)} for 200 of the SAME one harness / one model — it is sized by rows, not by dimensions`
    );
    assert.equal(finishUsageSummaryFold(foldLarge).totalSessions, 2000);
    assert.equal(
      finishUsageSummaryFold(foldSmall).byHarness[0].sessionCount,
      200
    );
  });

  test("the analytics fold retains the same entries for 10x the rows at equal cardinality", () => {
    const foldSmall = createAnalyticsFold();
    for (const uniform of uniformSessions(200)) {
      addSessionToAnalyticsFold(foldSmall, uniform);
    }
    const foldLarge = createAnalyticsFold();
    for (const uniform of uniformSessions(2000)) {
      addSessionToAnalyticsFold(foldLarge, uniform);
    }

    assert.equal(
      retainedEntryCount(foldLarge),
      retainedEntryCount(foldSmall),
      `the analytics accumulator retained ${retainedEntryCount(foldLarge)} entries for 2000 rows but ${retainedEntryCount(foldSmall)} for 200 using the SAME single tool — it is sized by rows, not by dimensions`
    );
    const [tool] = finishAnalyticsFold(foldLarge).byTool;
    assert.equal(tool.sessionCount, 2000, "every row still counts once");
  });

  test("a session using one tool many times counts once for that tool", () => {
    const fold = createAnalyticsFold();
    const repeated = session({ id: "repeat-tool" });
    repeated.events = [
      {
        externalEventId: "repeat-tool-1",
        eventType: "tool_use",
        toolName: "Bash",
        createdAt: "2026-01-01T00:05:00.000Z",
      },
      {
        externalEventId: "repeat-tool-2",
        eventType: "tool_use",
        toolName: "Bash",
        createdAt: "2026-01-01T00:06:00.000Z",
      },
      {
        externalEventId: "repeat-tool-3",
        eventType: "tool_use",
        toolName: "Bash",
        createdAt: "2026-01-01T00:07:00.000Z",
      },
    ];
    addSessionToAnalyticsFold(fold, repeated);

    const [tool] = finishAnalyticsFold(fold).byTool;
    assert.equal(tool.invocationCount, 3, "every invocation is still counted");
    assert.equal(
      tool.sessionCount,
      1,
      "one session using a tool three times is ONE session for that tool"
    );
  });

  test("a session billing the same model twice counts once for that model", () => {
    const fold = createUsageSummaryFold();
    const repeated = session({ id: "repeat-model" });
    repeated.tokenUsageByModel = [
      {
        model: "gpt-test",
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 3,
        cacheWriteTokens: 4,
        estimatedCostUsd: 0.25,
      },
      {
        model: "gpt-test",
        inputTokens: 1,
        outputTokens: 2,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0.75,
      },
    ];
    addSessionToUsageSummaryFold(fold, repeated);

    const finished = finishUsageSummaryFold(fold);
    assert.ok(finished.byModel, "the desktop fold still produces byModel");
    const [model] = finished.byModel;
    assert.equal(
      model.sessionCount,
      1,
      "one session billing a model twice is ONE session for that model"
    );
    assert.equal(model.inputTokens, 11);
    assert.equal(model.outputTokens, 22);
  });

  test("the attribution cache does not outlive its hydration window", async () => {
    const overWindow = SESSION_HYDRATION_WINDOW + 137;
    const cursorRows: SessionCursorRow[] = [];
    const sessions: Record<string, SyncedAgentSession> = {};
    for (let index = 0; index < overWindow; index++) {
      const id = `match-${String(index).padStart(6, "0")}`;
      cursorRows.push(cursor(id));
      sessions[id] = session({ id, cwd: `/tmp/match/${id}` });
    }
    const base = createFakeSource({ cursorRows, sessions });
    const observedCacheSizes: number[] = [];
    const source: AgentSessionSyncSource = {
      ...base,
      async loadSyncedSessions(ids, cache, loadOptions) {
        const loaded = await base.loadSyncedSessions(ids, cache, loadOptions);
        for (const loadedSession of loaded) {
          if (loadedSession.cwd) {
            cache.attributionByCwd.set(
              loadedSession.cwd,
              loadedSession.attribution ?? null
            );
          }
        }
        observedCacheSizes.push(cache.attributionByCwd.size);
        return loaded;
      },
    };

    const usage = await getSharedAgentSessionUsage(source, { search: "match" });

    assert.equal(
      usage.totalSessions,
      overWindow,
      "the read must still see every match"
    );
    assert.ok(
      observedCacheSizes.length > 1,
      `expected the corpus to span several hydration windows, saw ${observedCacheSizes.length}`
    );
    const peak = Math.max(...observedCacheSizes);
    assert.ok(
      peak <= SESSION_HYDRATION_WINDOW,
      `the attribution cache held ${peak} entries — past the ${SESSION_HYDRATION_WINDOW}-row residency ceiling, so it is accumulating across windows for the whole read instead of being scoped to one`
    );
  });
});
