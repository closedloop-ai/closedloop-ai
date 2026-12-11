import { randomUUID } from "node:crypto";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { agentSessionsService } from "@/app/agent-sessions/service";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

async function seedSession(
  organizationId: string,
  userId: string,
  computeTargetId: string,
  externalSessionId: string,
  status: string
): Promise<void> {
  await withDb((db) =>
    db.artifact.create({
      data: {
        createdById: userId,
        name: `ISS-10262 status sort session ${externalSessionId}`,
        organizationId,
        status,
        type: ArtifactType.SESSION,
        session: {
          create: {
            organization: { connect: { id: organizationId } },
            computeTarget: { connect: { id: computeTargetId } },
            errorCount: 0,
            estimatedCost: "0.000000",
            externalSessionId,
            harness: "claude",
            inputTokens: 0,
            lastActivityAt: new Date("2026-06-10T09:00:00.000Z"),
            model: "claude-opus-4",
            outputTokens: 0,
            sessionStartedAt: new Date("2026-06-10T09:00:00.000Z"),
            sessionUpdatedAt: new Date("2026-06-10T09:00:00.000Z"),
          },
        },
      },
      select: { id: true },
    })
  );
}

describeIfDb("ISS-13971 Sessions status sort against real Postgres", () => {
  it("sorts a residual `waiting` literal and an unrecognized spelling with Active, as their pills render", async () => {
    await committedOrganizations.run(async () => {
      const organizationId = await committedOrganizations.create();
      const user = await createTestUser(organizationId);
      const computeTarget = await withDb((db) =>
        db.computeTarget.create({
          data: {
            machineName: "iss10262-status-sort-machine",
            organizationId,
            platform: "darwin",
            userId: user.id,
          },
          select: { id: true },
        })
      );

      const suffix = randomUUID().slice(0, 8);
      const active = `iss10262-active-${suffix}`;
      const error = `iss10262-error-${suffix}`;
      const inactive = `iss10262-inactive-${suffix}`;
      const waitingLiteral = `iss10262-waiting-${suffix}`;
      const unrecognized = `iss10262-unrecognized-${suffix}`;

      await seedSession(
        organizationId,
        user.id,
        computeTarget.id,
        active,
        SESSION_STATUS.ACTIVE
      );
      await seedSession(
        organizationId,
        user.id,
        computeTarget.id,
        error,
        SESSION_STATUS.ERROR
      );
      await seedSession(
        organizationId,
        user.id,
        computeTarget.id,
        inactive,
        SESSION_STATUS.INACTIVE
      );
      await seedSession(
        organizationId,
        user.id,
        computeTarget.id,
        waitingLiteral,
        "waiting"
      );
      await seedSession(
        organizationId,
        user.id,
        computeTarget.id,
        unrecognized,
        "some-future-status"
      );

      const ascending = await agentSessionsService.findSessions({
        organizationId,
        filters: { sortBy: "status", sortDir: "asc", quality: "all" },
      });
      expect(ascending.items.map((item) => item.externalSessionId)).toEqual([
        error,
        inactive,
        waitingLiteral,
        unrecognized,
        active,
      ]);

      const descending = await agentSessionsService.findSessions({
        organizationId,
        filters: { sortBy: "status", sortDir: "desc", quality: "all" },
      });
      expect(descending.items.map((item) => item.externalSessionId)).toEqual([
        waitingLiteral,
        unrecognized,
        active,
        inactive,
        error,
      ]);
    });
  });
});
