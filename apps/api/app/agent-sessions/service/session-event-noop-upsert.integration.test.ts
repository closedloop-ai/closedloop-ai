import { randomUUID } from "node:crypto";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { requireScanNode } from "@repo/database/__tests__/test-helpers/explain-plan";
import { purgeFixtureOrganizations } from "@repo/database/__tests__/test-helpers/planner-fixture";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explainCapturedStatement } from "@/__tests__/support/captured-statement-plan.test-helpers";
import {
  matching,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { withFixtureRawClient } from "@/__tests__/utils/fixture-db";
import { fetchEventTypeBuckets } from "@/app/insights/service/event-queries";
import type { InsightsScopeContext } from "@/app/insights/service/scope";
import { persistSessionEventRows } from "./session-event-persistence";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const FIXTURE_CLERK_PREFIX = "org_iss13153_noop_";
const EVENTS_TABLE = "agent_session_events";
const EVENTS_TABLE_PATTERN = /agent_session_events/;
const INDEX_ONLY_SCAN = "Index Only Scan";
const HEAP_FETCHES_RE = /Heap Fetches: (\d+)/;
const WINDOW_START = new Date("2026-06-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-06-30T00:00:00.000Z");
const PLAN_SESSIONS = 40;
const EVENTS_PER_SESSION = 50;

type SessionEvents = SyncedAgentSession["events"];

describeIfDb("session event re-sync without rewrites (ISS-13153)", () => {
  beforeAll(purge);
  afterAll(purge);

  it("rewrites only the events whose values changed", async () => {
    const { sessionIds } = await seed(1);
    const [sessionId] = sessionIds;
    const sent = buildEvents(sessionId);
    await persist(sessionId, sent);
    const before = await readEvents(sessionId);

    const resent: SessionEvents = sent.map((event, n) => {
      if (n === 0) {
        return { ...event, eventType: "error" };
      }
      if (n === 1) {
        return { ...event, toolName: "Edit" };
      }
      if (n === 2) {
        return { ...event, agentExternalId: null };
      }
      if (n === 3) {
        return { ...event, createdAt: WINDOW_END.toISOString() };
      }
      return event;
    });
    resent.push({
      agentExternalId: "agent-new",
      createdAt: WINDOW_START.toISOString(),
      eventType: "message",
      externalEventId: `${sessionId}-new`,
      toolName: null,
    });
    await persist(sessionId, resent);
    const after = await readEvents(sessionId);

    expect(after.map(toStored).sort(byExternalId)).toEqual(
      resent.map(toStored).sort(byExternalId)
    );
    const rewritten = after
      .filter((row) => {
        const prior = before.find(
          (old) => old.externalEventId === row.externalEventId
        );
        return prior !== undefined && prior.xmin !== row.xmin;
      })
      .map((row) => row.externalEventId)
      .sort();
    expect(rewritten).toEqual(
      [0, 1, 2, 3].map((n) => sent[n].externalEventId).sort()
    );
  });

  it("keeps the insights event read index-only after an unchanged re-sync", async () => {
    const { ctx, sessionIds } = await seed(PLAN_SESSIONS);
    const sentBySession = sessionIds.map((id) => buildEvents(id));
    for (const [index, sessionId] of sessionIds.entries()) {
      await persist(sessionId, sentBySession[index]);
    }
    await withFixtureRawClient("the ISS-13153 fixture VACUUM", (client) =>
      client.$executeRawUnsafe(
        `VACUUM (ANALYZE) ${EVENTS_TABLE}, session_detail, artifacts`
      )
    );
    for (const [index, sessionId] of sessionIds.entries()) {
      await persist(sessionId, sentBySession[index]);
    }

    const observed = await observeStatements(() =>
      fetchEventTypeBuckets(ctx, WINDOW_START, WINDOW_END)
    );
    expect(
      observed.result.reduce((total, bucket) => total + bucket.value, 0)
    ).toBe(PLAN_SESSIONS * EVENTS_PER_SESSION);
    const [statement] = matching(observed.statements, EVENTS_TABLE_PATTERN);
    const scan = requireScanNode(
      await explainCapturedStatement(
        statement,
        "ISS-13153 fetchEventTypeBuckets"
      ),
      EVENTS_TABLE
    );
    expect(scan).toContain(INDEX_ONLY_SCAN);
    expect(scan.match(HEAP_FETCHES_RE)?.[1]).toBe("0");
  });
});

function buildEvents(sessionId: string): SessionEvents {
  return Array.from({ length: EVENTS_PER_SESSION }, (_unused, n) => ({
    agentExternalId: n % 2 === 0 ? `agent-${n % 3}` : null,
    createdAt: new Date(WINDOW_START.getTime() + n * 3_600_000).toISOString(),
    eventType: n % 2 === 0 ? "message" : "tool_use",
    externalEventId: `${sessionId}-${n}`,
    toolName: n % 2 === 0 ? null : "Read",
  }));
}

function persist(sessionId: string, events: SessionEvents): Promise<void> {
  return withDb.tx((tx) => persistSessionEventRows(tx, sessionId, events));
}

function readEvents(sessionId: string) {
  return withDb(
    (db) =>
      db.$queryRaw<
        {
          agentExternalId: string | null;
          eventCreatedAt: Date;
          eventType: string;
          externalEventId: string;
          toolName: string | null;
          xmin: string;
        }[]
      >`
      SELECT agent_external_id AS "agentExternalId",
        event_created_at AS "eventCreatedAt", event_type AS "eventType",
        external_event_id AS "externalEventId", tool_name AS "toolName",
        xmin::text AS xmin
      FROM agent_session_events
      WHERE agent_session_id = ${sessionId}::uuid
    `
  );
}

function toStored(event: {
  agentExternalId?: string | null;
  createdAt?: string;
  eventCreatedAt?: Date;
  eventType: string;
  externalEventId: string;
  toolName?: string | null;
}) {
  return {
    agentExternalId: event.agentExternalId ?? null,
    eventCreatedAt: (
      event.eventCreatedAt ?? new Date(event.createdAt ?? "")
    ).toISOString(),
    eventType: event.eventType,
    externalEventId: event.externalEventId,
    toolName: event.toolName ?? null,
  };
}

function byExternalId(
  left: { externalEventId: string },
  right: { externalEventId: string }
): number {
  return left.externalEventId < right.externalEventId ? -1 : 1;
}

async function seed(
  sessions: number
): Promise<{ ctx: InsightsScopeContext; sessionIds: string[] }> {
  const organizationId = await createTestOrganization({
    clerkId: `${FIXTURE_CLERK_PREFIX}${randomUUID()}`,
  });
  const user = await createTestUser(organizationId);
  const sessionIds = Array.from({ length: sessions }, () => randomUUID());
  await withDb(async (db) => {
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: `iss13153-noop-${organizationId}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.artifact.createMany({
      data: sessionIds.map((id, s) => ({
        id,
        organizationId,
        type: ArtifactType.SESSION,
        name: `iss13153-noop-session-${s}`,
        status: SESSION_STATUS.INACTIVE,
      })),
    });
    await db.sessionDetail.createMany({
      data: sessionIds.map((artifactId) => ({
        organizationId,
        artifactId,
        computeTargetId: computeTarget.id,
        externalSessionId: `iss13153-noop-${artifactId}`,
        harness: "claude",
        sessionStartedAt: WINDOW_START,
        sessionUpdatedAt: WINDOW_START,
        lastActivityAt: WINDOW_END,
      })),
    });
  });
  return {
    ctx: { organizationId, userId: user.id, scope: InsightsScope.Org },
    sessionIds,
  };
}

function purge(): Promise<void> {
  const selector = "SELECT id FROM organizations WHERE clerk_id LIKE $1 || '%'";
  const scope = `(${selector})`;
  const sessions = `(SELECT id FROM artifacts WHERE organization_id IN ${scope})`;
  return withFixtureRawClient("the ISS-13153 fixture purge", (client) =>
    purgeFixtureOrganizations(client, {
      selector,
      leafDeletes: [
        `DELETE FROM ${EVENTS_TABLE} WHERE agent_session_id IN ${sessions}`,
        `DELETE FROM session_detail WHERE artifact_id IN ${sessions}`,
        `DELETE FROM artifacts WHERE organization_id IN ${scope}`,
        `DELETE FROM compute_targets WHERE organization_id IN ${scope}`,
        `DELETE FROM users WHERE organization_id IN ${scope}`,
      ],
      values: [FIXTURE_CLERK_PREFIX],
      label: `${FIXTURE_CLERK_PREFIX} fixture sweep failed`,
    })
  );
}
