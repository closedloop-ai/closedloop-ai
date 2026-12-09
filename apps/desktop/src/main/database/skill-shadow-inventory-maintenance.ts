import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { z } from "zod";
import { DATA_REVISION_MAINTENANCE_STALE } from "../collectors/engine/data-revision.js";
import { EVENT_INSERT_PARAM_CAP } from "./db-constants.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type SkillShadowInventoryRepair = {
  deletedComponents: number;
  markedSessions: number;
  failed?: true;
};

export const skillShadowInventoryRepairSchema = z.object({
  deletedComponents: z.int().nonnegative(),
  markedSessions: z.int().nonnegative(),
  failed: z.literal(true).optional(),
});

const _repairKeysCovered: Record<keyof SkillShadowInventoryRepair, z.ZodType> =
  skillShadowInventoryRepairSchema.shape;

type PhantomRow = { id: string; component_key: string };

const NO_REPAIR: SkillShadowInventoryRepair = {
  deletedComponents: 0,
  markedSessions: 0,
};

export async function repairSkillShadowedCommandInventory(
  prisma: DesktopPrisma,
  log: (msg: string) => void
): Promise<SkillShadowInventoryRepair> {
  try {
    const phantoms = await selectPhantomCommandRows(prisma);
    if (phantoms.length === 0) {
      return NO_REPAIR;
    }
    const slashKeys = [...new Set(phantoms.map((row) => row.component_key))];
    const markedSessions = await markSessionsStale(prisma, slashKeys);
    const deletedComponents = await deletePhantomRows(
      prisma,
      phantoms.map((row) => row.id)
    );
    if (deletedComponents > 0 || markedSessions > 0) {
      log(
        `ISS-5260 inventory repair: deleted ${deletedComponents} phantom command component(s) shadowed by a resolved skill (${slashKeys.join(", ")}); parked ${markedSessions} session(s) for re-derivation`
      );
    }
    return { deletedComponents, markedSessions };
  } catch (e) {
    log(
      `ISS-5260 inventory repair failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return { ...NO_REPAIR, failed: true };
  }
}

function selectPhantomCommandRows(
  prisma: DesktopPrisma
): Promise<PhantomRow[]> {
  return prisma.client.$queryRawUnsafe<PhantomRow[]>(
    `SELECT c.id AS id, c.component_key AS component_key
       FROM agent_components c
      WHERE c.component_kind = $1
        AND c.component_key LIKE '/%'
        AND c.uninstalled_at IS NULL
        AND c.resolved_state != $3
        AND (c.content IS NULL OR trim(c.content) = '')
        AND EXISTS (
              SELECT 1
                FROM agent_components s
               WHERE s.component_kind = $2
                 AND s.resolved_state = $3
                 AND s.uninstalled_at IS NULL
                 AND s.component_key = substr(c.component_key, 2)
            )`,
    AgentComponentInvocationKind.Command,
    AgentComponentInvocationKind.Skill,
    ComponentResolvedState.Resolved
  );
}

async function markSessionsStale(
  prisma: DesktopPrisma,
  slashKeys: string[]
): Promise<number> {
  let marked = 0;
  for (const chunk of chunkKeys(slashKeys)) {
    const placeholders = chunk.map((_, index) => `$${index + 3}`).join(", ");
    marked += await prisma.write((client) =>
      client.$executeRawUnsafe(
        `UPDATE sessions
            SET data_revision = $1
          WHERE data_revision != $1
            AND id IN (
                  SELECT DISTINCT session_id
                    FROM agent_component_invocations
                   WHERE component_kind = $2
                     AND component_key IN (${placeholders})
                )`,
        DATA_REVISION_MAINTENANCE_STALE,
        AgentComponentInvocationKind.Command,
        ...chunk
      )
    );
  }
  return marked;
}

async function deletePhantomRows(
  prisma: DesktopPrisma,
  ids: string[]
): Promise<number> {
  let deleted = 0;
  for (const chunk of chunkKeys(ids)) {
    const placeholders = chunk.map((_, index) => `$${index + 1}`).join(", ");
    deleted += await prisma.write((client) =>
      client.$executeRawUnsafe(
        `DELETE FROM agent_components WHERE id IN (${placeholders})`,
        ...chunk
      )
    );
  }
  return deleted;
}

function chunkKeys(values: string[]): string[][] {
  const perChunk = EVENT_INSERT_PARAM_CAP - 2;
  const chunks: string[][] = [];
  for (let offset = 0; offset < values.length; offset += perChunk) {
    chunks.push(values.slice(offset, offset + perChunk));
  }
  return chunks;
}
