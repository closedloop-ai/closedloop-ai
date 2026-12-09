import { UsageAssociationMethod } from "@repo/api/src/types/attribution-evidence";
import { Prisma, withDb } from "@repo/database";
import type { UsageProof } from "@repo/lib/allocation/allocation-contract";
import { associationCtes } from "@repo/lib/allocation/sql/association";
import { z } from "zod";
import { readSessionAllocationInputs } from "@/app/agent-sessions/service/attribution/session-allocation-service";
import { sessionUnitsSql } from "@/app/agent-sessions/service/attribution/session-allocation-statement";

const proofRowSchema = z.object({
  sourceKey: z.string(),
  recipientKey: z.string(),
  tokens: z.string(),
  method: z.enum(Object.values(UsageAssociationMethod)),
});

export async function sessionAllocationProofs(session: {
  organizationId: string;
  agentSessionId: string;
}): Promise<UsageProof[]> {
  const { inputs } = await readSessionAllocationInputs(session, undefined);
  const rows = await withDb((db) =>
    db.$queryRaw<unknown[]>(Prisma.sql`
      ${sessionUnitsSql(session, { ...inputs, window: {} })},
      ${Prisma.raw(associationCtes)}
      SELECT source_key AS "sourceKey", recipient_key AS "recipientKey",
             tokens::text AS tokens, method
      FROM association WHERE recipient_key IS NOT NULL
      ORDER BY ord
    `)
  );
  return proofRowSchema
    .array()
    .parse(rows)
    .map((row) => ({ ...row, tokens: Number(row.tokens) }));
}
