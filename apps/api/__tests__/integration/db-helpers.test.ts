import { randomUUID } from "node:crypto";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createCommittedTestOrganizationTracker,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import { usersService } from "@/app/users/service";

const hasDatabase = !!keys().DATABASE_URL;

describe.skipIf(!hasDatabase)("autoRollbackTransaction integration", () => {
  const testOrgs = createCommittedTestOrganizationTracker();

  afterEach(() => testOrgs.cleanup());

  it("rolls back a real service write made through the ambient withDb context", async () => {
    const unique = randomUUID();
    const userId = await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      testOrgs.track(organizationId);
      const user = await usersService.create({
        clerkId: `clerk_iss14452_rollback_${unique}`,
        organizationId,
        email: `rollback+${unique}@example.com`,
        firstName: "Rollback",
        lastName: "Test",
      });

      const found = await withDb((db) =>
        db.user.findUnique({ where: { id: user.id } })
      );
      expect(found?.id).toBe(user.id);
      return user.id;
    });

    const found = await withDb((db) =>
      db.user.findUnique({ where: { id: userId } })
    );
    expect(found).toBeNull();
  });
});
