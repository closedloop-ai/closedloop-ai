import assert from "node:assert/strict";
import {
  SESSION_COST_FILTER_OPTIONS,
  type SessionCostBucketId,
} from "@repo/api/src/agent-session-filters";
import { describe, test } from "vitest";
import type { SessionCursorRow } from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { SESSION_HYDRATION_WINDOW } from "../src/main/session/session-hydration-window.js";
import { getSharedAgentSessionUsage } from "../src/main/session/shared-agent-sessions-api.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

const TARGET_REPO = "closedloop-ai/target";
const OTHER_REPO = "closedloop-ai/other";

function lightweightRows(
  sessions: Record<string, SyncedAgentSession>,
  ids: readonly string[]
): SyncedAgentSession[] {
  return ids.flatMap((id) => {
    const loaded = sessions[id];
    if (!loaded) {
      return [];
    }
    const repositoryFullName = loaded.attribution?.repositoryFullName ?? null;
    return [
      {
        ...loaded,
        agents: [],
        events: [],
        attribution: repositoryFullName
          ? {
              repositoryFullName,
              worktreePath: null,
              sourceArtifactId: null,
              sourceLoopId: null,
              baseBranch: null,
            }
          : undefined,
      },
    ];
  });
}

function createLightweightUsageSource(
  sessions: Record<string, SyncedAgentSession>,
  cursorRows?: SessionCursorRow[]
) {
  const fake = createFakeSource({
    sessions,
    ...(cursorRows ? { cursorRows } : {}),
  });
  const usageLoads: string[][] = [];
  return {
    source: {
      ...fake,
      loadUsageSessions(ids: string[]): SyncedAgentSession[] {
        usageLoads.push([...ids]);
        return lightweightRows(sessions, ids);
      },
    },
    usageLoads,
    calls: fake.calls,
  };
}

function mixedRepoSessions(): Record<string, SyncedAgentSession> {
  return {
    "target-a": session({ id: "target-a", repositoryFullName: TARGET_REPO }),
    "other-b": session({ id: "other-b", repositoryFullName: OTHER_REPO }),
    "target-c": session({ id: "target-c", repositoryFullName: TARGET_REPO }),
    "unknown-d": session({ id: "unknown-d" }),
  };
}

describe("repository-filtered usage read", () => {
  test("stays on the lightweight load instead of hydrating the corpus (ISS-5626)", async () => {
    const sessions = mixedRepoSessions();
    const { source, usageLoads, calls } =
      createLightweightUsageSource(sessions);

    await getSharedAgentSessionUsage(source, { repositories: [TARGET_REPO] });

    assert.equal(
      calls.filter((call) => call.kind === "loadSyncedSessions").length,
      0,
      "a repo-filtered usage read must not fall back to the full hydrate"
    );
    assert.equal(usageLoads.length, 1, "expected one lightweight usage load");
  });

  test("scopes the id set to the selection BEFORE hydrating (ISS-5626)", async () => {
    const sessions = mixedRepoSessions();
    const { source, usageLoads, calls } =
      createLightweightUsageSource(sessions);

    await getSharedAgentSessionUsage(source, { repositories: [TARGET_REPO] });

    const scoped = calls.find(
      (call) => call.kind === "listRepositoryScopedSessionIds"
    );
    assert.ok(scoped, "the selection must be resolved pre-hydration");
    assert.deepEqual(scoped.repositories, [TARGET_REPO]);
    assert.deepEqual(usageLoads[0], ["target-a", "target-c"]);
  });

  test("covers the same sessions as the fully-hydrated path (ISS-5626)", async () => {
    const sessions = mixedRepoSessions();
    const requests = [
      { repositories: [TARGET_REPO] },
      { repositories: [TARGET_REPO, OTHER_REPO] },
      { repositories: [TARGET_REPO], harness: "claude" },
      { repositories: ["closedloop-ai/nonexistent"] },
    ];

    for (const request of requests) {
      const reference = await getSharedAgentSessionUsage(
        createFakeSource({ sessions }),
        request
      );
      const { source } = createLightweightUsageSource(sessions);
      const lightweight = await getSharedAgentSessionUsage(source, request);

      assert.deepEqual(
        lightweight,
        reference,
        `usage mismatch for ${JSON.stringify(request)}`
      );
    }
    const selected = await getSharedAgentSessionUsage(
      createFakeSource({ sessions }),
      { repositories: [TARGET_REPO] }
    );
    assert.equal(selected.totalSessions, 2);
  });

  test("still narrows on a source that cannot resolve repositories pre-hydration (ISS-5626)", async () => {
    const sessions = mixedRepoSessions();
    const reference = await getSharedAgentSessionUsage(
      createFakeSource({ sessions }),
      { repositories: [TARGET_REPO] }
    );
    const { source, usageLoads } = createLightweightUsageSource(sessions);
    Reflect.deleteProperty(source, "listRepositoryScopedSessionIds");

    const lightweight = await getSharedAgentSessionUsage(source, {
      repositories: [TARGET_REPO],
    });

    assert.equal(usageLoads[0]?.length, 4, "the whole corpus is loaded here");
    assert.deepEqual(lightweight, reference);
    assert.equal(lightweight.totalSessions, 2);
  });

  test("walks an over-window repo in bounded windows without dropping its tail (ISS-6895)", async () => {
    const matchedSessions = SESSION_HYDRATION_WINDOW + 50;
    const sessions: Record<string, SyncedAgentSession> = {};
    const cursorRows: SessionCursorRow[] = [];
    for (let index = 0; index < matchedSessions; index++) {
      const id = `over-${String(index).padStart(6, "0")}`;
      sessions[id] = session({ id, repositoryFullName: TARGET_REPO });
      cursorRows.push(cursor(id));
    }
    const { source, usageLoads } = createLightweightUsageSource(
      sessions,
      cursorRows
    );

    const usage = await getSharedAgentSessionUsage(source, {
      repositories: [TARGET_REPO],
    });

    for (const ids of usageLoads) {
      assert.ok(
        ids.length <= SESSION_HYDRATION_WINDOW,
        `a lightweight load carried ${ids.length} ids, above the ${SESSION_HYDRATION_WINDOW} residency ceiling`
      );
    }
    assert.equal(
      new Set(usageLoads.flat()).size,
      matchedSessions,
      "every repo-matched session must be folded across the windows"
    );
    assert.equal(
      usage.totalSessions,
      matchedSessions,
      "the repo-filtered usage total must cover the repo's whole population"
    );
  });
});

