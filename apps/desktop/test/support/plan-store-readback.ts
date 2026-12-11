import type { DesktopPrisma } from "../../src/main/database/prisma-client.js";

export function readPlanWithVersions(prisma: DesktopPrisma, id: string) {
  return prisma.client.plan.findUnique({
    where: { id },
    include: { versions: { orderBy: { versionNumber: "asc" } } },
  });
}

export function listPlanRows(prisma: DesktopPrisma) {
  return prisma.client.plan.findMany();
}
