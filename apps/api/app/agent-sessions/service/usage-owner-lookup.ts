import type { BasicUser } from "@repo/api/src/types/user";
import { withDb } from "@repo/database";
import { basicUserSelect } from "@/lib/db-utils";
import { toBasicUser } from "./projections";

export async function buildUsageOwnerMap(
  organizationId: string,
  groups: readonly { userId: string | null }[]
): Promise<Map<string, BasicUser>> {
  const userIds = groups
    .map((group) => group.userId)
    .filter((value): value is string => value != null);
  if (userIds.length === 0) {
    return new Map();
  }
  const users = await withDb((db) =>
    db.user.findMany({
      where: { organizationId, id: { in: userIds } },
      select: basicUserSelect.select,
    })
  );
  return new Map(users.map((user) => [user.id, toBasicUser(user)]));
}
