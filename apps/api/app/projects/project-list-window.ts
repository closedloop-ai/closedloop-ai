import type { Prisma } from "@repo/database";

export function projectUpdatedWindow(
  days: number | undefined
): Pick<Prisma.ProjectWhereInput, "updatedAt"> {
  if (days === undefined) {
    return {};
  }
  return {
    updatedAt: { gte: new Date(Date.now() - days * MILLISECONDS_PER_DAY) },
  };
}

const MILLISECONDS_PER_DAY = 86_400_000;
