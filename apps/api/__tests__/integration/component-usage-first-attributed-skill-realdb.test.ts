import { randomUUID } from "node:crypto";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { persistSessionComponentUsage } from "../../app/agent-sessions/service/component-usage";
import { syncedComponentUsageSchema } from "../../lib/desktop-agent-sessions-schema";

const ORG_ID = randomUUID();
const USER_ID = randomUUID();
const COMPUTE_TARGET_ID = randomUUID();
const SESSION_ID = randomUUID();

const ATTRIBUTED_SKILL = "cl-produce";
const OTHER_SKILL = "logical-qa";

function sessionWith(
  components: readonly Record<string, unknown>[]
): SyncedAgentSession {
  return {
    components: components.map((c) => syncedComponentUsageSchema.parse(c)),
  } as SyncedAgentSession;
}

function usage(componentKey: string, extra: Record<string, unknown> = {}) {
  return {
    componentKind: "skill",
    componentKey,
    invocations: 3,
    errorCount: 0,
    gitBranch: null,
    ...extra,
  };
}

async function readFlags(): Promise<Record<string, boolean | null>> {
  return await withDb(async (db) => {
    const rows = await db.agentComponentSessionUsage.findMany({
      where: { agentSessionId: SESSION_ID },
      select: { componentKey: true, isFirstAttributedSkill: true },
      orderBy: { componentKey: "asc" },
    });
    return Object.fromEntries(
      rows.map((r) => [r.componentKey, r.isFirstAttributedSkill])
    );
  });
}

beforeAll(async () => {
  await withDb(async (db) => {
    await db.organization.create({
      data: {
        id: ORG_ID,
        clerkId: `clerk_org_${ORG_ID}`,
        name: "ISS-7259 RealDB Org",
        slug: `iss7259-${ORG_ID}`,
      },
      select: { id: true },
    });
    await db.user.create({
      data: {
        id: USER_ID,
        organizationId: ORG_ID,
        clerkId: `clerk_user_${USER_ID}`,
        email: "iss7259@example.com",
      },
      select: { id: true },
    });
    await db.computeTarget.create({
      data: {
        id: COMPUTE_TARGET_ID,
        organizationId: ORG_ID,
        userId: USER_ID,
        machineName: "iss7259-machine",
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.artifact.create({
      data: {
        id: SESSION_ID,
        organizationId: ORG_ID,
        type: "SESSION",
        name: "ISS-7259 session",
        slug: `iss7259-session-${SESSION_ID.slice(0, 8)}`,
        status: "active",
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId: ORG_ID,
        artifactId: SESSION_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        externalSessionId: `ext-${SESSION_ID}`,
        harness: "claude",
        sessionStartedAt: new Date("2026-01-01T00:00:00Z"),
        sessionUpdatedAt: new Date("2026-01-01T01:00:00Z"),
        lastActivityAt: new Date("2026-01-01T01:00:00Z"),
      },
      select: { artifactId: true },
    });
  });
});

afterAll(async () => {
  await withDb(async (db) => {
    await db.agentComponentSessionUsage.deleteMany({
      where: { agentSessionId: SESSION_ID },
    });
    await db.sessionDetail.deleteMany({ where: { artifactId: SESSION_ID } });
    await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
    await db.computeTarget.deleteMany({ where: { organizationId: ORG_ID } });
    await db.user.deleteMany({ where: { organizationId: ORG_ID } });
    await db.organization.deleteMany({ where: { id: ORG_ID } });
  });
});

describe("ISS-7259 isFirstAttributedSkill round-trip (real Postgres)", () => {
  it("survives the write and is readable back on the attributed row alone", async () => {
    await withDb.tx(async (tx) => {
      await persistSessionComponentUsage(
        tx,
        COMPUTE_TARGET_ID,
        SESSION_ID,
        sessionWith([
          usage(ATTRIBUTED_SKILL, { isFirstAttributedSkill: true }),
          usage(OTHER_SKILL),
        ])
      );
    });

    expect(await readFlags()).toEqual({
      [ATTRIBUTED_SKILL]: true,
      [OTHER_SKILL]: null,
    });
  });

  it("moves the flag on re-sync rather than freezing it on the first row", async () => {
    await withDb.tx(async (tx) => {
      await persistSessionComponentUsage(
        tx,
        COMPUTE_TARGET_ID,
        SESSION_ID,
        sessionWith([
          usage(ATTRIBUTED_SKILL),
          usage(OTHER_SKILL, { isFirstAttributedSkill: true }),
        ])
      );
    });

    expect(await readFlags()).toEqual({
      [ATTRIBUTED_SKILL]: null,
      [OTHER_SKILL]: true,
    });
  });
});
