import { Harness } from "@repo/api/src/types/agent-component";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  seedBranchWrittenBy,
  seedComputeTargetPair,
  seedSessionCopy,
} from "@/__tests__/support/agent-sessions/logical-session-copies.test-fixtures";
import {
  matching,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  explainAnalyzeStatement,
  relationScans,
} from "@/__tests__/utils/explain-plan";
import { getSessionBranchCounts } from "./session-branch-divisor";

const organizations = createCommittedTestOrganizationTracker();
const STARTED_AT = new Date("2026-11-01T09:00:00.000Z");
const OTHER_SESSION_COUNT = 1000;
const REQUESTED_SESSION_LINK_COUNT = 4;
const ARTIFACT_LINKS_READ = /\bFROM\s+"public"\."artifact_links"/i;

type World = {
  organizationId: string;
  canonical: string;
  fork: string;
};

let world: World;

describe.skipIf(!keys().DATABASE_URL)(
  "getSessionBranchCounts reads the requested sessions' links (ISS-13964 AC11)",
  () => {
    beforeAll(async () => {
      world = await seedWorld();
    });

    afterAll(() => organizations.cleanup());

    it("reads no more links than the requested sessions and their copies hold", async () => {
      const { result, statements } = await observeStatements(() =>
        withDb((db) =>
          getSessionBranchCounts(db, world.organizationId, [
            world.canonical,
            world.fork,
          ])
        )
      );

      expect(result).toEqual(
        new Map([
          [world.canonical, 2],
          [world.fork, 1],
        ])
      );
      const linkReads = matching(statements, ARTIFACT_LINKS_READ);
      expect(linkReads).toHaveLength(1);
      const [linkRead] = linkReads;
      if (!linkRead) {
        throw new Error("the divisor issued no artifact_links read");
      }
      const scans = relationScans(
        await explainAnalyzeStatement(linkRead),
        "artifact_links"
      );
      expect(scans.length).toBeGreaterThan(0);
      const linksRead = scans.reduce(
        (total, scan) =>
          total +
          ((scan["Actual Rows"] ?? 0) + (scan["Rows Removed by Filter"] ?? 0)) *
            (scan["Actual Loops"] ?? 0),
        0
      );
      expect(linksRead).toBeLessThanOrEqual(REQUESTED_SESSION_LINK_COUNT);
    });
  }
);

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const { lower, higher } = await seedComputeTargetPair(
    organizationId,
    owner.id
  );
  const externalId = `iss13964-divisor-${v7()}`;
  const canonical = await seedSessionCopy(organizationId, owner.id, {
    computeTargetId: lower,
    externalSessionId: externalId,
    startedAt: STARTED_AT,
    cost: 1,
    input: 100,
    events: [],
  });
  const copy = await seedSessionCopy(organizationId, owner.id, {
    computeTargetId: higher,
    externalSessionId: externalId,
    startedAt: STARTED_AT,
    cost: 1,
    input: 100,
    events: [],
  });
  const fork = await seedSessionCopy(organizationId, owner.id, {
    computeTargetId: lower,
    externalSessionId: `${externalId}-fork`,
    startedAt: STARTED_AT,
    cost: 1,
    input: 100,
    events: [],
  });
  await seedBranchWrittenBy(organizationId, owner.id, [canonical, copy, fork]);
  await seedBranchWrittenBy(organizationId, owner.id, [copy]);
  const otherSessionIds = await seedOtherSessions(
    organizationId,
    owner.id,
    lower
  );
  await seedBranchWrittenBy(organizationId, owner.id, otherSessionIds);
  await withDb((db) =>
    db.$executeRawUnsafe(
      "ANALYZE artifact_links, session_detail, artifacts, branch_detail"
    )
  );
  return { organizationId, canonical, fork };
}

async function seedOtherSessions(
  organizationId: string,
  ownerId: string,
  computeTargetId: string
): Promise<string[]> {
  const ids = Array.from({ length: OTHER_SESSION_COUNT }, () => v7());
  await withDb(async (db) => {
    await db.artifact.createMany({
      data: ids.map((id, index) => ({
        id,
        organizationId,
        type: ArtifactType.Session,
        name: `iss13964-other-${index}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: ownerId,
      })),
    });
    await db.sessionDetail.createMany({
      data: ids.map((artifactId) => ({
        organizationId,
        artifactId,
        computeTargetId,
        externalSessionId: `iss13964-other-${artifactId}`,
        harness: Harness.Claude,
        sessionStartedAt: STARTED_AT,
        sessionUpdatedAt: STARTED_AT,
        lastActivityAt: STARTED_AT,
      })),
    });
  });
  return ids;
}
