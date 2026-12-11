import assert from "node:assert/strict";
import { buildUserColor } from "@repo/api/src/agent-session-user-color";
import type { TurnItem } from "@repo/api/src/types/agent-session";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { SessionPrRelationType } from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SessionPrLifecycleStatus } from "@repo/lib/session-trace/derivation";
import { describe, test } from "vitest";
import type { SessionCursorRow } from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  ensureOrgDirectory,
  resetOrgDirectoryCacheForTest,
} from "../src/main/session/org-directory-cache.js";
import { SESSION_HYDRATION_WINDOW } from "../src/main/session/session-hydration-window.js";
import { getSharedAgentSessionDetail } from "../src/main/session/shared-agent-session-detail-read.js";
import {
  getSharedAgentSessionAnalytics,
  getSharedAgentSessions,
  getSharedAgentSessionsByIds,
  getSharedAgentSessionUsage,
} from "../src/main/session/shared-agent-sessions-api.js";
import { getSharedAgentSessionsPageData } from "../src/main/session/shared-agent-sessions-page-data.js";
import {
  SESSIONS_SURFACE_DATE_WINDOW_FIELD,
  SessionDateWindowField,
} from "../src/shared/session-date-window-contract.js";
import { DESKTOP_LOCAL_SESSION_AUTHOR_LABEL } from "../src/shared/shared-agent-sessions-contract.js";
import { toolRows, turnRowAttribution } from "./helpers/turn-item-rows.js";
import {
  createFakeSource,
  cursor,
  defaultSessions,
  emptyLocalSessionsPage,
  session,
  usageAggregate,
} from "./shared-agent-sessions-test-helpers.js";

const CURSOR_FAILED_PATTERN = /cursor failed/;
const LOAD_FAILED_PATTERN = /load failed/;
const HSL_COLOR_PATTERN = /^hsl\(\d{1,3} 65% 45%\)$/;

