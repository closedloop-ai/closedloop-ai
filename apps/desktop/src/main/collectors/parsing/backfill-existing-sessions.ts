import type { DesktopPrisma } from "../../database/prisma-client.js";

export async function loadExistingSessionIds(
  prisma: DesktopPrisma
): Promise<Set<string> | null> {
  try {
    const rows = await prisma.client.session.findMany({ select: { id: true } });
    return new Set(rows.map((row) => row.id));
  } catch {
    return null;
  }
}
