import type { DesktopPrisma } from "./prisma-client.js";
import { WriteQueueClass } from "./write-queue.js";

export type CollectorIngestStoreRow = {
  storeKey: string;
  formatVersion: number;
  payload: string;
};

export async function loadCollectorIngestStores(
  prisma: DesktopPrisma
): Promise<CollectorIngestStoreRow[]> {
  return await prisma.client.collectorIngestStore.findMany({
    select: { storeKey: true, formatVersion: true, payload: true },
  });
}

export async function saveCollectorIngestStore(
  prisma: DesktopPrisma,
  storeKey: string,
  formatVersion: number,
  payload: string
): Promise<void> {
  const now = new Date().toISOString();
  await prisma.write(
    (client) =>
      client.collectorIngestStore.upsert({
        where: { storeKey },
        create: { storeKey, formatVersion, payload, updatedAt: now },
        update: { formatVersion, payload, updatedAt: now },
      }),
    undefined,
    { class: WriteQueueClass.Bulk }
  );
}
