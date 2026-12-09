import { Prisma } from "@repo/database";

export function rankCaseSql(
  subject: Prisma.Sql,
  ranks: ReadonlyMap<string, number>,
  miss: number | null
): Prisma.Sql {
  if (ranks.size === 0) {
    return Prisma.sql`${miss}::int`;
  }
  const arms = [...ranks].map(
    ([value, rank]) => Prisma.sql`WHEN ${value} THEN ${rank}`
  );
  return Prisma.sql`(CASE ${subject} ${Prisma.join(arms, " ")} ELSE ${miss} END)::int`;
}
