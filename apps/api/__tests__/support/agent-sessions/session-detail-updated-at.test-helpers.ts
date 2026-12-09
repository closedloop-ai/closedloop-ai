import type { withDb } from "@repo/database";

export const SESSION_DETAIL_DATABASE_TIME_BYPASS =
  "closedloop.database_time_bypass" as const;

type TransactionClient = Parameters<Parameters<typeof withDb.tx>[0]>[0];

export async function allowAppStampedUpdatedAt(
  tx: TransactionClient
): Promise<void> {
  await tx.$executeRaw`SELECT set_config(${SESSION_DETAIL_DATABASE_TIME_BYPASS}, 'on', true)`;
}
