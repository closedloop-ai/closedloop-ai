import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { SyncedComponentUsage } from "@repo/api/src/types/agent-session";
import { Prisma } from "@repo/database";
import { v7 as uuidv7 } from "uuid";
import { indexKeyLookupCandidates } from "@/lib/index-key-lookup";
import { toDate } from "./coercion";
import type { AgentSessionUpsertTx } from "./records";
import { bindParameterChunkSize } from "./write-chunking";

const USAGE_INSERT_BIND_PARAMETERS_PER_ROW = 13;

const KEY_LIST_BIND_PARAMETERS_PER_KEY = 1;

const SHADOW_DELETE_FIXED_BIND_PARAMETERS = 2;

const USAGE_INSERT_FIXED_BIND_PARAMETERS = 0;

export function buildComponentLookupKey(
  componentKind: string,
  externalComponentId: string
): string {
  return `${componentKind}\x00${externalComponentId}`;
}

export type ComponentInventoryLookupPair = {
  componentKind: string;
  externalComponentId: string;
};

type ComponentInventoryLookupRow = ComponentInventoryLookupPair & {
  id: string;
};

export async function loadComponentInventoryRows(
  tx: AgentSessionUpsertTx,
  computeTargetId: string,
  pairs: readonly ComponentInventoryLookupPair[]
): Promise<ComponentInventoryLookupRow[]> {
  if (pairs.length === 0) {
    return [];
  }

  const componentKinds: string[] = [];
  const externalComponentIds: string[] = [];
  for (const pair of pairs) {
    for (const kind of indexKeyLookupCandidates(pair.componentKind)) {
      for (const externalId of indexKeyLookupCandidates(
        pair.externalComponentId
      )) {
        componentKinds.push(kind);
        externalComponentIds.push(externalId);
      }
    }
  }

  return await tx.$queryRaw<ComponentInventoryLookupRow[]>`
    SELECT
      c.id,
      c.component_kind AS "componentKind",
      c.external_component_id AS "externalComponentId"
    FROM agent_components AS c
    JOIN unnest(${componentKinds}::text[], ${externalComponentIds}::text[])
      AS lookup(component_kind, external_component_id)
      ON lookup.component_kind = c.component_kind
      AND lookup.external_component_id = c.external_component_id
    WHERE c.compute_target_id = ${computeTargetId}::uuid
  `;
}

export function toComponentUsageInsertRow(
  agentSessionId: string,
  usage: SyncedComponentUsage,
  componentIdMap: ReadonlyMap<string, string>
) {
  const externalId = usage.externalComponentId?.trim() ?? null;
  const agentComponentId = externalId
    ? (componentIdMap.get(
        buildComponentLookupKey(usage.componentKind, externalId)
      ) ?? null)
    : null;

  return {
    agentSessionId,
    id: uuidv7(),
    componentKind: usage.componentKind,
    componentKey: usage.componentKey,
    gitBranch: usage.gitBranch?.trim() ?? "",
    agentComponentId,
    harness: usage.harness ?? null,
    invocationCount: usage.invocations,
    errorCount: usage.errorCount,
    componentVersionHash: usage.componentVersionHash ?? null,
    isFirstAttributedSkill: usage.isFirstAttributedSkill ?? null,
    firstInvokedAt: toDate(usage.firstInvokedAt),
    lastInvokedAt: toDate(usage.lastInvokedAt),
  };
}

type ComponentUsageInsertRow = ReturnType<typeof toComponentUsageInsertRow>;

export async function deleteShadowedCommandRows(
  tx: AgentSessionUpsertTx,
  agentSessionId: string,
  shadowedCommandKeys: readonly string[]
): Promise<void> {
  const chunkSize = bindParameterChunkSize(
    KEY_LIST_BIND_PARAMETERS_PER_KEY,
    SHADOW_DELETE_FIXED_BIND_PARAMETERS
  );
  for (let start = 0; start < shadowedCommandKeys.length; start += chunkSize) {
    await tx.agentComponentSessionUsage.deleteMany({
      where: {
        agentSessionId,
        componentKey: {
          in: [...shadowedCommandKeys.slice(start, start + chunkSize)],
        },
        componentKind: AgentComponentKind.Command,
      },
    });
  }
}

export type ComponentUsageGroup = {
  componentKind: string;
  componentKey: string;
};

