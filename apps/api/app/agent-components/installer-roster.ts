import "server-only";

import type { withDb } from "@repo/database";
import { displayUserName } from "@/lib/user-display-name";
import { isCloudAuthoredRow } from "./identity";

type Db = Parameters<Parameters<typeof withDb>[0]>[0];

export type InstallerRosterRow = {
  metadata?: unknown;
  computeTarget?: { userId: string; isCloudSentinel: boolean } | null;
};

export function installerUserIdsOf(
  rows: readonly InstallerRosterRow[]
): string[] {
  const seen = new Set<string>();
  const userIds: string[] = [];
  for (const row of rows) {
    const userId = row.computeTarget?.userId;
    if (
      userId !== undefined &&
      !(isCloudAuthoredRow(row) || seen.has(userId))
    ) {
      seen.add(userId);
      userIds.push(userId);
    }
  }
  return userIds;
}

export async function resolveInstallerNamesByUserId(
  db: Db,
  organizationId: string,
  userIds: readonly string[]
): Promise<Map<string, string>> {
  const byUserId = new Map<string, string>();
  const distinct = Array.from(new Set(userIds));
  if (distinct.length === 0) {
    return byUserId;
  }
  const users = await db.user.findMany({
    where: { id: { in: distinct }, organizationId },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  for (const user of users) {
    byUserId.set(user.id, displayUserName(user));
  }
  return byUserId;
}

export function namesForUserIds(
  userIds: readonly string[],
  nameByUserId: Map<string, string>
): string[] {
  const names: string[] = [];
  for (const userId of userIds) {
    const name = nameByUserId.get(userId);
    if (name !== undefined) {
      names.push(name);
    }
  }
  return names;
}
