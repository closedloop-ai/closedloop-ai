import { AgentComponentInvocationSyncRejectReason } from "@repo/api/src/types/agent-component-invocation";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX,
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
} from "../agent-sync/agent-component-invocation-sync-constants.js";
import { bumpInvocationSyncTemplateRevision } from "./invocation-sync-template-revision.js";
import type { DesktopPrisma } from "./prisma-client.js";

export const INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID =
  "__invocation_sync_validation_redrive__" as const;

export const INVOCATION_SYNC_VALIDATION_REDRIVE_REVISION = 1;

export const REDRIVE_SESSION_PAGE = 100;

export type InvocationSyncValidationRedriveResult = {
  redrivenSessions: number;
  skippedMixedSessions: number;
};

type RedriveSelection = {
  redrivableSessionIdsByKey: Map<string, string[]>;
  redrivenSessions: number;
  skippedMixedSessions: number;
};

export async function redriveValidationFailedInvocationParts(
  prisma: Pick<DesktopPrisma, "read" | "write">
): Promise<InvocationSyncValidationRedriveResult | null> {
  const state = await readValidationRedriveState(prisma);
  if (state.completed) {
    return null;
  }
  return await applyValidationRedrivePage(prisma, state.cursor);
}

type ValidationRedriveState = {
  completed: boolean;
  cursor: string;
};

async function readValidationRedriveState(
  prisma: Pick<DesktopPrisma, "read">
): Promise<ValidationRedriveState> {
  const rows = await prisma.read((reader) =>
    reader.agentComponentInvocationSyncCursor.findMany({
      where: {
        sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        externalSessionId: INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID,
      },
      select: { sourceSequence: true, externalGenerationId: true },
    })
  );
  const row = rows[0];
  return {
    completed:
      Number(row?.sourceSequence ?? 0) >=
      INVOCATION_SYNC_VALIDATION_REDRIVE_REVISION,
    cursor: row?.externalGenerationId ?? "",
  };
}

export function foldRedrivableDeliverySessions(
  groups: readonly {
    sourceKey: string;
    externalSessionId: string;
    lastError: string | null;
  }[]
): RedriveSelection {
  const bySession = new Map<
    string,
    { sourceKey: string; externalSessionId: string; causes: Set<string | null> }
  >();
  for (const group of groups) {
    const key = `${group.sourceKey}|${group.externalSessionId}`;
    const entry = bySession.get(key) ?? {
      sourceKey: group.sourceKey,
      externalSessionId: group.externalSessionId,
      causes: new Set<string | null>(),
    };
    entry.causes.add(group.lastError);
    bySession.set(key, entry);
  }
  const redrivableSessionIdsByKey = new Map<string, string[]>();
  let redrivenSessions = 0;
  let skippedMixedSessions = 0;
  for (const entry of bySession.values()) {
    if (
      !entry.causes.has(
        AgentComponentInvocationSyncRejectReason.ValidationFailed
      )
    ) {
      continue;
    }
    if (entry.causes.size > 1) {
      skippedMixedSessions += 1;
      continue;
    }
    const sessionIds = redrivableSessionIdsByKey.get(entry.sourceKey) ?? [];
    sessionIds.push(entry.externalSessionId);
    redrivableSessionIdsByKey.set(entry.sourceKey, sessionIds);
    redrivenSessions += 1;
  }
  return {
    redrivableSessionIdsByKey,
    redrivenSessions,
    skippedMixedSessions,
  };
}

async function applyValidationRedrivePage(
  prisma: Pick<DesktopPrisma, "write">,
  cursor: string
): Promise<InvocationSyncValidationRedriveResult> {
  const now = new Date().toISOString();
  let applied: InvocationSyncValidationRedriveResult = {
    redrivenSessions: 0,
    skippedMixedSessions: 0,
  };
  await prisma.write((client) =>
    client.$transaction(async (tx) => {
      const deadLetteredWhere = {
        status: OutboxStatus.DeadLettered,
        sourceKey: {
          startsWith: AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX,
        },
      };
      const pageRows = await tx.agentComponentInvocationSyncOutbox.findMany({
        where: {
          ...deadLetteredWhere,
          ...(cursor ? { externalSessionId: { gt: cursor } } : {}),
        },
        select: { externalSessionId: true },
        distinct: ["externalSessionId"],
        orderBy: { externalSessionId: "asc" },
        take: REDRIVE_SESSION_PAGE,
      });
      const pageSessionIds = pageRows.map((row) => row.externalSessionId);
      const lastSessionId = pageSessionIds.at(-1);
      if (!lastSessionId) {
        await writeValidationRedriveState(tx, cursor, true, now);
        return;
      }
      const selection = foldRedrivableDeliverySessions(
        await tx.agentComponentInvocationSyncOutbox.findMany({
          where: {
            ...deadLetteredWhere,
            externalSessionId: { in: pageSessionIds },
          },
          select: {
            sourceKey: true,
            externalSessionId: true,
            lastError: true,
          },
          distinct: ["sourceKey", "externalSessionId", "lastError"],
        })
      );
      for (const [
        sourceKey,
        sessionIds,
      ] of selection.redrivableSessionIdsByKey) {
        await tx.agentComponentInvocationSyncCursor.deleteMany({
          where: { sourceKey, externalSessionId: { in: sessionIds } },
        });
      }
      if (selection.redrivenSessions > 0) {
        await bumpInvocationSyncTemplateRevision(tx, now);
      }
      await writeValidationRedriveState(
        tx,
        lastSessionId,
        pageSessionIds.length < REDRIVE_SESSION_PAGE,
        now
      );
      applied = {
        redrivenSessions: selection.redrivenSessions,
        skippedMixedSessions: selection.skippedMixedSessions,
      };
    })
  );
  return applied;
}

async function writeValidationRedriveState(
  tx: {
    agentComponentInvocationSyncCursor: {
      upsert(args: unknown): Promise<unknown>;
    };
  },
  cursor: string,
  completed: boolean,
  nowIso: string
): Promise<void> {
  const sourceSequence = completed
    ? INVOCATION_SYNC_VALIDATION_REDRIVE_REVISION
    : 0;
  await tx.agentComponentInvocationSyncCursor.upsert({
    select: { sourceKey: true, externalSessionId: true },
    where: {
      sourceKey_externalSessionId: {
        sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        externalSessionId: INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID,
      },
    },
    create: {
      sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      externalSessionId: INVOCATION_SYNC_VALIDATION_REDRIVE_SESSION_ID,
      externalGenerationId: cursor,
      sourceSequence,
      updatedAt: nowIso,
    },
    update: {
      externalGenerationId: cursor,
      sourceSequence,
      updatedAt: nowIso,
    },
  });
}
