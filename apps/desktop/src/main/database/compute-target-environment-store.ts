import type { DesktopPrisma } from "./prisma-client.js";
import { WriteQueueClass } from "./write-queue.js";

export async function recordComputeTargetEnvironment(
  prisma: DesktopPrisma,
  computeTargetId: string,
  environmentKey: string
): Promise<void> {
  const now = new Date().toISOString();
  await prisma.write(
    (client) =>
      client.computeTargetEnvironment.upsert({
        where: { computeTargetId },
        create: {
          computeTargetId,
          environmentKey,
          firstSeenAt: now,
          lastSeenAt: now,
        },
        update: { environmentKey, lastSeenAt: now },
      }),
    undefined,
    { class: WriteQueueClass.Bulk }
  );
}
