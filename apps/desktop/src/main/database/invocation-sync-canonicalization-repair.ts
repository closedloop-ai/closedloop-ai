import type {
  AgentComponentInvocationCompleteGeneration,
  AgentComponentInvocationSyncItem,
  AgentComponentInvocationSyncPart,
} from "@repo/api/src/types/agent-component-invocation";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX,
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AgentComponentInvocationSyncLocalError,
} from "../agent-sync/agent-component-invocation-sync-constants.js";
import { computeAgentComponentInvocationGenerationId } from "../agent-sync/agent-component-invocation-sync-payload.js";
import { parseInvocationSyncPart } from "./invocation-sync-outbox-parts.js";
import { buildInvocationSyncParts } from "./invocation-sync-parts-builder.js";
import { bumpInvocationSyncTemplateRevision } from "./invocation-sync-template-revision.js";
import type { DesktopPrisma } from "./prisma-client.js";

export const INVOCATION_SYNC_CANONICALIZATION_SESSION_ID =
  "__invocation_sync_canonicalization__" as const;

export const INVOCATION_SYNC_CANONICALIZATION_REVISION = 3;

const REPAIR_PAGE_SIZE = 50;

export type InvocationSyncCanonicalizationRepairResult = {
  inspected: number;
  repaired: number;
  unrepairable: number;
};

export async function repairInvocationSyncCanonicalization(
  prisma: Pick<DesktopPrisma, "read" | "write">,
  log?: (message: string) => void
): Promise<InvocationSyncCanonicalizationRepairResult | null> {
  if (await hasRepairedCanonicalization(prisma)) {
    return null;
  }
  const result: InvocationSyncCanonicalizationRepairResult = {
    inspected: 0,
    repaired: 0,
    unrepairable: 0,
  };
  let cursor = "";
  while (true) {
    const sessionIds = await loadTemplateSessionIdsAfter(prisma, cursor);
    if (sessionIds.length === 0) {
      break;
    }
    for (const sessionId of sessionIds) {
      await repairTemplateGeneration(prisma, sessionId, result);
    }
    cursor = sessionIds.at(-1) ?? cursor;
  }
  await markCanonicalizationRepaired(prisma);
  if (result.unrepairable > 0) {
    log?.(
      `invocation sync canonicalization repair: ${result.unrepairable} generation(s) could not be rehashed and remain undeliverable (inspected ${result.inspected}, repaired ${result.repaired})`
    );
  }
  return result;
}

async function hasRepairedCanonicalization(
  prisma: Pick<DesktopPrisma, "read">
): Promise<boolean> {
  const rows = await prisma.read((reader) =>
    reader.agentComponentInvocationSyncCursor.findMany({
      where: {
        sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        externalSessionId: INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
      },
      select: { sourceSequence: true },
    })
  );
  return (
    Number(rows[0]?.sourceSequence ?? 0) >=
    INVOCATION_SYNC_CANONICALIZATION_REVISION
  );
}

async function markCanonicalizationRepaired(
  prisma: Pick<DesktopPrisma, "write">
): Promise<void> {
  const now = new Date().toISOString();
  await prisma.write((client) =>
    client.agentComponentInvocationSyncCursor.upsert({
      where: {
        sourceKey_externalSessionId: {
          sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          externalSessionId: INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
        },
      },
      create: {
        sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        externalSessionId: INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
        externalGenerationId: INVOCATION_SYNC_CANONICALIZATION_SESSION_ID,
        sourceSequence: INVOCATION_SYNC_CANONICALIZATION_REVISION,
        updatedAt: now,
      },
      update: {
        sourceSequence: INVOCATION_SYNC_CANONICALIZATION_REVISION,
        updatedAt: now,
      },
    })
  );
}

async function loadTemplateSessionIdsAfter(
  prisma: Pick<DesktopPrisma, "read">,
  cursor: string
): Promise<string[]> {
  const rows = await prisma.read((reader) =>
    reader.agentComponentInvocationSyncOutbox.findMany({
      where: {
        sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        ...(cursor ? { externalSessionId: { gt: cursor } } : {}),
      },
      select: { externalSessionId: true },
      distinct: ["externalSessionId"],
      orderBy: { externalSessionId: "asc" },
      take: REPAIR_PAGE_SIZE,
    })
  );
  return rows.map((row) => row.externalSessionId);
}

async function repairTemplateGeneration(
  prisma: Pick<DesktopPrisma, "read" | "write">,
  sessionId: string,
  result: InvocationSyncCanonicalizationRepairResult
): Promise<void> {
  const outcome = await loadTemplateParts(prisma, sessionId);
  if (outcome.kind === TemplateLoadKind.NotThisPass) {
    return;
  }
  if (outcome.kind === TemplateLoadKind.Unusable) {
    result.unrepairable += 1;
    return;
  }
  const stored = outcome.generation;
  result.inspected += 1;
  const atSameSequence = rebuildGenerationParts(stored, stored.sourceSequence);
  if (!atSameSequence) {
    result.unrepairable += 1;
    return;
  }
  if (partsAreUnchanged(stored.parts, atSameSequence)) {
    return;
  }
  const rebuilt = rebuildGenerationParts(stored, stored.sourceSequence + 1);
  if (!rebuilt) {
    result.unrepairable += 1;
    return;
  }
  await writeRepairedGeneration(prisma, sessionId, stored, rebuilt);
  result.repaired += 1;
}

const TemplateLoadKind = {
  Loaded: "loaded",
  Unusable: "unusable",
  NotThisPass: "not_this_pass",
} as const;

const RECORDED_UNDELIVERABLE_REASONS = new Set<string>(
  Object.values(AgentComponentInvocationSyncLocalError)
);

