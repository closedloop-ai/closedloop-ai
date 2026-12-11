import "server-only";

import { withDb } from "@repo/database";

export const desktopBootstrapSchemaReadinessService = {
  async isReady(): Promise<boolean> {
    return await withDb(async (db) => {
      await db.desktopBootstrapCode.findFirst({
        select: {
          consumedAt: true,
          organizationClerkId: true,
          completedAt: true,
        },
      });
      return true;
    }).catch(() => false);
  },
};
