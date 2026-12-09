import type { Prisma } from "@repo/database";

export const ACTIVE_ORGANIZATION_WHERE = {
  active: true,
} as const satisfies Prisma.OrganizationWhereInput;
