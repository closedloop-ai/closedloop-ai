import type { AgentComponentInvocationSyncItem } from "@repo/api/src/types/agent-component-invocation";
import { agentComponentInvocationSyncItemFieldsSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import { Prisma, type TransactionClient } from "@repo/database";
import { redactInvocationDefinitionContent } from "@repo/lib/security/redact-definition-content";
import { z } from "zod";
import { projectIndexKey } from "@/lib/index-key-projection";
import {
  INVOCATION_HASH_SELECT,
  type StagedInvocationRow,
} from "./component-invocation-helpers";
import {
  stagedInvocationRow,
  storedExternalInvocationIds,
} from "./component-invocation-wire-row";

export type StagedPartRecord = {
  id: string;
  partIndex: number;
  partHash: string;
  itemCount: number;
  payloadBytes: number;
  stagedItems: Prisma.JsonValue;
};

export type StagedGenerationRow = {
  partIndex: number;
  row: StagedInvocationRow;
};

export const STAGED_PART_SELECT = {
  id: true,
  partIndex: true,
  partHash: true,
  itemCount: true,
  payloadBytes: true,
  stagedItems: true,
} as const satisfies Record<keyof StagedPartRecord, true>;

const stagedItemsSchema = z.array(agentComponentInvocationSyncItemFieldsSchema);

export function stagedItemsValue(
  items: readonly AgentComponentInvocationSyncItem[]
): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify(items.map(redactInvocationDefinitionContent))
  );
}

export function stagedInvocationIds(
  items: readonly AgentComponentInvocationSyncItem[]
): string[] {
  return items.map((item) => projectIndexKey(item.externalInvocationId).value);
}

export async function hasStagedInvocationIdConflict(
  tx: TransactionClient,
  generationId: string,
  items: readonly AgentComponentInvocationSyncItem[]
): Promise<boolean> {
  if (items.length === 0) {
    return false;
  }
  const [staged] = await tx.$queryRaw<Array<{ conflict: boolean }>>(
    Prisma.sql`
      SELECT EXISTS (
        SELECT 1
          FROM agent_component_invocation_parts
         WHERE generation_id = ${generationId}::uuid
           AND staged_invocation_ids ?| ${stagedInvocationIds(items)}::text[]
      ) AS "conflict"
    `
  );
  if (staged?.conflict) {
    return true;
  }
  const legacyRow = await tx.agentComponentInvocation.findFirst({
    where: {
      generationId,
      externalInvocationId: {
        in: items.flatMap((item) =>
          storedExternalInvocationIds(item.externalInvocationId)
        ),
      },
    },
    select: { id: true },
  });
  return legacyRow !== null;
}

export async function loadStagedGenerationRows(
  tx: TransactionClient,
  generationId: string,
  parts: readonly StagedPartRecord[]
): Promise<StagedGenerationRow[]> {
  const rows: StagedGenerationRow[] = [];
  const legacyPartIndexById = new Map<string, number>();
  for (const part of parts) {
    if (part.stagedItems === null) {
      legacyPartIndexById.set(part.id, part.partIndex);
      continue;
    }
    const items = stagedItemsSchema.parse(part.stagedItems);
    for (const [index, item] of items.entries()) {
      rows.push({
        partIndex: part.partIndex,
        row: stagedInvocationRow(`${part.id}:${index}`, item),
      });
    }
  }
  if (legacyPartIndexById.size > 0) {
    const legacyRows = await tx.agentComponentInvocation.findMany({
      where: { generationId, partId: { in: [...legacyPartIndexById.keys()] } },
      select: { ...INVOCATION_HASH_SELECT, partId: true },
    });
    for (const { partId, ...row } of legacyRows) {
      rows.push({ partIndex: legacyPartIndexById.get(partId) ?? 0, row });
    }
  }
  return rows.sort(compareStagedRows);
}

export function hasLegacyStagedPart(
  parts: readonly StagedPartRecord[]
): boolean {
  return parts.some((part) => part.stagedItems === null);
}

function compareStagedRows(
  left: StagedGenerationRow,
  right: StagedGenerationRow
): number {
  if (left.row.sequence !== right.row.sequence) {
    return left.row.sequence - right.row.sequence;
  }
  if (left.row.externalInvocationId === right.row.externalInvocationId) {
    return 0;
  }
  return left.row.externalInvocationId < right.row.externalInvocationId
    ? -1
    : 1;
}
