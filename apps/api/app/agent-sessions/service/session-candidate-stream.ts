import type { Prisma } from "@repo/database";

export const SESSION_CANDIDATE_CHUNK_SIZE = 5000;

export const SESSION_CANDIDATE_KEYSET_ORDER_BY: Prisma.SessionDetailOrderByWithRelationInput[] =
  [{ artifactId: "asc" }];
