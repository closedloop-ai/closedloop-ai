import { withDb } from "@repo/database";
import {
  CLAIRE_EVENT_RETENTION_MS,
  CLAIRE_EXPIRED_ARTIFACT_GRACE_MS,
} from "./policy";

const BATCH_SIZE = 500;
const MAX_BATCHES = 20;

export const claireRetentionService = {
  async sweep(now = new Date()) {
    const artifactCutoff = new Date(
      now.getTime() - CLAIRE_EXPIRED_ARTIFACT_GRACE_MS
    );
    const eventCutoff = new Date(now.getTime() - CLAIRE_EVENT_RETENTION_MS);
    const deleted = { artifacts: 0, events: 0 };
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const counts = await withDb(async (db) => {
        const [artifacts, events] = await Promise.all([
          db.claireArtifact.findMany({
            where: { expiresAt: { lt: artifactCutoff } },
            select: { id: true, organizationId: true },
            orderBy: { expiresAt: "asc" },
            take: BATCH_SIZE,
          }),
          db.claireEvent.findMany({
            where: { createdAt: { lt: eventCutoff } },
            select: { id: true, organizationId: true },
            orderBy: { createdAt: "asc" },
            take: BATCH_SIZE,
          }),
        ]);
        const [removedArtifacts, removedEvents] = await Promise.all([
          artifacts.length === 0
            ? { count: 0 }
            : db.claireArtifact.deleteMany({
                where: { OR: artifacts, expiresAt: { lt: artifactCutoff } },
              }),
          events.length === 0
            ? { count: 0 }
            : db.claireEvent.deleteMany({
                where: { OR: events, createdAt: { lt: eventCutoff } },
              }),
        ]);
        return {
          artifacts: removedArtifacts.count,
          events: removedEvents.count,
          full: artifacts.length === BATCH_SIZE || events.length === BATCH_SIZE,
        };
      });
      deleted.artifacts += counts.artifacts;
      deleted.events += counts.events;
      if (!counts.full) {
        return { ...deleted, hasMore: false };
      }
    }
    return { ...deleted, hasMore: true };
  },
};
