import { withDb } from "@repo/database";
import { githubIssueSyncWorker } from "./worker";

export const githubIssueSyncRecoveryService = {
  async run(deadline = Date.now() + 240_000) {
    const visited: string[] = [];
    while (Date.now() < deadline) {
      const next = await withDb((db) =>
        db.gitHubIssueSyncConfig.findFirst({
          where: {
            enabled: true,
            ...(visited.length
              ? { organizationId: { notIn: [...visited] } }
              : {}),
          },
          orderBy: [
            { lastRecoveryAt: { sort: "asc", nulls: "first" } },
            { organizationId: "asc" },
          ],
          select: { organizationId: true },
        })
      );
      if (!next) {
        break;
      }
      visited.push(next.organizationId);
      await withDb((db) =>
        db.gitHubIssueSyncConfig.updateMany({
          where: { organizationId: next.organizationId },
          data: { lastRecoveryAt: new Date() },
        })
      );
      await githubIssueSyncWorker.run(
        next.organizationId,
        Math.min(deadline, Date.now() + 15_000)
      );
    }
    return { organizations: visited.length };
  },
};
