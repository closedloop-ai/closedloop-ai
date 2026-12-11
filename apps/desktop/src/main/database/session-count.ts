import type { DesktopPrismaReader } from "./prisma-client.js";

export async function countSqliteSessions(
  reader: DesktopPrismaReader,
  clause = "",
  params: readonly unknown[] = []
): Promise<number> {
  const rows = await reader.$queryRawUnsafe<{ count: number | bigint }[]>(
    `SELECT COUNT(*) AS count FROM sessions s ${clause}`,
    ...params
  );
  return Number(rows[0]?.count ?? 0);
}