function isRecordedUndeliverable(row: {
  status: string;
  lastError: string | null;
}): boolean {
  return (
    row.status === OutboxStatus.DeadLettered &&
    row.lastError !== null &&
    RECORDED_UNDELIVERABLE_REASONS.has(row.lastError)
  );
}

type StoredTemplateGeneration = {
  externalGenerationId: string;
  parts: AgentComponentInvocationSyncPart[];
  createdAt: string;
  sourceSequence: number;
};

type TemplateLoadOutcome =
  | {
      kind: typeof TemplateLoadKind.Loaded;
      generation: StoredTemplateGeneration;
    }
  | { kind: typeof TemplateLoadKind.Unusable }
  | { kind: typeof TemplateLoadKind.NotThisPass };

async function loadTemplateParts(
  prisma: Pick<DesktopPrisma, "read">,
  sessionId: string
): Promise<TemplateLoadOutcome> {
  const rows = await prisma.read((reader) =>
    reader.agentComponentInvocationSyncOutbox.findMany({
      where: {
        sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        externalSessionId: sessionId,
      },
      select: {
        externalGenerationId: true,
        partIndex: true,
        payload: true,
        createdAt: true,
        status: true,
        lastError: true,
      },
      orderBy: { partIndex: "asc" },
    })
  );
  const parts: AgentComponentInvocationSyncPart[] = [];
  for (const row of rows) {
    const part = parseInvocationSyncPart(row.payload);
    if (part) {
      parts.push(part);
    }
  }
  const first = parts[0];
  const firstRow = rows[0];
  if (!firstRow) {
    return { kind: TemplateLoadKind.NotThisPass };
  }
  if (!first) {
    return rows.every(isRecordedUndeliverable)
      ? { kind: TemplateLoadKind.NotThisPass }
      : { kind: TemplateLoadKind.Unusable };
  }
  if (parts.length !== rows.length) {
    return { kind: TemplateLoadKind.Unusable };
  }
  if (parts.length !== first.partCount) {
    return { kind: TemplateLoadKind.Unusable };
  }
  return {
    kind: TemplateLoadKind.Loaded,
    generation: {
      externalGenerationId: first.externalGenerationId,
      parts,
      createdAt: firstRow.createdAt,
      sourceSequence: first.sourceSequence,
    },
  };
}

function rebuildGenerationParts(
  stored: StoredTemplateGeneration,
  sourceSequence: number
): AgentComponentInvocationSyncPart[] | null {
  const first = stored.parts[0];
  if (!first) {
    return null;
  }
  const items: AgentComponentInvocationSyncItem[] = stored.parts.flatMap(
    (part) => part.items
  );
  let generation: AgentComponentInvocationCompleteGeneration;
  try {
    generation = {
      externalSessionId: first.externalSessionId,
      externalGenerationId: computeAgentComponentInvocationGenerationId(
        first.externalSessionId,
        items
      ),
      sourceUpdatedAt: first.sourceUpdatedAt,
      dataRevision: first.dataRevision,
      sourceSequence,
      items,
    };
  } catch {
    return null;
  }
  const built = buildInvocationSyncParts(generation);
  return built.localError ? null : built.parts;
}

function partsAreUnchanged(
  stored: AgentComponentInvocationSyncPart[],
  rebuilt: AgentComponentInvocationSyncPart[]
): boolean {
  if (stored.length !== rebuilt.length) {
    return false;
  }
  return stored.every((part, index) => {
    const next = rebuilt[index];
    return (
      next !== undefined &&
      next.partHash === part.partHash &&
      next.externalGenerationId === part.externalGenerationId
    );
  });
}

async function writeRepairedGeneration(
  prisma: Pick<DesktopPrisma, "write">,
  sessionId: string,
  stored: StoredTemplateGeneration,
  rebuilt: AgentComponentInvocationSyncPart[]
): Promise<void> {
  const now = new Date().toISOString();
  const nextGenerationId = rebuilt[0]?.externalGenerationId;
  await prisma.write((client) =>
    client.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `DELETE FROM agent_component_invocation_sync_outbox
          WHERE source_key = $1 AND external_session_id = $2`,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        sessionId
      );
      await tx.agentComponentInvocationSyncOutbox.deleteMany({
        where: {
          sourceKey: {
            startsWith: AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX,
          },
          externalSessionId: sessionId,
          externalGenerationId: stored.externalGenerationId,
        },
      });
      for (const part of rebuilt) {
        await tx.$executeRawUnsafe(
          `INSERT INTO agent_component_invocation_sync_outbox
             (source_key, external_session_id, external_generation_id, part_index,
              part_count, part_hash, source_updated_at, data_revision,
              source_sequence, payload, status, attempt_count, pending_since,
              created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $13, $12, $13)
           ON CONFLICT (source_key, external_session_id, external_generation_id, part_index)
           DO NOTHING`,
          AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          sessionId,
          part.externalGenerationId,
          part.partIndex,
          part.partCount,
          part.partHash,
          part.sourceUpdatedAt,
          part.dataRevision,
          part.sourceSequence,
          JSON.stringify(part),
          OutboxStatus.Pending,
          stored.createdAt,
          now
        );
      }
      await tx.$executeRawUnsafe(
        `INSERT INTO agent_component_invocation_sync_cursors
           (source_key, external_session_id, external_generation_id,
            source_sequence, updated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (source_key, external_session_id) DO UPDATE SET
           external_generation_id = excluded.external_generation_id,
           source_sequence = excluded.source_sequence,
           updated_at = excluded.updated_at`,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        sessionId,
        nextGenerationId,
        rebuilt[0]?.sourceSequence ?? 0,
        now
      );
      await bumpInvocationSyncTemplateRevision(tx, now);
    })
  );
}
