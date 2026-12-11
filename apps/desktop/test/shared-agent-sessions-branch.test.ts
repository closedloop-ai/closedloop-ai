import assert from "node:assert/strict";
import { SessionPrRelationType } from "@repo/api/src/types/session-artifact-link";
import { SessionPrLifecycleStatus } from "@repo/lib/session-trace/derivation";
import { test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";

function syncedSession(
  overrides: Partial<SyncedAgentSession> & { externalSessionId: string }
): SyncedAgentSession {
  return {
    name: `Session ${overrides.externalSessionId}`,
    status: "completed",
    harness: "claude",
    cwd: `/tmp/${overrides.externalSessionId}`,
    model: "gpt-test",
    startedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T01:00:00.000Z",
    endedAt: "2026-01-01T02:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

function fakeSource(session: SyncedAgentSession): AgentSessionSyncSource {
  return {
    listAllSessionCursorRows: () => [
      { id: session.externalSessionId, updated_at: session.updatedAt },
    ],
    listUpdatedSessionCursorRows: () => [],
    loadSyncedSessions: () => [session],
  };
}

test("list item branch is null for a read-only session even when attribution.baseBranch exists", async () => {
  const source = fakeSource(
    syncedSession({
      externalSessionId: "read-only",
      branch: null,
      attribution: {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        baseBranch: "main",
      },
    })
  );

  const list = await getSharedAgentSessions(source, { quality: "all" });
  assert.equal(list.items[0]?.id, "read-only");
  assert.equal(list.items[0]?.branch, null);
});

test("list item branch reflects the write-derived branch when present", async () => {
  const source = fakeSource(
    syncedSession({
      externalSessionId: "wrote-branch",
      branch: "feat/x",
      attribution: {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        baseBranch: "main",
      },
    })
  );

  const list = await getSharedAgentSessions(source, { quality: "all" });
  assert.equal(list.items[0]?.branch, "feat/x");
});

test("CREATED PR write is suppressed when the session has no resolved branch", async () => {
  const source = fakeSource(
    syncedSession({
      externalSessionId: "orphan-pr-write",
      branch: null,
      attribution: {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        baseBranch: "main",
      },
      prs: [
        {
          num: 4188,
          title: "orphan",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      prRefs: [
        {
          repositoryFullName: "closedloop-ai/closedloop-ai",
          prNumber: 4188,
          relationType: SessionPrRelationType.Created,
        },
      ],
    })
  );

  const list = await getSharedAgentSessions(source, { quality: "all" });
  assert.equal(list.items[0]?.id, "orphan-pr-write");
  assert.equal(list.items[0]?.branch, null);
  assert.deepEqual(list.items[0]?.prs, []);
});

test("CREATED PR write renders when the session's branch is present", async () => {
  const source = fakeSource(
    syncedSession({
      externalSessionId: "pr-write-with-branch",
      branch: "feat/fea-4188",
      attribution: {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        baseBranch: "main",
      },
      prRefs: [
        {
          repositoryFullName: "closedloop-ai/closedloop-ai",
          prNumber: 4188,
          relationType: SessionPrRelationType.Created,
        },
      ],
    })
  );

  const list = await getSharedAgentSessions(source, { quality: "all" });
  assert.equal(list.items[0]?.branch, "feat/fea-4188");
  assert.equal(list.items[0]?.prs?.length, 1);
  assert.equal(list.items[0]?.prs?.[0]?.num, 4188);
});

test("REFERENCED PR ref still renders without a resolved branch (not a write)", async () => {
  const source = fakeSource(
    syncedSession({
      externalSessionId: "referenced-pr",
      branch: null,
      attribution: {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        baseBranch: "main",
      },
      prRefs: [
        {
          repositoryFullName: "closedloop-ai/closedloop-ai",
          prNumber: 999,
          relationType: SessionPrRelationType.Referenced,
        },
      ],
    })
  );

  const list = await getSharedAgentSessions(source, { quality: "all" });
  assert.equal(list.items[0]?.branch, null);
  assert.equal(list.items[0]?.prs?.length, 1);
  assert.equal(list.items[0]?.prs?.[0]?.num, 999);
});