describe("shared agent sessions API mapper", () => {
  test("no-ID list reads enumerate cursors, allocate a per-call cache, reassemble order, filter, and paginate", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("stale"),
        cursor("session-b"),
        cursor("session-a"),
        cursor("session-c"),
      ],
      loadOrder: ["session-c", "session-a", "session-b"],
    });

    const response = await getSharedAgentSessions(source, {
      status: "completed",
      limit: 1,
      offset: 1,
      sortBy: "cost",
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listAllSessionCursorRows", "loadSyncedSessions", "loadSyncedSessions"]
    );
    assert.deepEqual(source.calls[1]?.ids, [
      "stale",
      "session-b",
      "session-a",
      "session-c",
    ]);
    assert.deepEqual(source.calls[2]?.ids, ["session-c"]);
    assert.ok(source.calls[1]?.cache?.attributionByCwd instanceof Map);
    assert.ok(source.calls[1]?.cache?.repoFullNameByPath instanceof Map);
    assert.equal(response.total, 2);
    assert.deepEqual(
      response.items.map((item) => item.id),
      ["session-c"]
    );
    assert.equal(response.viewerScope, "self");
  });

  test("default last-activity sorted list reads hydrate only the requested cursor page", async () => {
    const cursorRows = [
      cursor("session-a", "2026-01-03T00:00:00.000Z"),
      cursor("session-b", "2026-01-02T00:00:00.000Z"),
      cursor("session-c", "2026-01-01T00:00:00.000Z"),
      cursor("session-d", "2025-12-31T00:00:00.000Z"),
    ];
    const source = createFakeSource({
      cursorRows,
      sessions: {
        ...defaultSessions(),
        "session-d": session({ id: "session-d" }),
      },
    });

    const response = await getSharedAgentSessions(source, {
      quality: "all",
      limit: 2,
      offset: 1,
      sortBy: "lastActivity",
      sortDir: "desc",
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listSessionCursorPage", "loadSyncedSessions"]
    );
    assert.deepEqual(source.calls[0]?.cursorPageRequest, {
      limit: 2,
      offset: 1,
      sortBy: "lastActivity",
      sortDir: "desc",
    });
    assert.deepEqual(source.calls[1]?.ids, ["session-b", "session-c"]);
    assert.equal(response.total, 4);
    assert.deepEqual(
      response.items.map((item) => item.id),
      ["session-b", "session-c"]
    );
  });

  test("date and search filtered sorted lists page matching IDs before hydration", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("old-match", "2026-06-23T00:00:00.000Z"),
        cursor("recent-mismatch", "2026-06-20T00:00:00.000Z"),
        cursor("recent-match", "2026-06-21T00:00:00.000Z"),
      ],
      sessions: {
        "old-match": session({
          id: "old-match",
          branch: "fea-2161",
          startedAt: "2026-06-17T00:00:00.000Z",
          lastActivityAt: "2026-06-23T00:00:00.000Z",
        }),
        "recent-mismatch": session({
          id: "recent-mismatch",
          branch: "fea-9999",
          startedAt: "2026-06-20T00:00:00.000Z",
          lastActivityAt: "2026-06-20T00:00:00.000Z",
        }),
        "recent-match": session({
          id: "recent-match",
          branch: "fea-2161",
          startedAt: "2026-06-21T00:00:00.000Z",
          lastActivityAt: "2026-06-21T00:00:00.000Z",
        }),
      },
    });

    const response = await getSharedAgentSessions(source, {
      quality: "all",
      limit: 25,
      offset: 0,
      search: "fea-2161",
      sortBy: "lastActivity",
      sortDir: "desc",
      startDate: "2026-06-18T00:00:00.000Z",
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listSessionCursorPage", "loadSyncedSessions"]
    );
    assert.deepEqual(source.calls[1]?.ids, ["old-match", "recent-match"]);
    assert.equal(response.total, 2);
    assert.deepEqual(
      response.items.map((item) => item.id),
      ["old-match", "recent-match"]
    );
  });

  test("completedAfter counts a session started-before-but-completed-after; excludes completed-before and still-running", async () => {
    const boundary = "2026-06-15T00:00:00.000Z";
    const sessions: Record<string, SyncedAgentSession> = {
      "long-running-completed-after": session({
        id: "long-running-completed-after",
        status: "completed",
        awaitingInputSince: null,
        startedAt: "2026-06-01T00:00:00.000Z",
        endedAt: "2026-06-20T00:00:00.000Z",
      }),
      "completed-before": session({
        id: "completed-before",
        status: "completed",
        awaitingInputSince: null,
        startedAt: "2026-06-02T00:00:00.000Z",
        endedAt: "2026-06-10T00:00:00.000Z",
      }),
      "still-running": session({
        id: "still-running",
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: null,
        startedAt: "2026-06-18T00:00:00.000Z",
        endedAt: null,
      }),
    };
    const source = createFakeSource({
      cursorRows: [
        cursor("long-running-completed-after"),
        cursor("completed-before"),
        cursor("still-running"),
      ],
      sessions,
    });

    const response = await getSharedAgentSessions(source, {
      statuses: ["completed"],
      completedAfter: boundary,
      quality: "all",
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listAllSessionCursorRows", "loadSyncedSessions", "loadSyncedSessions"]
    );
    assert.equal(response.total, 1);
    assert.deepEqual(
      response.items.map((item) => item.id),
      ["long-running-completed-after"]
    );
  });

  test("inactive status filter matches inactive rows only — not active, error, or the retired spellings", async () => {
    const sessions = {
      "legacy-completed": session({
        id: "legacy-completed",
        status: "completed",
        awaitingInputSince: null,
        endedAt: "2026-06-20T00:00:00.000Z",
      }),
      "legacy-abandoned": session({
        id: "legacy-abandoned",
        status: "abandoned",
        awaitingInputSince: null,
        endedAt: "2026-06-20T00:00:00.000Z",
      }),
      "migrated-inactive": session({
        id: "migrated-inactive",
        status: SESSION_STATUS.INACTIVE,
        awaitingInputSince: null,
        endedAt: "2026-06-20T00:00:00.000Z",
      }),
      "live-active": session({
        id: "live-active",
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: null,
        endedAt: null,
      }),
      "ended-error": session({
        id: "ended-error",
        status: SESSION_STATUS.ERROR,
        awaitingInputSince: null,
        endedAt: "2026-06-20T00:00:00.000Z",
      }),
    };
    const source = createFakeSource({
      cursorRows: [
        cursor("legacy-completed"),
        cursor("legacy-abandoned"),
        cursor("migrated-inactive"),
        cursor("live-active"),
        cursor("ended-error"),
      ],
      sessions,
    });

    const response = await getSharedAgentSessions(source, {
      statuses: [SESSION_STATUS.INACTIVE],
    });

    assert.deepEqual(response.items.map((item) => item.id).sort(), [
      "migrated-inactive",
    ]);
  });

  test("explicit-ID reads de-duplicate caller order and skip cursor enumeration", async () => {
    const explicitIds = [
      "session-a",
      "session-c",
      "session-a",
      "",
      "session-b",
      ...Array.from({ length: 105 }, (_, index) => `extra-${index}`),
    ];
    const source = createFakeSource({
      loadOrder: ["session-c", "session-a"],
    });

    const response = await getSharedAgentSessions(source, {
      ids: explicitIds,
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["loadSyncedSessions", "loadSyncedSessions"]
    );
    assert.equal(source.calls[0]?.ids?.length, 100);
    assert.deepEqual(source.calls[0]?.ids, [
      "session-a",
      "session-c",
      "session-b",
      ...Array.from({ length: 97 }, (_, index) => `extra-${index}`),
    ]);
    assert.deepEqual(
      response.items.map((item) => item.id),
      ["session-a", "session-c"]
    );
  });

  test("malformed explicit IDs fail closed before source reads", async () => {
    const stringIdsSource = createFakeSource();
    const stringIdsResponse = await getSharedAgentSessions(stringIdsSource, {
      ids: "abc",
    } as never);
    assert.deepEqual(stringIdsResponse, emptyLocalSessionsPage());
    assert.deepEqual(stringIdsSource.calls, []);
  });

  test("detail reads preserve repeated exec_command payloads through local projection", async () => {
    const source = createFakeSource({
      sessions: {
        ...defaultSessions(),
        "session-commands": session({
          id: "session-commands",
          harness: "codex",
          events: [
            {
              externalEventId: "command-a",
              eventType: "PostToolUse",
              toolName: "exec_command",
              summary: null,
              data: { command: "pnpm -C apps/desktop test" },
              createdAt: "2026-01-01T00:05:00.000Z",
            },
            {
              externalEventId: "command-b",
              eventType: "PostToolUse",
              toolName: "exec_command",
              summary: null,
              data: {
                executable: "git",
                arguments: ["diff", "--stat"],
              },
              createdAt: "2026-01-01T00:06:00.000Z",
            },
          ],
        }),
      },
    });

    const detail = await getSharedAgentSessionDetail(
      source,
      "session-commands"
    );

    assert.deepEqual(
      toolRows(detail?.turnItems).map((tool) => [tool.label, tool.detail]),
      [
        ["exec_command", "pnpm -C apps/desktop test"],
        ["exec_command", "git diff --stat"],
      ]
    );
    assert.deepEqual(
      detail?.events?.map((event) => event.data),
      [
        { command: "pnpm -C apps/desktop test" },
        { executable: "git", arguments: ["diff", "--stat"] },
      ]
    );
  });

  test("projection uses loaded payload fields, pinned defaults, detail data, and derived totals", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a", "1999-01-01T00:00:00.000Z")],
      sessions: {
        "session-a": session({
          id: "session-a",
          status: "failed",
          updatedAt: "2026-01-02T00:00:00.000Z",
          attribution: {
            repositoryFullName: "closedloop-ai/closedloop-ai",
            worktreePath: "repo",
            sourceArtifactId: "FEA-1704",
            sourceLoopId: "loop-1",
            baseBranch: "main",
          },
        }),
      },
    });

    const list = await getSharedAgentSessions(source);
    const item = list.items[0];
    assert.equal(item?.id, "session-a");
    assert.equal(item?.slug, null);
    assert.equal(item?.sourceArtifactId, null);
    assert.equal(item?.baseBranch, null);
    assert.equal(Object.hasOwn(item ?? {}, "sourceArtifact"), false);
    assert.equal(item?.user, null);
    assert.equal(Object.hasOwn(item ?? {}, "project"), false);
    assert.equal(item?.computeTarget.id, "local-desktop");
    assert.equal(item?.computeTarget.isOnline, true);
    assert.equal(item?.updatedAt.toISOString(), "2026-01-02T00:00:00.000Z");
    assert.equal(
      item?.computeTarget.lastSeenAt.toISOString(),
      "2026-01-02T00:00:00.000Z"
    );
    assert.equal(item?.repositoryFullName, "closedloop-ai/closedloop-ai");
    assert.equal(item?.inputTokens, 10);
    assert.equal(item?.outputTokens, 20);
    assert.equal(item?.cacheReadTokens, 3);
    assert.equal(item?.cacheWriteTokens, 4);
    assert.equal(item?.estimatedCost, 0.25);
    assert.equal(item?.agentCount, 2);
    assert.equal(item?.toolUseCount, 1);
    assert.equal(item?.errorCount, 1);

    const detail = await getSharedAgentSessionDetail(source, "session-a");
    assert.equal(detail?.metadata?.kind, "fixture");
    assert.equal(detail?.tokenUsageByModel.length, 1);
    assert.equal(detail?.sourceArtifactId, null);
    assert.equal(detail?.agents[0]?.task, "private task");
    assert.equal(detail?.events[0]?.summary, null);
    assert.deepEqual(detail?.events[0]?.data, {
      filePath: "src/visible.ts",
      command: "cat secret.txt",
      stdout: "secret",
      stderr: "secret",
      nested: { visible: "yes", content: "secret" },
    });
    const firstTool = toolRows(detail?.turnItems)[0];
    assert.equal(firstTool?.label, "Bash");
    assert.equal(firstTool?.detail, "src/visible.ts · cat secret.txt");
    const subagentTurn = detail?.turnItems?.find(
      (item) => item.type === "subagent"
    );
    assert.equal(subagentTurn?.type, "subagent");
    if (subagentTurn?.type === "subagent") {
      assert.equal(subagentTurn.sub, "Reviewer");
      assert.equal(subagentTurn.subagentType, "reviewer");
      assert.equal(subagentTurn.status, "failed");
      assert.equal(subagentTurn.model, "gpt-test");
      assert.equal(subagentTurn.duration, "1h 30m");
      assert.equal(subagentTurn.tokens, null);
      assert.equal(subagentTurn.cost, null);
      assert.deepEqual(subagentTurn.body, [
        {
          kind: "event",
          text: "agent_error",
          t: "2026-01-01T00:06:00.000Z",
          err: true,
        },
        {
          kind: "status",
          text: "failed",
          t: "2026-01-01T01:30:00.000Z",
          err: true,
        },
      ]);
    }
  });

  test("PRD-536 E6: cloudSyncState is `pending` for ids in the outbox set, `synced` otherwise", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("session-a"),
        cursor("session-b"),
        cursor("session-c"),
      ],
      pendingOutboxIds: ["session-b"],
    });

    const response = await getSharedAgentSessions(
      source,
      { quality: "all" },
      { computeTargetId: "target-123" }
    );

    const outboxCall = source.calls.find(
      (call) => call.kind === "loadPendingOutboxIds"
    );
    assert.equal(outboxCall?.sourceKey, "agent_sessions:target-123");

    const byId = new Map(response.items.map((item) => [item.id, item]));
    assert.equal(byId.get("session-b")?.cloudSyncState, "pending");
    assert.equal(byId.get("session-a")?.cloudSyncState, "synced");
    assert.equal(byId.get("session-c")?.cloudSyncState, "synced");
  });

  test("ISS-9004: no compute target → outbox never read → no row claims `synced`", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      pendingOutboxIds: ["session-b"],
    });

    const response = await getSharedAgentSessions(source, { quality: "all" });

    assert.equal(
      source.calls.some((call) => call.kind === "loadPendingOutboxIds"),
      false
    );
    for (const item of response.items) {
      assert.equal(item.cloudSyncState, undefined);
    }
  });

  test("detail omits transcripts when no local resolver is supplied (default)", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a", "1999-01-01T00:00:00.000Z")],
      sessions: { "session-a": session({ id: "session-a" }) },
    });
    const detail = await getSharedAgentSessionDetail(source, "session-a");
    assert.equal(detail?.transcripts, undefined);
  });

  test("detail surfaces the local transcript summary when the resolver finds an on-disk copy (#2977 gating fix)", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a", "1999-01-01T00:00:00.000Z")],
      sessions: { "session-a": session({ id: "session-a" }) },
    });
    const seen: string[] = [];
    const detail = await getSharedAgentSessionDetail(source, "session-a", {
      resolveLocalTranscripts: (externalSessionId) => {
        seen.push(externalSessionId);
        return Promise.resolve([
          {
            fileKey: "main",
            availability: TranscriptAvailability.Available,
            uploadedAt: null,
            permanentFailureReason: null,
          },
        ]);
      },
    });
    assert.deepEqual(seen, ["session-a"]);
    assert.deepEqual(detail?.transcripts, [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: null,
        permanentFailureReason: null,
      },
    ]);
  });

  test("detail omits transcripts when the local resolver finds nothing or throws", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a", "1999-01-01T00:00:00.000Z")],
      sessions: { "session-a": session({ id: "session-a" }) },
    });
    const emptyDetail = await getSharedAgentSessionDetail(source, "session-a", {
      resolveLocalTranscripts: () => Promise.resolve(null),
    });
    assert.equal(emptyDetail?.transcripts, undefined);

    const throwingDetail = await getSharedAgentSessionDetail(
      source,
      "session-a",
      {
        resolveLocalTranscripts: () =>
          Promise.reject(new Error("discovery failed")),
      }
    );
    assert.equal(throwingDetail?.transcripts, undefined);
    assert.equal(throwingDetail?.id, "session-a");
  });

  test("detail preserves local field ownership and uses the desktop author fallback", async () => {
    const localSession = {
      ...session({
        id: "session-local-detail",
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: "2026-01-01T01:30:00.000Z",
        endedAt: null,
        attribution: {
          repositoryFullName: "closedloop-ai/closedloop-ai",
          worktreePath: "/worktrees/fea-1943",
          sourceArtifactId: "FEA-1943",
          sourceLoopId: "loop-local",
          baseBranch: "main",
        },
        metadata: {
          kind: "fixture",
          messages: [
            {
              role: "human",
              timestamp: "2026-01-01T00:00:00.000Z",
              text: "Review local session details.",
            },
          ],
        },
      }),
      userId: "legacy-local-user",
      branch: "feat/fea-1943-session-details-local-data",
      prs: [
        {
          num: 42,
          status: SessionPrLifecycleStatus.Merged,
          title: "Complete local details",
        },
        {
          num: 43,
          status: SessionPrLifecycleStatus.Open,
          title: "Follow-up trace polish",
        },
      ],
      wallClock: "2h",
      activeAgent: "1h 40m",
      waitingUser: "20m",
      linesAdded: 120,
      linesRemoved: 12,
      filesChanged: 4,
      turns: 8,
      steeringEpisodes: 1,
      autonomy: 82,
    } satisfies SyncedAgentSession;
    const source = createFakeSource({
      cursorRows: [cursor("session-local-detail")],
      sessions: {
        "session-local-detail": localSession,
      },
    });

    const detail = await getSharedAgentSessionDetail(
      source,
      "session-local-detail"
    );

    assert.equal(detail?.id, "session-local-detail");
    assert.equal(detail?.name, "Session session-local-detail");
    assert.equal(detail?.status, SESSION_STATUS.ACTIVE);
    assert.equal(detail?.user, null);
    assert.equal(Object.hasOwn(detail ?? {}, "project"), false);
    assert.equal(Object.hasOwn(detail ?? {}, "sourceArtifact"), false);
    assert.equal(detail?.userColor, null);
    assert.equal(detail?.harness, "claude");
    assert.equal(detail?.model, "gpt-test");
    assert.equal(detail?.primaryModel, "gpt-test");
    assert.equal(detail?.repositoryFullName, "closedloop-ai/closedloop-ai");
    assert.equal(detail?.repo, "closedloop-ai/closedloop-ai");
    assert.equal(detail?.worktreePath, "/worktrees/fea-1943");
    assert.equal(detail?.branch, "feat/fea-1943-session-details-local-data");
    assert.equal(detail?.sourceArtifactId, null);
    assert.equal(detail?.sourceLoopId, null);
    assert.equal(detail?.prs?.length, 2);
    assert.equal(detail?.prsMerged, 1);
    assert.equal(detail?.linesAdded, 120);
    assert.equal(detail?.linesRemoved, 12);
    assert.equal(detail?.filesChanged, 4);
    assert.equal(detail?.wallClock, "2h");
    assert.equal(detail?.activeAgent, "1h 40m");
    assert.equal(detail?.waitingUser, "20m");
    assert.equal(detail?.cost, "$0.25");
    assert.equal(detail?.tokensIn, 10);
    assert.equal(detail?.tokensOut, 20);
    assert.equal(detail?.cache, 3);
    assert.equal(detail?.cacheWrite, 4);
    assert.equal(detail?.turns, 8);
    assert.equal(detail?.toolCallsTotal, 1);
    assert.equal(detail?.steeringEpisodes, 1);
    assert.equal(detail?.autonomy, 82);

    const promptTurn = detail?.turnItems?.find(
      (item) => item.type === "prompt"
    );
    assert.equal(promptTurn?.type, "prompt");
    if (promptTurn?.type === "prompt") {
      assert.equal(promptTurn.actor.name, DESKTOP_LOCAL_SESSION_AUTHOR_LABEL);
    }
  });

  test("abandoned session with or without a merged PR now reads Active, not Unknown (ISS-10364)", async () => {
    const withPr = {
      ...session({
        id: "session-abandoned-pr",
        status: "abandoned",
        awaitingInputSince: null,
        endedAt: "2026-07-20T02:10:11.000Z",
      }),
      prs: [
        {
          num: 3105,
          status: SessionPrLifecycleStatus.Merged,
          title: "Shipped before going idle",
        },
      ],
    } satisfies SyncedAgentSession;
    const withoutPr = {
      ...session({
        id: "session-abandoned-no-pr",
        status: "abandoned",
        awaitingInputSince: null,
        endedAt: "2026-07-20T02:10:11.000Z",
      }),
      prs: [],
    } satisfies SyncedAgentSession;

    const source = createFakeSource({
      cursorRows: [
        cursor("session-abandoned-pr"),
        cursor("session-abandoned-no-pr"),
      ],
      sessions: {
        "session-abandoned-pr": withPr,
        "session-abandoned-no-pr": withoutPr,
      },
    });

    const shippedDetail = await getSharedAgentSessionDetail(
      source,
      "session-abandoned-pr"
    );
    assert.equal(shippedDetail?.status, SESSION_STATUS.ACTIVE);
    assert.equal(shippedDetail?.prsMerged, 1);

    const blockedDetail = await getSharedAgentSessionDetail(
      source,
      "session-abandoned-no-pr"
    );
    assert.equal(blockedDetail?.status, SESSION_STATUS.ACTIVE);
    assert.equal(blockedDetail?.prsMerged, 0);
  });

  test("errored session reads as Error, not Blocked", async () => {
    const errored = {
      ...session({
        id: "session-errored",
        status: SESSION_STATUS.ERROR,
        awaitingInputSince: null,
        endedAt: "2026-07-20T02:10:11.000Z",
      }),
      prs: [],
    } satisfies SyncedAgentSession;

    const source = createFakeSource({
      cursorRows: [cursor("session-errored")],
      sessions: {
        "session-errored": errored,
      },
    });

    const erroredDetail = await getSharedAgentSessionDetail(
      source,
      "session-errored"
    );
    assert.equal(erroredDetail?.status, SESSION_STATUS.ERROR);
  });

  test("detail projects locally stored metadata messages into trace turns", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-with-messages")],
      sessions: {
        "session-with-messages": session({
          id: "session-with-messages",
          metadata: {
            kind: "fixture",
            messages: [
              {
                role: "human",
                timestamp: "2026-01-01T00:00:00.000Z",
                text: "Please inspect the failing test.",
              },
              {
                role: "assistant",
                timestamp: "2026-01-01T00:01:00.000Z",
                text: "I found the failing assertion.",
                model: "gpt-test",
              },
              {
                role: "human",
                timestamp: "2026-01-01T00:02:00.000Z",
              },
            ],
          },
        }),
      },
    });

    const detail = await getSharedAgentSessionDetail(
      source,
      "session-with-messages"
    );

    assert.deepEqual(
      detail?.turnItems
        ?.filter(
          (item) =>
            item.type === "prompt" ||
            item.type === "say" ||
            item.type === "tools"
        )
        .slice(0, 4)
        .map((item) => [
          turnItemPreviewText(item),
          ...turnRowAttribution(item),
        ]),
      [
        [
          "Please inspect the failing test.",
          "prompt",
          DESKTOP_LOCAL_SESSION_AUTHOR_LABEL,
        ],
        ["I found the failing assertion.", "say", "gpt-test"],
        ["", "prompt", DESKTOP_LOCAL_SESSION_AUTHOR_LABEL],
        [
          "Ran 1 tool · 1 bash",
          "tools",
          "Bash",
          "src/visible.ts · cat secret.txt",
        ],
      ]
    );
  });

  test("free-text search filters by session name, repo, and branch", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("payments-api"),
        cursor("billing-ui"),
        cursor("hotfix-session"),
      ],
      sessions: {
        "payments-api": session({
          id: "payments-api",
          repositoryFullName: "acme/payments",
        }),
        "billing-ui": session({
          id: "billing-ui",
          repositoryFullName: "acme/billing",
        }),
        "hotfix-session": session({
          id: "hotfix-session",
          repositoryFullName: "acme/web",
          attribution: {
            repositoryFullName: "acme/web",
            worktreePath: "repo",
            sourceArtifactId: null,
            sourceLoopId: null,
            baseBranch: "release/hotfix-2026",
          },
        }),
      },
    });

    const byRepo = await getSharedAgentSessions(source, { search: "payments" });
    assert.deepEqual(
      byRepo.items.map((item) => item.id),
      ["payments-api"]
    );

    const byBranch = await getSharedAgentSessions(source, {
      search: "hotfix-2026",
    });
    assert.deepEqual(byBranch.items, []);

    const byName = await getSharedAgentSessions(source, {
      search: "billing-ui",
    });
    assert.deepEqual(
      byName.items.map((item) => item.id),
      ["billing-ui"]
    );

    const noMatch = await getSharedAgentSessions(source, {
      search: "zzz-none",
    });
    assert.equal(noMatch.items.length, 0);
    assert.equal(noMatch.total, 0);
  });

  test("user filters apply to desktop list, usage, and analytics with null-owner rows excluded", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("alex-1"),
        cursor("perrin-1"),
        cursor("alex-2"),
        cursor("legacy-null-owner"),
      ],
      sessions: {
        "alex-1": session({ id: "alex-1", userId: "user-alex" }),
        "alex-2": session({
          id: "alex-2",
          userId: "user-alex",
          harness: "codex",
        }),
        "perrin-1": session({ id: "perrin-1", userId: "user-perrin" }),
        "legacy-null-owner": session({ id: "legacy-null-owner" }),
      },
    });

    const list = await getSharedAgentSessions(source, {
      userId: "user-alex",
    });
    assert.equal(list.total, 2);
    assert.deepEqual(
      list.items.map((item) => item.id),
      ["alex-1", "alex-2"]
    );

    const usage = await getSharedAgentSessionUsage(source, {
      userId: "user-alex",
    });
    assert.equal(usage.totalSessions, 2);
    assert.deepEqual(
      usage.byHarness.map((row) => [row.harness, row.sessionCount]),
      [
        ["claude", 1],
        ["codex", 1],
      ]
    );

    const analytics = await getSharedAgentSessionAnalytics(source, {
      userId: "user-alex",
    });
    assert.deepEqual(
      analytics.byTool.map((row) => [row.toolName, row.sessionCount]),
      [["Bash", 2]]
    );

    const noOwnerMatch = await getSharedAgentSessions(source, {
      userId: "legacy-null-owner",
    });
    assert.equal(noOwnerMatch.total, 0);
  });

  test("user-column sort orders by resolved owner email, matching the cloud (unattributed rows cluster)", async () => {
    resetOrgDirectoryCacheForTest();
    const okUsers = (() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            data: [
              {
                id: "user-alex",
                email: "alex@example.com",
                firstName: "Alex",
                lastName: "A",
                avatarUrl: null,
              },
              {
                id: "user-perrin",
                email: "perrin@example.com",
                firstName: "Perrin",
                lastName: "P",
                avatarUrl: null,
              },
              {
                id: "user-zara",
                email: "zara@example.com",
                firstName: "Zara",
                lastName: "Z",
                avatarUrl: null,
              },
            ],
          }),
          { status: 200 }
        )
      )) as unknown as typeof fetch;
    await ensureOrgDirectory(
      {
        getApiOrigin: () => "https://api.test",
        getApiKey: () => "sk_live_test",
        fetchImpl: okUsers,
      },
      1000
    );

    const source = createFakeSource({
      cursorRows: [
        cursor("s-perrin"),
        cursor("s-null"),
        cursor("s-zara"),
        cursor("s-alex"),
      ],
      sessions: {
        "s-alex": session({ id: "s-alex", userId: "user-alex" }),
        "s-perrin": session({ id: "s-perrin", userId: "user-perrin" }),
        "s-zara": session({ id: "s-zara", userId: "user-zara" }),
        "s-null": session({ id: "s-null" }),
      },
    });

    const asc = await getSharedAgentSessions(source, {
      sortBy: "user",
      sortDir: "asc",
    });
    assert.deepEqual(
      asc.items.map((item) => item.id),
      ["s-alex", "s-perrin", "s-zara", "s-null"]
    );

    const desc = await getSharedAgentSessions(source, {
      sortBy: "user",
      sortDir: "desc",
    });
    assert.deepEqual(
      desc.items.map((item) => item.id),
      ["s-zara", "s-perrin", "s-alex", "s-null"]
    );

    resetOrgDirectoryCacheForTest();
  });

  test("user-column sort degrades to a stable no-op when the org directory is cold", async () => {
    resetOrgDirectoryCacheForTest();
    const source = createFakeSource({
      cursorRows: [cursor("s-perrin"), cursor("s-alex"), cursor("s-zara")],
      sessions: {
        "s-alex": session({ id: "s-alex", userId: "user-alex" }),
        "s-perrin": session({ id: "s-perrin", userId: "user-perrin" }),
        "s-zara": session({ id: "s-zara", userId: "user-zara" }),
      },
    });

    const asc = await getSharedAgentSessions(source, {
      sortBy: "user",
      sortDir: "asc",
    });
    assert.deepEqual(
      asc.items.map((item) => item.id),
      ["s-perrin", "s-alex", "s-zara"]
    );
  });

  test("userIds filters multiple desktop owners when no scoped userId narrows it", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("alex-1"),
        cursor("perrin-1"),
        cursor("casey-1"),
        cursor("legacy-null-owner"),
      ],
      sessions: {
        "alex-1": session({ id: "alex-1", userId: "user-alex" }),
        "perrin-1": session({ id: "perrin-1", userId: "user-perrin" }),
        "casey-1": session({ id: "casey-1", userId: "user-casey" }),
        "legacy-null-owner": session({ id: "legacy-null-owner" }),
      },
    });

    const list = await getSharedAgentSessions(source, {
      userIds: ["user-alex", "user-perrin"],
    });
    assert.equal(list.total, 2);
    assert.deepEqual(
      list.items.map((item) => item.id),
      ["alex-1", "perrin-1"]
    );

    const usage = await getSharedAgentSessionUsage(source, {
      userIds: ["user-alex", "user-perrin"],
    });
    assert.equal(usage.totalSessions, 2);
  });

  test("scoped userId AND-constrains the Owner facet: facet keeping the scoped user pins to it", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("alex-1"), cursor("perrin-1"), cursor("casey-1")],
      sessions: {
        "alex-1": session({ id: "alex-1", userId: "user-alex" }),
        "perrin-1": session({ id: "perrin-1", userId: "user-perrin" }),
        "casey-1": session({ id: "casey-1", userId: "user-casey" }),
      },
    });

    const list = await getSharedAgentSessions(source, {
      userId: "user-alex",
      userIds: ["user-alex", "user-perrin"],
    });
    assert.equal(list.total, 1);
    assert.deepEqual(
      list.items.map((item) => item.id),
      ["alex-1"]
    );

    const usage = await getSharedAgentSessionUsage(source, {
      userId: "user-alex",
      userIds: ["user-alex", "user-perrin"],
    });
    assert.equal(usage.totalSessions, 1);
  });

  test("scoped userId AND-constrains the Owner facet: facet excluding the scoped user returns no rows, not the facet's owners", async () => {
    const aggregateCalls: unknown[] = [];
    const source = createFakeSource({
      cursorRows: [cursor("alex-1"), cursor("perrin-1"), cursor("casey-1")],
      sessions: {
        "alex-1": session({ id: "alex-1", userId: "user-alex" }),
        "perrin-1": session({ id: "perrin-1", userId: "user-perrin" }),
        "casey-1": session({ id: "casey-1", userId: "user-casey" }),
      },
      aggregateUsage: (filters) => {
        aggregateCalls.push(filters);
        return usageAggregate({ totalSessions: 99 });
      },
    });

    const list = await getSharedAgentSessions(source, {
      userId: "user-casey",
      userIds: ["user-alex", "user-perrin"],
    });
    assert.equal(list.total, 0);
    assert.deepEqual(list.items, []);

    const usage = await getSharedAgentSessionUsage(source, {
      userId: "user-casey",
      userIds: ["user-alex", "user-perrin"],
    });
    assert.equal(usage.totalSessions, 0);
    assert.deepEqual(aggregateCalls, []);
  });

  test("user-filtered aggregate reads pass owner filters instead of returning unfiltered data", async () => {
    const source = createFakeSource({
      aggregateUsage: (filters) =>
        usageAggregate({
          totalSessions: filters.userIds?.length ?? (filters.userId ? 1 : 99),
          harnessSessionCounts: [
            {
              harness: "claude",
              sessionCount:
                filters.userIds?.length ?? (filters.userId ? 1 : 99),
            },
          ],
        }),
      aggregateAnalytics: (filters) => ({
        byTool: [
          {
            toolName: "Bash",
            invocationCount:
              filters.userIds?.length ?? (filters.userId ? 1 : 99),
            errorCount: 0,
            sessionCount: filters.userIds?.length ?? (filters.userId ? 1 : 99),
          },
        ],
        byAgentType: [],
        byRepository: [],
      }),
    });

    const usage = await getSharedAgentSessionUsage(source, {
      userId: "user-alex",
    });
    assert.equal(usage.totalSessions, 1);
    assert.deepEqual(source.calls[0]?.aggregateFilters, {
      dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
      userId: "user-alex",
    });

    const analytics = await getSharedAgentSessionAnalytics(source, {
      userIds: ["user-alex", "user-perrin"],
    });
    assert.deepEqual(analytics.byTool, [
      {
        toolName: "Bash",
        invocationCount: 2,
        errorCount: 0,
        sessionCount: 2,
      },
    ]);
    assert.deepEqual(source.calls[1]?.aggregateFilters, {
      dateWindowField: SessionDateWindowField.LastActivity,
      userIds: ["user-alex", "user-perrin"],
    });
  });

  test("multi-status aggregate reads stay on SQL aggregate filters", async () => {
    const source = createFakeSource({
      aggregateUsage: (filters) =>
        usageAggregate({
          totalSessions: filters.statuses?.length ?? 99,
          harnessSessionCounts: [
            {
              harness: "claude",
              sessionCount: filters.statuses?.length ?? 99,
            },
          ],
        }),
      aggregateAnalytics: (filters) => ({
        byTool: [
          {
            toolName: "Bash",
            invocationCount: filters.statuses?.length ?? 99,
            errorCount: 0,
            sessionCount: filters.statuses?.length ?? 99,
          },
        ],
        byAgentType: [],
        byRepository: [],
      }),
    });

    const usage = await getSharedAgentSessionUsage(source, {
      statuses: ["completed", "failed"],
    });
    assert.equal(usage.totalSessions, 2);
    assert.deepEqual(source.calls[0]?.aggregateFilters, {
      dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
      statuses: ["completed", "failed"],
    });

    const analytics = await getSharedAgentSessionAnalytics(source, {
      statuses: ["completed", "failed"],
    });
    assert.deepEqual(analytics.byTool, [
      {
        toolName: "Bash",
        invocationCount: 2,
        errorCount: 0,
        sessionCount: 2,
      },
    ]);
    assert.deepEqual(source.calls[1]?.aggregateFilters, {
      dateWindowField: SessionDateWindowField.LastActivity,
      statuses: ["completed", "failed"],
    });
  });

  test("repository-filtered list, usage, and analytics share the hydrated matcher", async () => {
    const source = createFakeSource({
      sessions: {
        "completed-a": session({
          id: "completed-a",
          status: "completed",
          repositoryFullName: "closedloop-ai/closedloop-ai",
        }),
        "running-b": session({
          id: "running-b",
          status: SESSION_STATUS.ACTIVE,
          repositoryFullName: "closedloop-ai/closedloop-ai",
        }),
        "other-repo": session({
          id: "other-repo",
          status: "completed",
          repositoryFullName: "closedloop-ai/other",
        }),
      },
      aggregateUsage: () => {
        throw new Error("aggregateUsage should be bypassed");
      },
      aggregateAnalytics: () => {
        throw new Error("aggregateAnalytics should not be called");
      },
    });

    const request = {
      repositories: ["closedloop-ai/closedloop-ai"],
    };
    const list = await getSharedAgentSessions(source, request);
    assert.equal(list.total, 2);
    assert.deepEqual(
      list.items.map((item) => item.id),
      ["completed-a", "running-b"]
    );

    const usage = await getSharedAgentSessionUsage(source, {
      repositories: ["closedloop-ai/closedloop-ai"],
    });
    assert.equal(usage.totalSessions, list.total);

    const analytics = await getSharedAgentSessionAnalytics(source, {
      repositories: ["closedloop-ai/closedloop-ai"],
    });
    assert.deepEqual(
      analytics.byRepository.map((entry) => [
        entry.repositoryFullName,
        entry.sessionCount,
      ]),
      [["closedloop-ai/closedloop-ai", 2]]
    );
    assert.deepEqual(
      source.calls.map((call) => call.kind),
      [
        "listRepositoryScopedSessionIds",
        "loadSyncedSessions",
        "listRepositoryScopedSessionIds",
        "loadSyncedSessions",
        "listRepositoryScopedSessionIds",
        "loadSyncedSessions",
      ]
    );
  });

  test("repository filter selects rows older than the SESSION_HYDRATION_WINDOW window (ISS-4535)", async () => {
    const targetRepo = "closedloop-ai/older-only";
    const otherRepo = "closedloop-ai/newest";
    const overCap = SESSION_HYDRATION_WINDOW + 40;
    const sessions: Record<string, SyncedAgentSession> = {};
    const cursorRows: SessionCursorRow[] = [];
    const olderRepoIds: string[] = [];
    for (let index = 0; index < overCap; index++) {
      const id = `sess-${String(index).padStart(6, "0")}`;
      const inOlderTail = index >= overCap - 30;
      const repositoryFullName = inOlderTail ? targetRepo : otherRepo;
      if (inOlderTail) {
        olderRepoIds.push(id);
      }
      sessions[id] = session({ id, repositoryFullName });
      cursorRows.push(cursor(id));
    }
    const source = createFakeSource({ cursorRows, sessions });

    const list = await getSharedAgentSessions(source, {
      repositories: [targetRepo],
      limit: 100,
    });

    assert.equal(list.total, olderRepoIds.length);
    assert.deepEqual(
      list.items.map((item) => item.id).sort(),
      [...olderRepoIds].sort()
    );

    const usage = await getSharedAgentSessionUsage(source, {
      repositories: [targetRepo],
    });
    assert.equal(usage.totalSessions, list.total);

    const analytics = await getSharedAgentSessionAnalytics(source, {
      repositories: [targetRepo],
    });
    assert.deepEqual(
      analytics.byRepository.map((entry) => [
        entry.repositoryFullName,
        entry.sessionCount,
      ]),
      [[targetRepo, olderRepoIds.length]]
    );

    assert.ok(
      overCap > SESSION_HYDRATION_WINDOW,
      "corpus must exceed the cap for this regression to bite"
    );
  });

  test("repository filter resolves a deleted-worktree repo from its stored name (ISS-4535)", async () => {
    const deletedRepo = "closedloop-ai/deleted-worktree";
    const deleted = session({
      id: "deleted-a",
      cwd: "/deleted/worktree/1",
      attribution: {
        repositoryFullName: deletedRepo,
        worktreePath: null,
        sourceArtifactId: null,
        sourceLoopId: null,
        baseBranch: null,
      },
    });
    const other = session({
      id: "live-b",
      repositoryFullName: "closedloop-ai/live",
    });
    const source = createFakeSource({
      cursorRows: [cursor("deleted-a"), cursor("live-b")],
      sessions: { "deleted-a": deleted, "live-b": other },
    });

    const list = await getSharedAgentSessions(source, {
      repositories: [deletedRepo],
    });

    assert.deepEqual(
      list.items.map((item) => item.id),
      ["deleted-a"],
      "the deleted-worktree repo option must resolve to its stored-name row"
    );
    assert.equal(list.total, 1);
  });

  test("repository filter hydrates exactly one page, not the capped working set (ISS-4535)", async () => {
    const targetRepo = "closedloop-ai/over-cap";
    const overCap = SESSION_HYDRATION_WINDOW + 50;
    const sessions: Record<string, SyncedAgentSession> = {};
    const cursorRows: SessionCursorRow[] = [];
    for (let index = 0; index < overCap; index++) {
      const id = `match-${String(index).padStart(6, "0")}`;
      sessions[id] = session({ id, repositoryFullName: targetRepo });
      cursorRows.push(cursor(id));
    }
    const source = createFakeSource({ cursorRows, sessions });

    await getSharedAgentSessions(source, {
      repositories: [targetRepo],
      limit: 50,
    });

    const loadCalls = source.calls.filter(
      (call) => call.kind === "loadSyncedSessions"
    );
    assert.equal(loadCalls.length, 1, "expected a single hydration call");
    assert.equal(
      loadCalls[0]?.ids?.length,
      50,
      "the repo-filtered read pages, so it hydrates exactly the requested page"
    );
  });

  test("filters the local list by harness, model, autonomy tier, and cost bucket", async () => {
    const withFacets = (
      base: SyncedAgentSession,
      overrides: {
        harness: string;
        model: string;
        autonomy: number | null;
        cost: number;
      }
    ): SyncedAgentSession => ({
      ...base,
      harness: overrides.harness,
      model: overrides.model,
      autonomy: overrides.autonomy,
      tokenUsageByModel: [
        {
          model: overrides.model,
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCostUsd: overrides.cost,
        },
      ],
    });
    const midWithSecondaryModel = withFacets(session({ id: "mid" }), {
      harness: "codex",
      model: "model-b",
      autonomy: 60,
      cost: 5,
    });
    midWithSecondaryModel.tokenUsageByModel = [
      ...midWithSecondaryModel.tokenUsageByModel,
      {
        model: "model-secondary",
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0,
      },
    ];
    const source = createFakeSource({
      sessions: {
        cheap: withFacets(session({ id: "cheap" }), {
          harness: "claude",
          model: "model-a",
          autonomy: 90,
          cost: 0.25,
        }),
        mid: midWithSecondaryModel,
        expensive: withFacets(session({ id: "expensive" }), {
          harness: "claude",
          model: "model-a",
          autonomy: null,
          cost: 75,
        }),
      },
    });

    const ids = async (request: Record<string, unknown>): Promise<string[]> => {
      const list = await getSharedAgentSessions(source, request);
      return list.items.map((item) => item.id).sort();
    };

    assert.deepEqual(await ids({ harnesses: ["codex"] }), ["mid"]);
    assert.deepEqual(await ids({ models: ["model-a"] }), [
      "cheap",
      "expensive",
    ]);
    assert.deepEqual(await ids({ models: ["model-secondary"] }), []);
    assert.deepEqual(await ids({ models: ["model-b"] }), ["mid"]);
    assert.deepEqual(await ids({ autonomyTiers: ["high"] }), ["cheap"]);
    assert.deepEqual(await ids({ autonomyTiers: ["unknown"] }), ["expensive"]);
    assert.deepEqual(await ids({ costBuckets: ["from_50"] }), ["expensive"]);
    assert.deepEqual(await ids({ costBuckets: ["under_1", "from_50"] }), [
      "cheap",
      "expensive",
    ]);
    assert.deepEqual(
      await ids({ harnesses: ["claude"], costBuckets: ["from_50"] }),
      ["expensive"]
    );
  });

  test("filters by change presence and pull-request association", async () => {
    const source = createFakeSource({
      sessions: {
        "changes-and-pr": {
          ...session({ id: "changes-and-pr" }),
          linesAdded: 12,
          filesChanged: 2,
          prs: [{ num: 1, title: "PR", status: "open" }],
        },
        "changes-no-pr": {
          ...session({ id: "changes-no-pr" }),
          linesAdded: 5,
          filesChanged: 1,
          prs: [],
        },
        "empty-session": {
          ...session({ id: "empty-session" }),
          linesAdded: 0,
          linesRemoved: 0,
          filesChanged: 0,
          prs: [],
        },
        "gitstats-changes": {
          ...session({ id: "gitstats-changes" }),
          gitDiffStats: {
            linesAdded: 4,
            linesRemoved: 1,
            filesChanged: 1,
            source: "git",
          },
          prs: [],
        },
        "prref-only": {
          ...session({ id: "prref-only" }),
          linesAdded: 0,
          filesChanged: 0,
          prRefs: [
            {
              repositoryFullName: "closedloop-ai/closedloop-ai",
              prNumber: 9,
              relationType: SessionPrRelationType.Referenced,
            },
          ],
        },
      },
    });

    const ids = async (request: Record<string, unknown>): Promise<string[]> => {
      const list = await getSharedAgentSessions(source, request);
      return list.items.map((item) => item.id).sort();
    };

    assert.deepEqual(await ids({ changePresence: ["has_changes"] }), [
      "changes-and-pr",
      "changes-no-pr",
      "gitstats-changes",
    ]);
    assert.deepEqual(await ids({ changePresence: ["no_changes"] }), [
      "empty-session",
      "prref-only",
    ]);
    assert.deepEqual(await ids({ prAssociation: ["has_pr"] }), [
      "changes-and-pr",
      "prref-only",
    ]);
    assert.deepEqual(await ids({ prAssociation: ["no_pr"] }), [
      "changes-no-pr",
      "empty-session",
      "gitstats-changes",
    ]);
    assert.deepEqual(
      await ids({ changePresence: ["has_changes"], prAssociation: ["no_pr"] }),
      ["changes-no-pr", "gitstats-changes"]
    );

    const withPrRef = await getSharedAgentSessions(source, {
      prAssociation: ["has_pr"],
    });
    const prRefOnly = withPrRef.items.find((item) => item.id === "prref-only");
    assert.equal(prRefOnly?.prs?.length, 1);
    assert.equal(prRefOnly?.prs?.[0]?.num, 9);
  });

  test("projects local active fallback state (ISS-10364)", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("ended-running-session"),
        cursor("active-running-session"),
        cursor("awaiting-running-session"),
      ],
      sessions: {
        "ended-running-session": session({
          id: "ended-running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: "2026-01-01T01:30:00.000Z",
          endedAt: "2026-01-01T02:00:00.000Z",
        }),
        "active-running-session": session({
          id: "active-running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          endedAt: null,
        }),
        "awaiting-running-session": session({
          id: "awaiting-running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: "2026-01-01T01:30:00.000Z",
          endedAt: null,
        }),
      },
    });

    const list = await getSharedAgentSessions(source);
    assert.deepEqual(
      list.items.map((item) => [item.id, item.status]),
      [
        ["ended-running-session", SESSION_STATUS.ACTIVE],
        ["active-running-session", SESSION_STATUS.ACTIVE],
        ["awaiting-running-session", SESSION_STATUS.ACTIVE],
      ]
    );

    const detail = await getSharedAgentSessionDetail(
      source,
      "ended-running-session"
    );
    assert.equal(detail?.status, SESSION_STATUS.ACTIVE);
  });

  test("unsupported cloud filters and disabled or stale states fail closed", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("stale"), cursor("session-a")],
      loadOrder: ["session-a"],
    });

    const unsupported = await getSharedAgentSessions(source, {
      teamId: "cloud-team",
      userId: "user-alex",
    });
    assert.deepEqual(unsupported, {
      items: [],
      total: 0,
      viewerScope: "self",
    });
    assert.equal(source.calls.length, 0);

    assert.equal(
      (
        await getSharedAgentSessionUsage(source, {
          teamId: "cloud-team",
          userId: "user-alex",
        })
      ).totalSessions,
      0
    );
    assert.deepEqual(
      await getSharedAgentSessionAnalytics(source, {
        projectId: "cloud-project",
        userId: "user-alex",
      }),
      {
        viewerScope: "self",
        byTool: [],
        byAgentType: [],
        byRepository: [],
        byProject: [],
      }
    );
    assert.equal(source.calls.length, 0);

    const staleDetail = await getSharedAgentSessionDetail(source, "stale");
    assert.equal(staleDetail, null);
    assert.deepEqual(await getSharedAgentSessions(null), {
      items: [],
      total: 0,
      viewerScope: "self",
    });
    assert.equal((await getSharedAgentSessionUsage(null)).totalSessions, 0);
    assert.deepEqual(
      (await getSharedAgentSessionAnalytics(null)).byProject,
      []
    );
  });

  test("usage and analytics aggregate local cost ledgers and breakdowns", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("session-a"),
        cursor("session-b"),
        cursor("session-c"),
      ],
    });

    const usage = await getSharedAgentSessionUsage(source);
    assert.equal(usage.viewerScope, "self");
    assert.equal(usage.totalSessions, 3);
    assert.equal(usage.totalInputTokens, 30);
    assert.equal(usage.totalOutputTokens, 60);
    assert.equal(usage.subscriptionEstimatedCost, 0.5);
    assert.equal(usage.apiEstimatedCost, 0.5);
    assert.equal(usage.totalEstimatedCost, 1);
    assert.equal(
      usage.totalEstimatedCost,
      usage.subscriptionEstimatedCost + usage.apiEstimatedCost
    );
    assert.deepEqual(usage.byUser, []);
    assert.deepEqual(usage.lastSyncTargets, []);
    assert.deepEqual(
      usage.byHarness.map((entry) => [entry.harness, entry.sessionCount]),
      [
        ["claude", 1],
        ["codex", 1],
        ["opencode", 1],
      ]
    );

    const analytics = await getSharedAgentSessionAnalytics(source);
    assert.equal(analytics.viewerScope, "self");
    assert.deepEqual(analytics.byProject, []);
    assert.deepEqual(
      analytics.byTool.map((entry) => [
        entry.toolName,
        entry.invocationCount,
        entry.errorCount,
        entry.sessionCount,
      ]),
      [["Bash", 3, 0, 3]]
    );
    assert.deepEqual(
      analytics.byAgentType.map((entry) => [
        entry.agentType,
        entry.count,
        entry.successCount,
        entry.failedCount,
      ]),
      [
        ["main", 3, 3, 0],
        ["reviewer", 3, 0, 3],
      ]
    );
    assert.deepEqual(
      analytics.byRepository.map((entry) => [
        entry.repositoryFullName,
        entry.sessionCount,
        entry.errorCount,
      ]),
      [["closedloop-ai/closedloop-ai", 1, 1]]
    );
  });

  test("usage via loadUsageSessions matches the full-hydrate path across filters (FEA-1834)", async () => {
    const sessions = defaultSessions();
    const makeUsageSource = () => ({
      ...createFakeSource({ sessions }),
      loadUsageSessions(ids: string[]): SyncedAgentSession[] {
        return ids.flatMap((id) => {
          const loaded = sessions[id];
          if (!loaded) {
            return [];
          }
          const repositoryFullName =
            loaded.attribution?.repositoryFullName ?? null;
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
      },
    });

    const filters = [
      {},
      { harness: "claude" },
      { harness: "nonexistent" },
      { status: "completed" },
      { status: "active" },
      { startDate: "2026-01-01T00:00:00.000Z" },
      { endDate: "2025-12-31T00:00:00.000Z" },
    ];

    for (const filter of filters) {
      const full = await getSharedAgentSessionUsage(
        createFakeSource({ sessions }),
        filter
      );
      const lightweight = await getSharedAgentSessionUsage(
        makeUsageSource(),
        filter
      );
      assert.deepEqual(
        lightweight,
        full,
        `usage mismatch for filter ${JSON.stringify(filter)}`
      );
    }
  });

  test("autonomy-faceted usage falls back to full-hydrate (FEA-2504)", async () => {
    const sessions = {
      autonomous: {
        ...session({ id: "autonomous" }),
        autonomy: 90,
        tokenUsageByModel: [
          {
            model: "model-a",
            inputTokens: 1,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            estimatedCostUsd: 0.25,
          },
        ],
      },
      expensive: {
        ...session({ id: "expensive" }),
        autonomy: 10,
        tokenUsageByModel: [
          {
            model: "model-a",
            inputTokens: 1,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            estimatedCostUsd: 75,
          },
        ],
      },
    };
    const lightweightMisclassifiesAutonomy = () => ({
      ...createFakeSource({ sessions }),
      loadUsageSessions(ids: string[]): SyncedAgentSession[] {
        return ids.flatMap((id) => {
          const loaded = sessions[id as keyof typeof sessions];
          return loaded
            ? [{ ...loaded, autonomy: null, agents: [], events: [] }]
            : [];
        });
      },
    });

    const fullAutonomy = await getSharedAgentSessionUsage(
      createFakeSource({ sessions }),
      { autonomyTiers: ["high"] }
    );
    const gatedAutonomy = await getSharedAgentSessionUsage(
      lightweightMisclassifiesAutonomy(),
      { autonomyTiers: ["high"] }
    );
    assert.deepEqual(gatedAutonomy, fullAutonomy);
    assert.equal(
      gatedAutonomy.totalSessions,
      1,
      "only the high-autonomy session"
    );
  });

  test("usage fast path rebuilds from ordered ids, dropping out-of-order and extra rows (FEA-1834)", async () => {
    const sessions = defaultSessions();
    const extra = session({
      id: "session-extra",
      harness: "claude",
      billingMode: "api",
      status: "completed",
    });
    const outOfOrderExtraSource = () => ({
      ...createFakeSource({ sessions }),
      loadUsageSessions(ids: string[]): SyncedAgentSession[] {
        const inSet = ids.flatMap((id) => {
          const loaded = sessions[id];
          if (!loaded) {
            return [];
          }
          const repositoryFullName =
            loaded.attribution?.repositoryFullName ?? null;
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
        return [extra, ...inSet.reverse()];
      },
    });

    const full = await getSharedAgentSessionUsage(
      createFakeSource({ sessions }),
      {}
    );
    const lightweight = await getSharedAgentSessionUsage(
      outOfOrderExtraSource(),
      {}
    );
    assert.deepEqual(lightweight, full);
  });

  test("source failures reject instead of returning empty success", async () => {
    await assert.rejects(
      getSharedAgentSessions(
        createFakeSource({ rejectListAll: new Error("cursor failed") }),
        { sortBy: "cost" }
      ),
      CURSOR_FAILED_PATTERN
    );

    await assert.rejects(
      getSharedAgentSessions(
        createFakeSource({ rejectLoad: new Error("load failed") })
      ),
      LOAD_FAILED_PATTERN
    );
  });

  test("loadSessionTokenEvents result is threaded into turnItems costDelta", async () => {
    const tokenEventTs = new Date("2026-01-01T00:10:00.000Z").getTime();

    const source: AgentSessionSyncSource = {
      ...createFakeSource({
        sessions: { "session-a": session({ id: "session-a" }) },
      }),
      loadSessionTokenEvents(
        _sessionId: string
      ): { tMs: number; costUsd: number }[] {
        return [{ tMs: tokenEventTs, costUsd: 0.05 }];
      },
    };

    const detail = await getSharedAgentSessionDetail(source, "session-a");

    assert.ok(detail !== null, "expected detail to be non-null");
    assert.ok(
      detail.turnItems && detail.turnItems.length > 0,
      "expected at least one turn item"
    );

    const toolsTurn = detail.turnItems.find((item) => item.type === "tools");
    assert.ok(toolsTurn, "expected a tools turn item");
    assert.equal(
      (toolsTurn as { costDelta?: number }).costDelta,
      0.05,
      "tools turn should carry the token event cost"
    );
    assert.equal(
      (toolsTurn as { cum?: number }).cum,
      0.05,
      "tools turn cumulative should equal the attributed cost"
    );
    const subagentTurn = detail.turnItems.find(
      (item) => item.type === "subagent"
    );
    assert.ok(subagentTurn, "expected a subagent turn item");
    assert.equal(
      (subagentTurn as { costDelta?: number }).costDelta,
      0,
      "preceding subagent turn should have costDelta 0"
    );
  });

  test("getSharedAgentSessionDetail works normally when loadSessionTokenEvents is absent", async () => {
    const source = createFakeSource({
      sessions: { "session-a": session({ id: "session-a" }) },
    });
    assert.equal(
      "loadSessionTokenEvents" in source,
      false,
      "createFakeSource should not provide loadSessionTokenEvents"
    );

    const detail = await getSharedAgentSessionDetail(source, "session-a");

    assert.ok(detail !== null, "expected detail to be non-null");
    assert.ok(
      detail.turnItems && detail.turnItems.length > 0,
      "expected at least one turn item"
    );
    for (const item of detail.turnItems) {
      assert.equal(
        (item as { costDelta?: number }).costDelta,
        undefined,
        `turn item type=${item.type} should have no costDelta without token events`
      );
    }
  });

  test("mapDetail forwards throttleSources onto the detail DTO (FEA-3461)", async () => {
    const throttleSources: NonNullable<SyncedAgentSession["throttleSources"]> =
      [
        {
          sourceType: "provider_rate_limit",
          provider: "anthropic",
          observedAt: "2026-01-01T00:07:00.000Z",
          statusCode: 429,
        },
      ];
    const source = createFakeSource({
      sessions: {
        "session-a": session({ id: "session-a", throttleSources }),
      },
    });

    const detail = await getSharedAgentSessionDetail(source, "session-a");

    assert.ok(detail !== null, "expected detail to be non-null");
    assert.deepEqual(detail.throttleSources, throttleSources);
  });

  test("mapDetail derives the per-phase activitySegments from the local tiling + token events (FEA-2275)", async () => {
    const planStart = new Date("2026-01-01T00:00:00.000Z").getTime();
    const implementStart = new Date("2026-01-01T01:00:00.000Z").getTime();
    const sessionEnd = new Date("2026-01-01T02:00:00.000Z").getTime();
    const activitySegmentRows: NonNullable<
      SyncedAgentSession["activitySegmentRows"]
    > = [
      {
        phase: "plan",
        startMs: planStart,
        endMs: implementStart,
        confidence: 0.9,
        evidenceLayers: ["declared"],
        version: 1,
      },
      {
        phase: "implement",
        startMs: implementStart,
        endMs: sessionEnd,
        confidence: 0.6,
        evidenceLayers: ["structural"],
        version: 1,
      },
    ];
    const tokenEvents: NonNullable<SyncedAgentSession["tokenEvents"]> = [
      {
        externalEventId: "e1",
        model: "gpt-test",
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 5,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0.1,
        createdAt: "2026-01-01T00:30:00.000Z",
      },
      {
        externalEventId: "e2",
        model: "gpt-test",
        inputTokens: 400,
        outputTokens: 40,
        cacheReadTokens: 0,
        cacheWriteTokens: 20,
        estimatedCostUsd: 0.2,
        createdAt: "2026-01-01T01:30:00.000Z",
      },
    ];
    const source = createFakeSource({
      sessions: {
        "session-a": session({
          id: "session-a",
          activitySegmentRows,
          tokenEvents,
        }),
      },
    });

    const detail = await getSharedAgentSessionDetail(source, "session-a");

    assert.ok(detail !== null, "expected detail to be non-null");
    assert.deepEqual(detail.activitySegmentRows, activitySegmentRows);
    assert.ok(detail.activitySegments, "expected activitySegments on the DTO");
    const segments = detail.activitySegments;
    assert.deepEqual(
      segments.map((s) => s.key),
      ["plan", "implement"]
    );
    const plan = segments.find((s) => s.key === "plan");
    const implement = segments.find((s) => s.key === "implement");
    assert.ok(plan && implement, "expected both phase segments");
    assert.equal(plan.costUsd, 0.1);
    assert.equal(plan.inputTokens, 100);
    assert.equal(implement.costUsd, 0.2);
    assert.equal(implement.inputTokens, 400);
    assert.equal(plan.source, "explicit");
    assert.equal(implement.source, "loop_perf");
    const totalCost = segments.reduce((sum, s) => sum + s.costUsd, 0);
    assert.ok(
      Math.abs(totalCost - 0.3) < 1e-9,
      "per-phase cost must reconcile to the event total"
    );
  });

  test("mapDetail omits activitySegments when the local session has no tiling (FEA-2275 fallback)", async () => {
    const source = createFakeSource({
      sessions: { "session-a": session({ id: "session-a" }) },
    });

    const detail = await getSharedAgentSessionDetail(source, "session-a");

    assert.ok(detail !== null, "expected detail to be non-null");
    assert.equal(detail.activitySegments, undefined);
    assert.equal(detail.activitySegmentRows, undefined);
  });

  test("mapDetail forwards activitySegmentRows onto the detail DTO (FEA-3705)", async () => {
    const activitySegmentRows: NonNullable<
      SyncedAgentSession["activitySegmentRows"]
    > = [
      {
        phase: "implement",
        startMs: 1000,
        endMs: 2000,
        confidence: 0.92,
        evidenceLayers: ["declared"],
        version: 1,
      },
      {
        phase: "idle",
        startMs: 2000,
        endMs: 2500,
        confidence: 0,
        evidenceLayers: [],
        version: 1,
      },
    ];
    const source = createFakeSource({
      sessions: {
        "session-a": session({ id: "session-a", activitySegmentRows }),
      },
    });

    const detail = await getSharedAgentSessionDetail(source, "session-a");

    assert.ok(detail !== null, "expected detail to be non-null");
    assert.deepEqual(detail.activitySegmentRows, activitySegmentRows);
  });

  test("getSharedAgentSessionsByIds projects specific ids into list items, preserving order and dropping unknown ids", async () => {
    const source = createFakeSource();

    const items = await getSharedAgentSessionsByIds(source, [
      "session-b",
      "does-not-exist",
      "session-a",
    ]);

    assert.deepEqual(
      items.map((i) => i.id),
      ["session-b", "session-a"]
    );
    const loadCall = source.calls.find((c) => c.kind === "loadSyncedSessions");
    assert.ok(loadCall, "expected a loadSyncedSessions call");
    assert.deepEqual(loadCall.ids, [
      "session-b",
      "does-not-exist",
      "session-a",
    ]);
  });

  test("getSharedAgentSessionsByIds returns [] for a null source or empty ids", async () => {
    assert.deepEqual(
      await getSharedAgentSessionsByIds(null, ["session-a"]),
      []
    );
    assert.deepEqual(
      await getSharedAgentSessionsByIds(createFakeSource(), []),
      []
    );
  });

  const idleSession = (id: string): SyncedAgentSession => ({
    ...session({ id }),
    turns: null,
    events: [],
    tokenUsageByModel: [],
  });

  test("hides idle sessions on an explicit quality=substantive and reports the idle count within scope", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("live-a"),
        cursor("idle-a"),
        cursor("idle-b"),
        cursor("live-b"),
      ],
      sessions: {
        "live-a": session({ id: "live-a" }),
        "idle-a": idleSession("idle-a"),
        "idle-b": idleSession("idle-b"),
        "live-b": session({ id: "live-b" }),
      },
    });

    const response = await getSharedAgentSessions(source, {
      quality: "substantive",
      limit: 25,
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listAllSessionCursorRows", "loadSyncedSessions", "loadSyncedSessions"]
    );
    assert.deepEqual(response.items.map((item) => item.id).sort(), [
      "live-a",
      "live-b",
    ]);
    assert.equal(response.total, 2);
    assert.equal(response.idleCount, 2);
  });

  test("shows all sessions by default when no quality param is sent (FEA-3345 fail-open)", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("idle-a"), cursor("idle-b"), cursor("live-a")],
      sessions: {
        "idle-a": idleSession("idle-a"),
        "idle-b": idleSession("idle-b"),
        "live-a": session({ id: "live-a" }),
      },
    });

    const response = await getSharedAgentSessions(source, { limit: 25 });

    assert.deepEqual(response.items.map((item) => item.id).sort(), [
      "idle-a",
      "idle-b",
      "live-a",
    ]);
    assert.equal(response.total, 3);
    assert.equal(response.idleCount, 0);
  });

  test("quality=all reveals idle rows and reports idleCount 0", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("live-a"), cursor("idle-a"), cursor("idle-b")],
      sessions: {
        "live-a": session({ id: "live-a" }),
        "idle-a": idleSession("idle-a"),
        "idle-b": idleSession("idle-b"),
      },
    });

    const response = await getSharedAgentSessions(source, {
      quality: "all",
      limit: 25,
    });

    assert.equal(response.total, 3);
    assert.deepEqual(response.items.map((item) => item.id).sort(), [
      "idle-a",
      "idle-b",
      "live-a",
    ]);
    assert.equal(response.idleCount, 0);
  });

  test("quality=idle returns only idle rows and reports idleCount 0", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("live-a"),
        cursor("idle-a"),
        cursor("idle-b"),
        cursor("live-b"),
      ],
      sessions: {
        "live-a": session({ id: "live-a" }),
        "idle-a": idleSession("idle-a"),
        "idle-b": idleSession("idle-b"),
        "live-b": session({ id: "live-b" }),
      },
    });

    const response = await getSharedAgentSessions(source, {
      quality: "idle",
      limit: 25,
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listAllSessionCursorRows", "loadSyncedSessions", "loadSyncedSessions"]
    );
    assert.deepEqual(response.items.map((item) => item.id).sort(), [
      "idle-a",
      "idle-b",
    ]);
    assert.equal(response.total, 2);
    assert.equal(response.idleCount, 0);
  });

  test("a tool-use-only session (no turns / no tokens) is substantive", async () => {
    const toolOnly: SyncedAgentSession = {
      ...session({ id: "tool-only" }),
      turns: null,
      tokenUsageByModel: [],
      events: [
        {
          externalEventId: "tool-only-tool",
          eventType: "tool_use",
          toolName: "Bash",
          createdAt: "2026-01-01T00:05:00.000Z",
        },
      ],
    };
    const source = createFakeSource({
      cursorRows: [cursor("tool-only"), cursor("idle-a")],
      sessions: {
        "tool-only": toolOnly,
        "idle-a": idleSession("idle-a"),
      },
    });

    const response = await getSharedAgentSessions(source, {
      quality: "substantive",
      limit: 25,
    });

    assert.deepEqual(
      response.items.map((item) => item.id),
      ["tool-only"]
    );
    assert.equal(response.idleCount, 1);
  });

  test("owner dot color resolves from the org directory (FEA-3456) and is null when unresolved", async () => {
    resetOrgDirectoryCacheForTest();
    const alex = {
      id: "user-alex",
      email: "alex@example.com",
      firstName: "Alex",
      lastName: "Doe",
      avatarUrl: null,
    };
    const usersFetch = (async () =>
      new Response(JSON.stringify({ success: true, data: [alex] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    try {
      await ensureOrgDirectory({
        getApiOrigin: () => "https://api.test",
        getApiKey: () => "sk_live_test",
        fetchImpl: usersFetch,
      });

      const source = createFakeSource({
        cursorRows: [cursor("owned"), cursor("ghost")],
        sessions: {
          owned: session({ id: "owned", userId: "user-alex" }),
          ghost: session({ id: "ghost", userId: "user-missing" }),
        },
      });

      const response = await getSharedAgentSessions(source, { limit: 25 });
      const owned = response.items.find((item) => item.id === "owned");
      const ghost = response.items.find((item) => item.id === "ghost");

      assert.equal(owned?.user?.id, "user-alex");
      assert.equal(owned?.userColor, buildUserColor(alex));
      assert.match(owned?.userColor ?? "", HSL_COLOR_PATTERN);

      assert.equal(ghost?.user, null);
      assert.equal(ghost?.userColor, null);
    } finally {
      resetOrgDirectoryCacheForTest();
    }
  });
});

describe("getSharedAgentSessionsPageData (FEA-4157 combined read)", () => {
  test("returns the paginated list plus the usage summary from one call", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      aggregateUsage: () =>
        usageAggregate({
          totalSessions: 2,
          harnessSessionCounts: [{ harness: "claude", sessionCount: 2 }],
        }),
    });

    const pageData = await getSharedAgentSessionsPageData(source, { limit: 1 });

    assert.equal(pageData.list.total, 2);
    assert.equal(pageData.list.items.length, 1);
    assert.equal(pageData.usage?.totalSessions, 2);
    assert.equal(pageData.usageError, undefined);
  });

  test("uses the substantive population for list count and usage totals", async () => {
    const idle = (id: string): SyncedAgentSession => ({
      ...session({ id }),
      turns: null,
      events: [],
      tokenUsageByModel: [],
    });
    const source = createFakeSource({
      cursorRows: [
        cursor("live-a"),
        cursor("idle-a"),
        cursor("idle-b"),
        cursor("live-b"),
      ],
      sessions: {
        "live-a": session({ id: "live-a" }),
        "idle-a": idle("idle-a"),
        "idle-b": idle("idle-b"),
        "live-b": session({ id: "live-b" }),
      },
      aggregateUsage: () =>
        usageAggregate({
          totalSessions: 4,
          tokenGroups: [
            {
              billingMode: null,
              harness: "claude",
              model: "claude",
              inputTokens: 1000,
              outputTokens: 500,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              sessionCount: 4,
              estimatedCostUsd: 2,
            },
          ],
          harnessSessionCounts: [{ harness: "claude", sessionCount: 4 }],
        }),
    });

    const pageData = await getSharedAgentSessionsPageData(source, {
      quality: "substantive",
      limit: 25,
    });

    assert.equal(pageData.list.total, 2);
    assert.equal(pageData.usage?.totalSessions, 2);
    assert.equal(pageData.usage?.totalInputTokens, 20);
    assert.equal(pageData.usage?.totalOutputTokens, 40);
    assert.equal(pageData.usage?.totalEstimatedCost, 0.5);
    assert.equal(
      source.calls.filter((call) => call.kind === "aggregateUsage").length,
      0
    );
  });

  test("resolves the list with usageError when only the usage aggregate fails", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      aggregateUsage: () => {
        throw new Error("usage aggregate failed");
      },
    });

    const pageData = await getSharedAgentSessionsPageData(source, {
      limit: 25,
    });

    assert.equal(pageData.list.total, 2);
    assert.equal(pageData.usage, undefined);
    assert.equal(pageData.usageError, true);
    assert.equal(pageData.usageErrorTransient, undefined);
  });

  test("marks a TRANSIENT usage-half failure with usageErrorTransient while the list renders", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      aggregateUsage: () => {
        throw new Error("db-host exited (code: 1)");
      },
    });

    const pageData = await getSharedAgentSessionsPageData(source, {
      limit: 25,
    });

    assert.equal(pageData.list.total, 2);
    assert.equal(pageData.usage, undefined);
    assert.equal(pageData.usageError, true);
    assert.equal(pageData.usageErrorTransient, true);
  });

  test("serves the usage half from the metadata-only SQL aggregate, not a full-row hydrate", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      aggregateUsage: () =>
        usageAggregate({
          totalSessions: 1,
          harnessSessionCounts: [{ harness: "claude", sessionCount: 1 }],
        }),
    });

    const pageData = await getSharedAgentSessionsPageData(source, {
      statuses: ["completed", "failed"],
      limit: 25,
      offset: 0,
    });

    assert.equal(pageData.usage?.totalSessions, pageData.list.total);
    assert.equal(pageData.usage?.byHarness[0]?.sessionCount, 1);
    const aggregateCalls = source.calls.filter(
      (call) => call.kind === "aggregateUsage"
    );
    assert.equal(aggregateCalls.length, 1);
    assert.deepEqual(aggregateCalls[0]?.aggregateFilters, {
      dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
      statuses: ["completed", "failed"],
    });
    const hydrateCalls = source.calls.filter(
      (call) => call.kind === "loadSyncedSessions"
    );
    assert.equal(hydrateCalls.length, 1);
  });

  test("degrades to the empty combined shape when the source is absent", async () => {
    const pageData = await getSharedAgentSessionsPageData(null);

    assert.equal(pageData.list.total, 0);
    assert.deepEqual(pageData.list.items, []);
    assert.equal(pageData.usage?.totalSessions, 0);
  });

  test("threads the compute target into the list half so pending-upload rows keep their badge", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      pendingOutboxIds: ["session-b"],
    });

    const pageData = await getSharedAgentSessionsPageData(
      source,
      { quality: "all" },
      { computeTargetId: "target-123" }
    );

    const outboxCall = source.calls.find(
      (call) => call.kind === "loadPendingOutboxIds"
    );
    assert.equal(outboxCall?.sourceKey, "agent_sessions:target-123");

    const byId = new Map(pageData.list.items.map((item) => [item.id, item]));
    assert.equal(byId.get("session-b")?.cloudSyncState, "pending");
    assert.equal(byId.get("session-a")?.cloudSyncState, "synced");
  });
});

