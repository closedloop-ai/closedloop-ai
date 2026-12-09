import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import type { SessionUsageInput } from "@/app/agent-sessions/service/records";
import { parseDesktopAgentSessionsPayload } from "@/lib/desktop-agent-sessions-schema";
import type { SyncedAgentSession } from "../../../desktop/src/main/agent-sync/agent-session-sync-contract.js";
import {
  addTotals,
  countToolUseEvents,
  sumTokenUsage,
  zeroTotals,
} from "../../../desktop/src/main/session/session-usage-totals.js";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const committedOrganizations = createCommittedTestOrganizationTracker();

const SESSION_STARTED_AT = "2026-06-10T09:00:00.000Z";
const SESSION_UPDATED_AT = "2026-06-10T11:00:00.000Z";
const EVENT_CREATED_AT = "2026-06-10T10:30:00.000Z";

const TARGET_INPUT_TOKENS = 800;
const TARGET_OUTPUT_TOKENS = 100;
const TARGET_CACHE_READ_TOKENS = 1100;
const TARGET_CACHE_WRITE_TOKENS = 40;
const TARGET_SESSION_COUNT = 2;
const TARGET_WIRE_EVENT_COUNT = 6;
const TARGET_TOOL_USES = 4;

const FOREIGN_INPUT_TOKENS = 111;
const FOREIGN_TOOL_NAME = "WebFetch";
const FOREIGN_TOOL_USES = 1;

type SeededCorpus = {
  organizationId: string;
  foreignOrganizationId: string;
  sessions: SyncedAgentSession[];
};

let corpus: SeededCorpus;

beforeAll(async () => {
  if (hasDatabase) {
    corpus = await seedCorpus();
  }
});

afterAll(() => committedOrganizations.cleanup());

describeIfDb("Local vs Cloud session reconciliation (ISS-9624)", () => {
  it("reconciles the desktop token fold against the cloud's persisted totals", async () => {
    const local = corpus.sessions.reduce((totals, session) => {
      addTotals(totals, sumTokenUsage(session));
      return totals;
    }, zeroTotals());
    const summary = await agentSessionsService.getUsageSummary(
      usageInput(corpus.organizationId)
    );

    expect(
      summary.totalInputTokens,
      "the cloud rollup and the desktop list row must describe one session's usage"
    ).toBe(local.inputTokens);
    expect(summary.totalOutputTokens).toBe(local.outputTokens);
    expect(summary.totalCacheReadTokens).toBe(local.cacheReadTokens);
    expect(summary.totalCacheWriteTokens).toBe(local.cacheWriteTokens);

    expect(local.inputTokens).toBe(TARGET_INPUT_TOKENS);
    expect(local.outputTokens).toBe(TARGET_OUTPUT_TOKENS);
    expect(local.cacheReadTokens).toBe(TARGET_CACHE_READ_TOKENS);
    expect(local.cacheWriteTokens).toBe(TARGET_CACHE_WRITE_TOKENS);
    expect(summary.totalSessions).toBe(TARGET_SESSION_COUNT);

    const foreign = await agentSessionsService.getUsageSummary(
      usageInput(corpus.foreignOrganizationId)
    );
    expect(
      foreign.totalInputTokens,
      "the foreign-org control must exist for its exclusion to mean anything"
    ).toBe(FOREIGN_INPUT_TOKENS);
    expect(summary.totalInputTokens).not.toBe(
      TARGET_INPUT_TOKENS + FOREIGN_INPUT_TOKENS
    );
  });

  it("reconciles the desktop tool-use fold against the cloud's Tool rollup", async () => {
    const local = corpus.sessions.reduce(
      (running, session) => running + countToolUseEvents(session.events),
      0
    );
    const analytics = await agentSessionsService.getAnalytics(
      usageInput(corpus.organizationId)
    );
    const cloud = analytics.byTool.reduce(
      (running, tool) => running + tool.invocationCount,
      0
    );

    expect(
      cloud,
      "the Tool rollup and the desktop tool-use counter must fold one event population"
    ).toBe(local);
    expect(local).toBe(TARGET_TOOL_USES);
    expect(TARGET_TOOL_USES).toBeLessThan(TARGET_WIRE_EVENT_COUNT);
    expect(analytics.byTool).toEqual([
      { toolName: "Bash", invocationCount: 3, errorCount: 0, sessionCount: 2 },
      { toolName: "Read", invocationCount: 1, errorCount: 0, sessionCount: 1 },
    ]);

    const foreign = await agentSessionsService.getAnalytics(
      usageInput(corpus.foreignOrganizationId)
    );
    expect(
      foreign.byTool,
      "the foreign-org control must exist for its exclusion to mean anything"
    ).toEqual([
      {
        toolName: FOREIGN_TOOL_NAME,
        invocationCount: FOREIGN_TOOL_USES,
        errorCount: 0,
        sessionCount: 1,
      },
    ]);
    expect(
      analytics.byTool.map((tool) => tool.toolName),
      "a fold that lost `artifact.organizationId` folds the foreign tool in"
    ).not.toContain(FOREIGN_TOOL_NAME);
  });
});

