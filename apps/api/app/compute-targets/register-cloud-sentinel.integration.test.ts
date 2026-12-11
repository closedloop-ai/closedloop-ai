import { randomUUID } from "node:crypto";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { computeTargetsService } from "./service";

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14363 register never binds a Desktop to the cloud sentinel",
  () => {
    const organizations = createCommittedTestOrganizationTracker();
    afterEach(() => organizations.cleanup());

    async function seedSentinelOwner(
      held: { machineName?: string; gatewayId?: string } = {}
    ) {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const sentinel = await withDb((db) =>
        db.computeTarget.create({
          data: {
            organizationId,
            userId: user.id,
            machineName: held.machineName ?? SENTINEL_MACHINE_NAME,
            gatewayId: held.gatewayId ?? null,
            platform: "cloud",
            isCloudSentinel: true,
            isOnline: false,
          },
        })
      );
      return { organizationId, userId: user.id, sentinel };
    }

    function readTarget(id: string) {
      return withDb((db) =>
        db.computeTarget.findUniqueOrThrow({
          where: { id },
          select: {
            id: true,
            isCloudSentinel: true,
            isOnline: true,
            gatewayId: true,
            platform: true,
          },
        })
      );
    }

    it.each([
      ["without a gateway id", undefined],
      ["with a gateway id", randomUUID()],
    ])(
      "a colliding machine name registered %s gets its own target",
      async (_label, gatewayId) => {
        const { organizationId, userId, sentinel } = await seedSentinelOwner();
        const payload = {
          machineName: SENTINEL_MACHINE_NAME,
          platform: "darwin",
          supportedOperations: [],
          ...(gatewayId ? { gatewayId } : {}),
        };

        const first = await computeTargetsService.register(
          organizationId,
          userId,
          payload
        );
        const again = await computeTargetsService.register(
          organizationId,
          userId,
          payload
        );

        expect(first.ok && again.ok).toBe(true);
        if (!(first.ok && again.ok)) {
          return;
        }
        expect(first.value.id).not.toBe(sentinel.id);
        expect(first.value.machineName).toBe(SENTINEL_MACHINE_NAME);
        expect(again.value.id).toBe(first.value.id);
        await expect(readTarget(first.value.id)).resolves.toMatchObject({
          isCloudSentinel: false,
          platform: "darwin",
          gatewayId: gatewayId ?? null,
        });
        await expect(readTarget(sentinel.id)).resolves.toEqual({
          id: sentinel.id,
          isCloudSentinel: true,
          isOnline: false,
          gatewayId: null,
          platform: "cloud",
        });
      }
    );

    it("a gateway id a sentinel already holds goes to the Desktop's own target", async () => {
      const gatewayId = randomUUID();
      const { organizationId, userId, sentinel } = await seedSentinelOwner({
        machineName: "laptop",
        gatewayId,
      });

      const registered = await computeTargetsService.register(
        organizationId,
        userId,
        {
          machineName: "laptop-2",
          platform: "darwin",
          supportedOperations: [],
          gatewayId,
        }
      );

      expect(registered.ok).toBe(true);
      if (!registered.ok) {
        return;
      }
      expect(registered.value.id).not.toBe(sentinel.id);
      await expect(readTarget(registered.value.id)).resolves.toMatchObject({
        isCloudSentinel: false,
        gatewayId,
      });
      await expect(readTarget(sentinel.id)).resolves.toMatchObject({
        isCloudSentinel: true,
        gatewayId: null,
      });
    });

    it("a gateway conflict with another user leaves the sentinel alone", async () => {
      const { organizationId, userId, sentinel } = await seedSentinelOwner();
      const otherUser = await createTestUser(organizationId);
      const gatewayId = randomUUID();
      await computeTargetsService.register(organizationId, otherUser.id, {
        machineName: "other-laptop",
        platform: "darwin",
        supportedOperations: [],
        gatewayId,
      });

      const refused = await computeTargetsService.register(
        organizationId,
        userId,
        {
          machineName: SENTINEL_MACHINE_NAME,
          platform: "darwin",
          supportedOperations: [],
          gatewayId,
        }
      );

      expect(refused).toEqual({ ok: false, error: "gateway_conflict" });
      await expect(readMachineName(sentinel.id)).resolves.toBe(
        SENTINEL_MACHINE_NAME
      );
    });
  }
);

function readMachineName(id: string) {
  return withDb((db) =>
    db.computeTarget
      .findUniqueOrThrow({ where: { id }, select: { machineName: true } })
      .then((row) => row.machineName)
  );
}

const SENTINEL_MACHINE_NAME = "__cloud_sentinel__";