const UNDER_ONE_DOLLAR: SessionCostBucketId = "under_1";

function toolOnlySubscriptionSession(
  id: string,
  repositoryFullName: string
): SyncedAgentSession {
  return {
    ...session({ id, repositoryFullName, billingMode: "subscription_unknown" }),
    tokenUsageByModel: [],
  };
}

function pricedSession(
  id: string,
  repositoryFullName: string,
  estimatedCostUsd: number
): SyncedAgentSession {
  return {
    ...session({ id, repositoryFullName, billingMode: "api" }),
    tokenUsageByModel: [
      {
        model: "gpt-test",
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 3,
        cacheWriteTokens: 4,
        estimatedCostUsd,
      },
    ],
  };
}

describe("repository + cost-bucket usage read", () => {
  test("keeps a tool-only subscription session in the ≤ $1 bucket (ISS-6416)", async () => {
    const sessions: Record<string, SyncedAgentSession> = {
      "target-tool-only": toolOnlySubscriptionSession(
        "target-tool-only",
        TARGET_REPO
      ),
      "target-expensive": pricedSession("target-expensive", TARGET_REPO, 25),
      "other-tool-only": toolOnlySubscriptionSession(
        "other-tool-only",
        OTHER_REPO
      ),
    };
    const request = {
      repositories: [TARGET_REPO],
      costBuckets: [UNDER_ONE_DOLLAR],
    };

    const reference = await getSharedAgentSessionUsage(
      createFakeSource({ sessions }),
      request
    );
    assert.equal(
      reference.totalSessions,
      1,
      "both facets must narrow, or the parity assertion below is vacuous"
    );
    assert.equal(reference.totalInputTokens, 0, "the priced row must be out");
    assert.equal(reference.totalEstimatedCost, 0);

    const { source, usageLoads } = createLightweightUsageSource(sessions);
    const lightweight = await getSharedAgentSessionUsage(source, request);

    assert.deepEqual(lightweight, reference);
    assert.equal(usageLoads.length, 0, "the cost predicate needs the events");
  });

  test("refuses the lightweight load for a cost bucket with no repo selected (ISS-6416)", async () => {
    const sessions: Record<string, SyncedAgentSession> = {
      "target-tool-only": toolOnlySubscriptionSession(
        "target-tool-only",
        TARGET_REPO
      ),
      "target-expensive": pricedSession("target-expensive", TARGET_REPO, 25),
      "other-tool-only": toolOnlySubscriptionSession(
        "other-tool-only",
        OTHER_REPO
      ),
    };
    const request = { costBuckets: [UNDER_ONE_DOLLAR] };

    const reference = await getSharedAgentSessionUsage(
      createFakeSource({ sessions }),
      request
    );
    assert.equal(reference.totalSessions, 2);
    assert.equal(reference.totalInputTokens, 0);

    const { source, usageLoads } = createLightweightUsageSource(sessions);
    const lightweight = await getSharedAgentSessionUsage(source, request);

    assert.deepEqual(lightweight, reference);
    assert.equal(usageLoads.length, 0, "the cost predicate needs the events");
  });

  test("keeps the lightweight load for an EXHAUSTIVE cost selection (ISS-4481)", async () => {
    const sessions = mixedRepoSessions();
    const request = {
      costBuckets: SESSION_COST_FILTER_OPTIONS.map((option) => option.id),
    };

    const reference = await getSharedAgentSessionUsage(
      createFakeSource({ sessions }),
      request
    );
    assert.equal(reference.totalSessions, 4, "an exhaustive filter drops none");

    const { source, usageLoads } = createLightweightUsageSource(sessions);
    const lightweight = await getSharedAgentSessionUsage(source, request);

    assert.deepEqual(lightweight, reference);
    assert.equal(usageLoads.length, 1, "expected one lightweight usage load");
  });
});
