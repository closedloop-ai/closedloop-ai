import type { Prisma } from "@repo/database";

const SESSION_UNIQUE_TIEBREAKER: Prisma.SessionDetailOrderByWithRelationInput =
  { artifactId: "desc" };

export const SESSION_DEFAULT_ORDER_BY: Prisma.SessionDetailOrderByWithRelationInput[] =
  [
    { lastActivityAt: "desc" },
    { sessionStartedAt: "desc" },
    SESSION_UNIQUE_TIEBREAKER,
  ];
