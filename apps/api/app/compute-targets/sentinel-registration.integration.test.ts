import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { computeTargetsService } from "./service";

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14363: sentinel name collisions in PostgreSQL",
  () => {
    it.each([undefined, null, "sentinel-collision-gateway"])(
      "preserves the device name and sentinel data with gateway %s",
      async (gatewayId) => {
        await autoRollbackTransaction(async () => {
          const organizationId = await createTestOrganization();
          const user = await createTestUser(organizationId);
          const sentinel = await withDb((db) =>
            db.computeTarget.create({
              data: {
                organizationId,
                userId: user.id,
                machineName: "__cloud_sentinel__",
                platform: "cloud",
                isCloudSentinel: true,
              },
            })
          );
          const payload = {
            machineName: sentinel.machineName,
            platform: "darwin",
            capabilities: {},
            supportedOperations: [],
            ...(gatewayId === undefined ? {} : { gatewayId }),
          };

          const first = await computeTargetsService.register(
            organizationId,
            user.id,
            payload
          );
          const second = await computeTargetsService.register(
            organizationId,
            user.id,
            payload
          );
          const rows = await withDb((db) =>
            db.computeTarget.findMany({
              where: { organizationId, userId: user.id },
            })
          );

          expect(first.ok).toBe(true);
          if (!first.ok) {
            throw new Error("Registration failed");
          }
          expect(first.value.id).not.toBe(sentinel.id);
          expect(first.value.machineName).toBe(payload.machineName);
          expect(second).toMatchObject({
            ok: true,
            value: { id: first.value.id },
          });
          expect(rows).toHaveLength(2);
          expect(rows.find((row) => row.id === sentinel.id)).toMatchObject({
            isCloudSentinel: true,
            platform: "cloud",
            isOnline: false,
            gatewayId: null,
          });
          expect(rows.find((row) => row.id === first.value.id)).toMatchObject({
            isCloudSentinel: false,
            machineName: payload.machineName,
          });
        });
      },
      10_000
    );
  }
);