describe("Repository filter options match the rendered repository (FEA-4299)", () => {
  const repoAlpha = "closedloop-ai/closedloop-ai";
  const repoBeta = "example-org/infrastructure";

  function repoSource() {
    return createFakeSource({
      cursorRows: [
        cursor("s-alpha-1"),
        cursor("s-alpha-2"),
        cursor("s-beta"),
        cursor("s-unknown"),
      ],
      sessions: {
        "s-alpha-1": session({
          id: "s-alpha-1",
          repositoryFullName: repoAlpha,
        }),
        "s-alpha-2": session({
          id: "s-alpha-2",
          repositoryFullName: repoAlpha,
        }),
        "s-beta": session({ id: "s-beta", repositoryFullName: repoBeta }),
        "s-unknown": session({
          id: "s-unknown",
          repositoryFullName: null,
          worktreePath: "workspace/local-checkout/2",
          cwd: "workspace/local-checkout/2",
        }),
      },
    });
  }

  test("every rendered repository is offered as a filter option; folder-only rows are not", async () => {
    const source = repoSource();

    const usage = await getSharedAgentSessionUsage(source, {});
    const optionIds = usage.byRepository
      .map((entry) => entry.repositoryFullName)
      .sort();

    assert.deepEqual(optionIds, [repoBeta, repoAlpha].sort());
    const alphaOption = usage.byRepository.find(
      (entry) => entry.repositoryFullName === repoAlpha
    );
    assert.equal(alphaOption?.sessionCount, 2);
    assert.ok(
      !usage.byRepository.some((entry) =>
        entry.repositoryFullName.includes("local-checkout")
      )
    );

    const list = await getSharedAgentSessions(source, {});
    const renderedRepos = new Set(
      list.items
        .map((item) => item.repositoryFullName)
        .filter((value): value is string => value !== null)
    );
    for (const rendered of renderedRepos) {
      assert.ok(
        optionIds.includes(rendered),
        `rendered repository ${rendered} must be a filter option`
      );
    }
  });

  test("filtering by an offered repository returns exactly the rows that render it", async () => {
    const source = repoSource();

    const filtered = await getSharedAgentSessions(source, {
      repositories: [repoAlpha],
    });

    assert.deepEqual(filtered.items.map((item) => item.id).sort(), [
      "s-alpha-1",
      "s-alpha-2",
    ]);
    for (const item of filtered.items) {
      assert.equal(item.repositoryFullName, repoAlpha);
    }
  });

  test("a folder-only value the filter never offers cannot select the Unknown row", async () => {
    const source = repoSource();

    const filtered = await getSharedAgentSessions(source, {
      repositories: ["workspace/local-checkout/2"],
    });

    assert.deepEqual(filtered.items, []);
  });

  test("repository sort keeps the Unknown row last in both directions", async () => {
    const ascending = await getSharedAgentSessions(repoSource(), {
      sortBy: "repo",
      sortDir: "asc",
    });
    assert.deepEqual(
      ascending.items.map((item) => item.repositoryFullName),
      [repoBeta, repoAlpha, repoAlpha, null]
    );

    const descending = await getSharedAgentSessions(repoSource(), {
      sortBy: "repo",
      sortDir: "desc",
    });
    assert.deepEqual(
      descending.items.map((item) => item.repositoryFullName),
      [repoAlpha, repoAlpha, repoBeta, null]
    );
    assert.equal(ascending.items.at(-1)?.id, "s-unknown");
    assert.equal(descending.items.at(-1)?.id, "s-unknown");
  });
});

function turnItemPreviewText(item: TurnItem): string | null | undefined {
  if ("text" in item) {
    return item.text;
  }
  if ("summary" in item) {
    return item.summary;
  }
  return null;
}
