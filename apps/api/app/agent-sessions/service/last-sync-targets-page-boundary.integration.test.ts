import { randomUUID } from "node:crypto";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  buildLastSyncTargetsQuery,
  LAST_SYNC_TARGET_PAGE_SIZE,
} from "./last-sync-targets";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const CORPUS = LAST_SYNC_TARGET_PAGE_SIZE * 2;

const TIED_AT = new Date("2026-06-26T00:00:00.000Z");

const NULL_WATERMARK_CORPUS = 7;

describeIfDb(
  "ISS-10165 — lastSyncTargets page boundary (real Postgres)",
  () => {
    it("delivers each tied target exactly once across two adjacent pages read under different plans", async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const machineSuffix = randomUUID().replaceAll("-", "").slice(0, 8);

      const seededIds = await withDb(async (db) => {
        const ids: string[] = [];
        for (let index = 0; index < CORPUS; index++) {
          const target = await db.computeTarget.create({
            data: {
              organizationId,
              userId: user.id,
              machineName: `tied-${machineSuffix}-${String(CORPUS - index).padStart(3, "0")}`,
              platform: "darwin",
              isOnline: true,
              lastSeenAt: TIED_AT,
              lastAgentSessionSyncAt: TIED_AT,
              lastAgentSessionSyncAttemptAt: TIED_AT,
            },
            select: { id: true },
          });
          ids.push(target.id);
        }
        return ids;
      });

      const query = buildLastSyncTargetsQuery({ organizationId, filters: {} });

      const readPage = async (skip: number, sequentialScans: boolean) =>
        await withDb.tx(async (db) => {
          const setting = sequentialScans ? "on" : "off";
          await db.$executeRawUnsafe(`SET LOCAL enable_seqscan = ${setting}`);
          const [applied] = await db.$queryRaw<{ seqscan: string }[]>(
            Prisma.sql`SELECT current_setting('enable_seqscan') AS seqscan`
          );
          if (applied?.seqscan !== setting) {
            throw new Error(
              `planner isolation did not take effect (enable_seqscan=${applied?.seqscan}, wanted ${setting}) — both pages would be read under the same plan and this suite would report a guarantee it is no longer testing`
            );
          }
          return await db.computeTarget.findMany({ ...query, skip });
        });

      try {
        const firstPage = await readPage(0, true);
        const secondPage = await readPage(LAST_SYNC_TARGET_PAGE_SIZE, false);

        const servedIds = [...firstPage, ...secondPage].map((row) => row.id);
        expect([...servedIds].sort()).toEqual([...new Set(servedIds)].sort());
        expect([...servedIds].sort()).toEqual([...seededIds].sort());
      } finally {
        await withDb(async (db) => {
          await db.computeTarget.deleteMany({ where: { organizationId } });
          await db.user.deleteMany({ where: { organizationId } });
          await db.organization.deleteMany({ where: { id: organizationId } });
        });
      }
    });
  }
);

describeIfDb(
  "ISS-10851 — never-synced targets sort last (real Postgres)",
  () => {
    it("ranks the one target with a real watermark ahead of the never-synced majority", async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const machineSuffix = randomUUID().replaceAll("-", "").slice(0, 8);

      const syncedId = await withDb(async (db) => {
        let stampedId = "";
        for (let index = 0; index < NULL_WATERMARK_CORPUS; index++) {
          const hasWatermark = index === NULL_WATERMARK_CORPUS - 1;
          const target = await db.computeTarget.create({
            data: {
              organizationId,
              userId: user.id,
              machineName: `nullws-${machineSuffix}-${String(index).padStart(3, "0")}`,
              platform: "darwin",
              isOnline: true,
              lastSeenAt: TIED_AT,
              lastAgentSessionSyncAt: hasWatermark ? TIED_AT : null,
              lastAgentSessionSyncAttemptAt: hasWatermark ? TIED_AT : null,
            },
            select: { id: true },
          });
          if (hasWatermark) {
            stampedId = target.id;
          }
        }
        return stampedId;
      });

      try {
        const query = buildLastSyncTargetsQuery({
          organizationId,
          filters: {},
        });
        const page = await withDb((db) => db.computeTarget.findMany(query));

        expect(page).toHaveLength(NULL_WATERMARK_CORPUS);
        expect(page[0]?.id).toBe(syncedId);
        expect(
          page
            .slice(1)
            .every((row) => row.lastAgentSessionSyncAttemptAt === null)
        ).toBe(true);
      } finally {
        await withDb(async (db) => {
          await db.computeTarget.deleteMany({ where: { organizationId } });
          await db.user.deleteMany({ where: { organizationId } });
          await db.organization.deleteMany({ where: { id: organizationId } });
        });
      }
    });
  }
);
