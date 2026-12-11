import type { BasicUser } from "@repo/api/src/types/user";
import { withDb } from "@repo/database";
import { basicUserSelect } from "@/lib/db-utils";

export async function resolvePeopleMap(
  ids: string[],
  organizationId: string
): Promise<Map<string, BasicUser>> {
  if (ids.length === 0) {
    return new Map();
  }
  const users = await withDb((db) =>
    db.user.findMany({
      where: { id: { in: ids }, organizationId },
      ...basicUserSelect,
    })
  );
  return new Map(users.map((user) => [user.id, user]));
}