export async function pruneStaleBranchBuckets(
  tx: AgentSessionUpsertTx,
  agentSessionId: string,
  usages: readonly SyncedComponentUsage[],
  legacyGroups: readonly ComponentUsageGroup[] = []
): Promise<void> {
  const branchBucketsByComponent = new Map<
    string,
    { componentKind: string; componentKey: string; branches: Set<string> }
  >();
  for (const usage of usages) {
    const groupKey = usageGroupKey(usage);
    const branch = usage.gitBranch?.trim() ?? "";
    const existing = branchBucketsByComponent.get(groupKey);
    if (existing) {
      existing.branches.add(branch);
    } else {
      branchBucketsByComponent.set(groupKey, {
        componentKind: usage.componentKind,
        componentKey: usage.componentKey,
        branches: new Set([branch]),
      });
    }
  }
  if (branchBucketsByComponent.size === 0) {
    return;
  }

  const groupKinds: string[] = [];
  const groupKeys: string[] = [];
  const keepKinds: string[] = [];
  const keepKeys: string[] = [];
  const keepBranches: string[] = [];
  for (const {
    componentKind,
    componentKey,
    branches,
  } of branchBucketsByComponent.values()) {
    groupKinds.push(componentKind);
    groupKeys.push(componentKey);
    for (const branch of branches) {
      keepKinds.push(componentKind);
      keepKeys.push(componentKey);
      keepBranches.push(branch);
    }
  }
  for (const group of legacyGroups) {
    groupKinds.push(group.componentKind);
    groupKeys.push(group.componentKey);
  }

  await tx.$executeRaw`
    DELETE FROM agent_component_session_usage AS u
    WHERE u.agent_session_id = ${agentSessionId}::uuid
      AND EXISTS (
        SELECT 1
        FROM unnest(${groupKinds}::text[], ${groupKeys}::text[])
          AS g(component_kind, component_key)
        WHERE g.component_kind = u.component_kind
          AND g.component_key = u.component_key
      )
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(
          ${keepKinds}::text[],
          ${keepKeys}::text[],
          ${keepBranches}::text[]
        ) AS k(component_kind, component_key, git_branch)
        WHERE k.component_kind = u.component_kind
          AND k.component_key = u.component_key
          AND k.git_branch = u.git_branch
      )
  `;
}

export async function insertComponentUsageRows(
  tx: AgentSessionUpsertTx,
  rows: readonly ComponentUsageInsertRow[]
): Promise<void> {
  const chunkSize = bindParameterChunkSize(
    USAGE_INSERT_BIND_PARAMETERS_PER_ROW,
    USAGE_INSERT_FIXED_BIND_PARAMETERS
  );
  for (let start = 0; start < rows.length; start += chunkSize) {
    const chunk = rows.slice(start, start + chunkSize);
    await tx.$executeRaw`
    INSERT INTO agent_component_session_usage (
      id,
      agent_session_id,
      component_kind,
      component_key,
      git_branch,
      agent_component_id,
      harness,
      invocation_count,
      error_count,
      component_version_hash,
      is_first_attributed_skill,
      first_invoked_at,
      last_invoked_at,
      created_at,
      updated_at
    )
    VALUES ${Prisma.join(
      chunk.map(
        (row) => Prisma.sql`(
          ${row.id}::uuid,
          ${row.agentSessionId}::uuid,
          ${row.componentKind},
          ${row.componentKey},
          ${row.gitBranch},
          ${row.agentComponentId}::uuid,
          ${row.harness},
          ${row.invocationCount},
          ${row.errorCount},
          ${row.componentVersionHash},
          ${row.isFirstAttributedSkill},
          ${row.firstInvokedAt},
          ${row.lastInvokedAt},
          NOW(),
          NOW()
        )`
      )
    )}
    ON CONFLICT (agent_session_id, component_kind, component_key, git_branch)
    DO UPDATE SET
      agent_component_id = EXCLUDED.agent_component_id,
      harness = EXCLUDED.harness,
      invocation_count = EXCLUDED.invocation_count,
      error_count = EXCLUDED.error_count,
      component_version_hash = EXCLUDED.component_version_hash,
      -- ISS-7259: refreshed on conflict like every other column. Omitting it
      -- would freeze the flag at whatever the first sync of this bucket saw, so
      -- a session whose attributed skill changed on re-parse would keep the
      -- stale row flagged and never flag the right one.
      is_first_attributed_skill = EXCLUDED.is_first_attributed_skill,
      first_invoked_at = EXCLUDED.first_invoked_at,
      last_invoked_at = EXCLUDED.last_invoked_at,
      updated_at = NOW()
  `;
  }
}

function usageGroupKey(usage: SyncedComponentUsage): string {
  return `${usage.componentKind}\u0000${usage.componentKey}`;
}
