import { ERROR_EVENT_PATTERN } from "@repo/api/src/agent-session-events";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import type { SessionUsageInput } from "@/app/agent-sessions/service/records";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const committedOrganizations = createCommittedTestOrganizationTracker();

const SESSION_TIMESTAMP = new Date("2026-06-10T09:00:00.000Z");
const BEFORE_WINDOW = new Date("2026-05-01T09:00:00.000Z");
const WINDOW_START = "2026-06-01T00:00:00.000Z";

const SEEDED_SESSION_COUNT = 5;
const WINDOWED_SESSION_COUNT = 4;
const NAMED_TOOL_EVENT_COUNT = 5;
const SEEDED_EVENT_COUNT = 6;
const ERROR_SEED_EVENT_TYPE = "tool_error";
const FOREIGN_TOOL_NAME = "Glob";
const FOREIGN_EVENT_COUNT = 1;

type SeededCorpus = { organizationId: string; foreignOrganizationId: string };

let corpus: SeededCorpus;

beforeAll(async () => {
  if (hasDatabase) {
    corpus = await seedCorpus();
  }
});

afterAll(() => committedOrganizations.cleanup());

describeIfDb("cross-population reconciliation (ISS-9624)", () => {
  it("reconciles the usage summary's total against the list's own total", async () => {
    const summary = await agentSessionsService.getUsageSummary(
      usageInput(corpus.organizationId)
    );
    const list = await agentSessionsService.findSessions(
      usageInput(corpus.organizationId)
    );

    expect(
      summary.totalSessions,
      "the summary cards and the table must describe one population"
    ).toBe(list.total);
    expect(list.total).toBe(SEEDED_SESSION_COUNT);

    const windowedSummary = await agentSessionsService.getUsageSummary(
      usageInput(corpus.organizationId, WINDOW_START)
    );
    const windowedList = await agentSessionsService.findSessions(
      usageInput(corpus.organizationId, WINDOW_START)
    );

    expect(
      windowedSummary.totalSessions,
      "summary and list must window on the same date anchor"
    ).toBe(windowedList.total);
    expect(windowedList.total).toBe(WINDOWED_SESSION_COUNT);
    expect(WINDOWED_SESSION_COUNT).toBeLessThan(SEEDED_SESSION_COUNT);
  });

  it("reconciles the analytics Tool rollup against the event rows it folds", async () => {
    const analytics = await agentSessionsService.getAnalytics(
      usageInput(corpus.organizationId)
    );
    const foldedInvocations = analytics.byTool.reduce(
      (running, tool) => running + tool.invocationCount,
      0
    );
    const { namedToolRows, allRows, sessionsPerTool } = await countEventRows(
      corpus.organizationId
    );

    expect(foldedInvocations).toBe(namedToolRows);
    for (const tool of analytics.byTool) {
      expect(
        tool.sessionCount,
        `distinct sessions invoking ${tool.toolName}`
      ).toBe(sessionsPerTool.get(tool.toolName));
    }
    expect(allRows).toBeGreaterThan(namedToolRows);
    expect(allRows).toBe(SEEDED_EVENT_COUNT);
    expect(namedToolRows).toBe(NAMED_TOOL_EVENT_COUNT);

    expect(analytics.byTool).toEqual([
      { toolName: "Bash", invocationCount: 3, errorCount: 0, sessionCount: 2 },
      { toolName: "Read", invocationCount: 2, errorCount: 1, sessionCount: 1 },
    ]);
    expect(ERROR_EVENT_PATTERN.test(ERROR_SEED_EVENT_TYPE)).toBe(true);

    await expect(
      countEventRowsFor(corpus.foreignOrganizationId),
      "the foreign-org control must exist for its exclusion to mean anything"
    ).resolves.toBe(FOREIGN_EVENT_COUNT);
    expect(
      analytics.byTool.map((tool) => tool.toolName),
      "a fold that lost `artifact.organizationId` folds the foreign event in"
    ).not.toContain(FOREIGN_TOOL_NAME);
  });
});

function usageInput(
  organizationId: string,
  startDate?: string
): SessionUsageInput {
  return { organizationId, filters: { quality: "all", startDate } };
}

async function countEventRows(organizationId: string) {
  return await withDb(async (db) => {
    const scope = { session: { artifact: { organizationId } } };
    const [namedToolRows, allRows, rowsWithTools] = await Promise.all([
      db.agentSessionEvent.count({
        where: { ...scope, toolName: { not: null } },
      }),
      db.agentSessionEvent.count({ where: scope }),
      db.agentSessionEvent.findMany({
        where: { ...scope, toolName: { not: null } },
        distinct: ["toolName", "agentSessionId"],
        select: { toolName: true },
      }),
    ]);
    const sessionsPerTool = new Map<string, number>();
    for (const row of rowsWithTools) {
      if (row.toolName) {
        sessionsPerTool.set(
          row.toolName,
          (sessionsPerTool.get(row.toolName) ?? 0) + 1
        );
      }
    }
    return { allRows, namedToolRows, sessionsPerTool };
  });
}

async function seedCorpus(): Promise<SeededCorpus> {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  const seed = async (
    label: string,
    startedAt: Date = SESSION_TIMESTAMP,
    lastActivityAt: Date = SESSION_TIMESTAMP
  ) =>
    await createTestSessionDetail({
      organizationId,
      userId: user.id,
      label,
      sessionTimestamp: startedAt,
      lastActivityAt,
    });

  const alphaOne = await seed("one");
  const alphaTwo = await seed("two");
  const alphaThree = await seed("three");
  await seed("resumed", BEFORE_WINDOW);
  await seed("archived", BEFORE_WINDOW, BEFORE_WINDOW);

  await withDb((db) =>
    db.agentSessionEvent.createMany({
      data: [
        event(alphaOne, "e1", "tool_use", "Bash"),
        event(alphaOne, "e2", "tool_use", "Bash"),
        event(alphaOne, "e3", ERROR_SEED_EVENT_TYPE, "Read"),
        event(alphaOne, "e4", "tool_use", "Read"),
        event(alphaTwo, "e5", "tool_use", "Bash"),
        event(alphaThree, "e6", "session_start", null),
      ],
    })
  );

  return { organizationId, foreignOrganizationId: await seedForeignOrg() };
}

async function seedForeignOrg(): Promise<string> {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  const session = await createTestSessionDetail({
    organizationId,
    userId: user.id,
    label: "foreign",
    sessionTimestamp: SESSION_TIMESTAMP,
    lastActivityAt: SESSION_TIMESTAMP,
  });

  await withDb((db) =>
    db.agentSessionEvent.createMany({
      data: [event(session, "f1", "tool_use", FOREIGN_TOOL_NAME)],
    })
  );

  return organizationId;
}

async function countEventRowsFor(organizationId: string): Promise<number> {
  return await withDb((db) =>
    db.agentSessionEvent.count({
      where: { session: { artifact: { organizationId } } },
    })
  );
}

function event(
  agentSessionId: string,
  externalEventId: string,
  eventType: string,
  toolName: string | null
) {
  return {
    agentSessionId,
    externalEventId,
    eventType,
    toolName,
    eventCreatedAt: SESSION_TIMESTAMP,
  };
}
