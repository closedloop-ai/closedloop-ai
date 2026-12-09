import {
  familySessionIds,
  type RevisionFamily,
  rebindSessions,
} from "./component-invocation-revision-rebind.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";

type OwedRow = {
  component_kind: string;
  component_key: string;
  generation: number | bigint;
};

export async function recordOwedRevisionRebind(
  tx: Pick<Prisma.TransactionClient, "$executeRawUnsafe">,
  family: RevisionFamily,
  now: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO component_revision_rebind_owed
       (component_kind, component_key, generation, recorded_at)
     VALUES ($1, $2, 0, $3)
     ON CONFLICT (component_kind, component_key)
     DO UPDATE SET generation = generation + 1,
                   recorded_at = excluded.recorded_at`,
    family.componentKind,
    family.componentKey,
    now
  );
}

export async function drainOwedRevisionRebinds(
  prisma: DesktopPrisma,
  now: string,
  log: (message: string) => void
): Promise<number> {
  const owed = await prisma.client.$queryRawUnsafe<OwedRow[]>(
    `SELECT component_kind, component_key, generation
       FROM component_revision_rebind_owed
      ORDER BY component_kind, component_key`
  );
  let settled = 0;
  for (const row of owed) {
    const family = {
      componentKind: row.component_kind,
      componentKey: row.component_key,
    };
    const sessionIds = await familySessionIds(prisma.client, [family]);
    const { failed } = await rebindSessions(prisma, sessionIds, now, log);
    if (failed > 0) {
      continue;
    }
    const deleted = await prisma.write((client) =>
      client.$executeRawUnsafe(
        `DELETE FROM component_revision_rebind_owed
          WHERE component_kind = $1 AND component_key = $2
            AND generation = $3`,
        row.component_kind,
        row.component_key,
        Number(row.generation)
      )
    );
    settled += deleted;
  }
  return settled;
}
