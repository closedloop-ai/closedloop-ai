import { SESSION_MESH_WAKES_PER_AGENT } from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { readPendingWakes } from "./wake";

const organizations = createCommittedTestOrganizationTracker();
const BUSY = "claude:busy-backlog";
const QUIET = "claude:one-waiting";
const HOUR_MS = 3_600_000;

describe.skipIf(!keys().DATABASE_URL)("ISS-14107 pending wakes", () => {
  afterEach(async () => {
    await organizations.cleanup();
  });

  it("gives each session its own oldest wakes, so one session's backlog does not crowd out another's", async () => {
    const organizationId = await organizations.create();
    const user = await createTestUser(organizationId);
    const backlog = SESSION_MESH_WAKES_PER_AGENT * 2;
    const eligible = await seedWakes(organizationId, user.id, [
      ...Array.from({ length: backlog }, () => ({ agentId: BUSY })),
      { agentId: QUIET },
      { agentId: QUIET, wake: false },
      { agentId: QUIET, expired: true },
      { agentId: QUIET, status: "acknowledged" },
    ]);

    const wakes = await readPendingWakes({
      organizationId,
      userId: user.id,
      agentIds: [BUSY, QUIET],
    });

    const order = await deliveryOrder(organizationId);
    const oldest = (agentId: string, count: number) =>
      order
        .filter((row) => row.agentId === agentId && eligible.has(row.messageId))
        .slice(0, count)
        .map((row) => row.messageId);
    expect(wakes).toEqual([
      {
        agentId: BUSY,
        messageIds: oldest(BUSY, SESSION_MESH_WAKES_PER_AGENT),
      },
      { agentId: QUIET, messageIds: oldest(QUIET, 1) },
    ]);
  });
});

async function seedWakes(
  organizationId: string,
  userId: string,
  rows: {
    agentId: string;
    wake?: boolean;
    expired?: boolean;
    status?: string;
  }[]
): Promise<Set<string>> {
  const now = Date.now();
  const seeded = rows.map((row) => ({
    ...row,
    messageId: crypto.randomUUID(),
  }));
  await withDb(async (db) => {
    await db.sessionMeshMessage.createMany({
      data: seeded.map((row, index) => ({
        id: row.messageId,
        organizationId,
        authorUserId: userId,
        idempotencyKey: `wake-${index}`,
        kind: "request",
        repository: "closedloop-ai/closedloop-ai",
        revision: "sha-1",
        summary: "waiting",
        expiresAt: new Date(row.expired ? now - HOUR_MS : now + HOUR_MS),
      })),
    });
    await db.sessionMeshDelivery.createMany({
      data: seeded.map((row) => ({
        organizationId,
        messageId: row.messageId,
        recipientUserId: userId,
        recipientAgentId: row.agentId,
        relevance: { wake: row.wake ?? true },
        ...(row.status ? { status: row.status } : {}),
      })),
    });
  });
  return new Set(
    seeded
      .filter((row) => row.wake !== false && !row.expired && !row.status)
      .map((row) => row.messageId)
  );
}

function deliveryOrder(organizationId: string) {
  return withDb((db) =>
    db.sessionMeshDelivery.findMany({
      where: { organizationId },
      select: { recipientAgentId: true, messageId: true },
      orderBy: { id: "asc" },
    })
  ).then((rows) =>
    rows.map((row) => ({
      agentId: row.recipientAgentId,
      messageId: row.messageId,
    }))
  );
}