function usageInput(organizationId: string): SessionUsageInput {
  return { organizationId, filters: { quality: "all" } };
}

function buildTargetSessions(): SyncedAgentSession[] {
  return [
    {
      externalSessionId: "iss9624-local-cloud-alpha",
      name: "alpha",
      status: SESSION_STATUS.ACTIVE,
      harness: "claude",
      startedAt: SESSION_STARTED_AT,
      updatedAt: SESSION_UPDATED_AT,
      agents: [],
      events: [
        toolEvent("a1", "Bash"),
        toolEvent("a2", "Bash"),
        toolEvent("a3", "Read"),
        toolEvent("a4", null),
        toolEvent("a5", ""),
      ],
      tokenUsageByModel: [
        {
          model: "claude-opus-4",
          inputTokens: 500,
          outputTokens: 70,
          cacheReadTokens: 900,
          cacheWriteTokens: 30,
          estimatedCostUsd: 1.5,
        },
        {
          model: "gpt-5.5",
          inputTokens: 200,
          outputTokens: 20,
          cacheReadTokens: 100,
          cacheWriteTokens: 5,
          estimatedCostUsd: 0.25,
        },
      ],
    },
    {
      externalSessionId: "iss9624-local-cloud-beta",
      name: "beta",
      status: SESSION_STATUS.ACTIVE,
      harness: "claude",
      startedAt: SESSION_STARTED_AT,
      updatedAt: SESSION_UPDATED_AT,
      agents: [],
      events: [toolEvent("b1", "Bash")],
      tokenUsageByModel: [
        {
          model: "claude-opus-4",
          inputTokens: 30,
          outputTokens: 6,
          cacheReadTokens: 40,
          cacheWriteTokens: 2,
          estimatedCostUsd: 0.1,
        },
        {
          model: "claude-opus-4",
          inputTokens: 70,
          outputTokens: 4,
          cacheReadTokens: 60,
          cacheWriteTokens: 3,
          estimatedCostUsd: 0.2,
        },
      ],
    },
  ];
}

async function seedCorpus(): Promise<SeededCorpus> {
  const sessions = buildTargetSessions();
  const organizationId = await ingestInNewOrganization(sessions, "target");
  return {
    organizationId,
    foreignOrganizationId: await seedForeignOrg(),
    sessions,
  };
}

function seedForeignOrg(): Promise<string> {
  return ingestInNewOrganization(
    [
      {
        externalSessionId: "iss9624-local-cloud-foreign",
        name: "foreign",
        status: SESSION_STATUS.ACTIVE,
        harness: "claude",
        startedAt: SESSION_STARTED_AT,
        updatedAt: SESSION_UPDATED_AT,
        agents: [],
        events: [toolEvent("f1", FOREIGN_TOOL_NAME)],
        tokenUsageByModel: [
          {
            model: "claude-opus-4",
            inputTokens: FOREIGN_INPUT_TOKENS,
            outputTokens: 13,
            cacheReadTokens: 222,
            cacheWriteTokens: 9,
            estimatedCostUsd: 0.4,
          },
        ],
      },
    ],
    "foreign"
  );
}

async function ingestInNewOrganization(
  sessions: SyncedAgentSession[],
  machineName: string
): Promise<string> {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    machineName
  );
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000009624",
    syncMode: AgentSessionSyncMode.Backfill,
    sessionCount: sessions.length,
    sessions,
  });
  if (!parsed.ok) {
    throw new Error(
      `${machineName}: fixture failed the cloud ingress contract: ${parsed.reason}`
    );
  }
  await agentSessionsService.upsertSessions(
    { organizationId, userId: user.id, computeTargetId },
    parsed.payload
  );
  return organizationId;
}

function toolEvent(externalEventId: string, toolName: string | null) {
  return {
    externalEventId,
    eventType: "tool_use",
    toolName,
    createdAt: EVENT_CREATED_AT,
  };
}
