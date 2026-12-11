import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type {
  SyncedAgentSession,
  SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import { admitSyncedCommandUsage } from "@/lib/command-key-admission";
import { normalizeStoredIndexKey } from "@/lib/index-key-lookup";
import {
  countProjected,
  projectIndexKey,
  projectNullableIndexKey,
} from "@/lib/index-key-projection";
import { isStorableInt4Count } from "@/lib/int4-column-bounds";
import { earliestTimestamp, latestTimestamp } from "@/lib/iso-timestamp-bounds";
import {
  isSkillShadowedPhantom,
  loadSkillShadowInventory,
  skillShadowBareName,
} from "@/lib/skill-shadow";
import {
  buildComponentLookupKey,
  type ComponentInventoryLookupPair,
  type ComponentUsageGroup,
  deleteShadowedCommandRows,
  insertComponentUsageRows,
  loadComponentInventoryRows,
  pruneStaleBranchBuckets,
  toComponentUsageInsertRow,
} from "./component-usage-writes";
import type { AgentSessionUpsertTx } from "./records";

async function resolveAgentComponentIdMap(
  tx: AgentSessionUpsertTx,
  computeTargetId: string,
  usages: readonly SyncedComponentUsage[]
): Promise<Map<string, string>> {
  const pairsByKey = new Map<string, ComponentInventoryLookupPair>();
  for (const usage of usages) {
    const externalComponentId = usage.externalComponentId?.trim();
    if (externalComponentId) {
      pairsByKey.set(
        buildComponentLookupKey(usage.componentKind, externalComponentId),
        {
          componentKind: usage.componentKind,
          externalComponentId,
        }
      );
    }
  }
  const pairs = [...pairsByKey.values()];
  if (pairs.length === 0) {
    return new Map();
  }

  const result = new Map<string, string>();
  const rows = await loadComponentInventoryRows(tx, computeTargetId, pairs);
  for (const row of rows) {
    const componentKind = normalizeStoredIndexKey(row.componentKind);
    const externalComponentId = normalizeStoredIndexKey(
      row.externalComponentId
    );
    const key = buildComponentLookupKey(componentKind, externalComponentId);
    const isProjectedForm =
      row.componentKind === componentKind &&
      row.externalComponentId === externalComponentId;
    if (!result.has(key) || isProjectedForm) {
      result.set(key, row.id);
    }
  }
  return result;
}

export async function persistSessionComponentUsage(
  tx: AgentSessionUpsertTx,
  computeTargetId: string,
  agentSessionId: string,
  session: SyncedAgentSession
): Promise<SessionComponentUsageTally> {
  const reported = session.components;
  if (!reported || reported.length === 0) {
    return EMPTY_COMPONENT_USAGE_TALLY;
  }

  const rawUsages = admitSyncedCommandUsage(reported);
  if (rawUsages.length === 0) {
    return EMPTY_COMPONENT_USAGE_TALLY;
  }

  const { shadowTargetBuckets, usages: foldedUsages } =
    await foldSkillShadowedCommandUsage(tx, computeTargetId, rawUsages);
  const dedupedUsages = dedupeComponentUsages(foldedUsages);

  const projection = projectComponentUsageIndexKeys(dedupedUsages);
  const usages = projection.usages;

  const {
    droppedOverflowUsageBuckets,
    droppedRawBuckets,
    legacyGroups: insertableLegacyGroups,
    usages: insertableUsages,
  } = partitionStorableUsages(dedupedUsages, usages, projection.legacyGroups);

  await deleteShadowedCommandRows(
    tx,
    agentSessionId,
    deletableShadowedCommandKeys(shadowTargetBuckets, droppedRawBuckets).map(
      (key) => projectIndexKey(key).value
    )
  );

  const componentIdMap = await resolveAgentComponentIdMap(
    tx,
    computeTargetId,
    dedupedUsages
  );

  await pruneStaleBranchBuckets(
    tx,
    agentSessionId,
    usages,
    insertableLegacyGroups
  );

  const rows = insertableUsages.map((usage) =>
    toComponentUsageInsertRow(agentSessionId, usage, componentIdMap)
  );

  await insertComponentUsageRows(tx, rows);
  return {
    indexKeyProjections: projection.projectedCount,
    droppedOverflowUsageBuckets,
  };
}

function dedupeComponentUsages(
  usages: readonly SyncedComponentUsage[]
): SyncedComponentUsage[] {
  const byNaturalKey = new Map<string, SyncedComponentUsage>();
  for (const usage of usages) {
    byNaturalKey.set(usageBucketKey(usage), usage);
  }
  return [...byNaturalKey.values()];
}

function usageBucketKey(usage: SyncedComponentUsage): string {
  return `${usage.componentKind}\u0000${usage.componentKey}\u0000${usage.gitBranch?.trim() ?? ""}`;
}

function mergeUsage(
  survivor: SyncedComponentUsage,
  phantom: SyncedComponentUsage
): SyncedComponentUsage {
  return {
    ...survivor,
    errorCount: survivor.errorCount + phantom.errorCount,
    firstInvokedAt: earliestTimestamp(
      survivor.firstInvokedAt,
      phantom.firstInvokedAt
    ),
    invocations: survivor.invocations + phantom.invocations,
    lastInvokedAt: latestTimestamp(
      survivor.lastInvokedAt,
      phantom.lastInvokedAt
    ),
  };
}

async function foldSkillShadowedCommandUsage(
  tx: AgentSessionUpsertTx,
  computeTargetId: string,
  usages: readonly SyncedComponentUsage[]
): Promise<{
  usages: SyncedComponentUsage[];
  shadowTargetBuckets: ShadowTargetBuckets;
}> {
  const bareNameByUsage = new Map<SyncedComponentUsage, string>();
  for (const usage of usages) {
    const bareName = skillShadowBareName(
      usage.componentKind,
      usage.componentKey
    );
    if (bareName) {
      bareNameByUsage.set(usage, bareName);
    }
  }
  if (bareNameByUsage.size === 0) {
    return { shadowTargetBuckets: new Map(), usages: [...usages] };
  }

  const inventory = await loadSkillShadowInventory(tx, computeTargetId, [
    ...new Set(bareNameByUsage.values()),
  ]);
  const { resolvedSkills } = inventory;

  const kept: SyncedComponentUsage[] = [];
  const phantoms: Array<{ bareName: string; usage: SyncedComponentUsage }> = [];
  const shadowTargetBuckets: ShadowTargetBuckets = new Map();
  for (const usage of usages) {
    const bareName = bareNameByUsage.get(usage);
    const isPhantom = isSkillShadowedPhantom(
      inventory,
      bareName ?? null,
      usage.componentKey
    );
    if (bareName && isPhantom) {
      phantoms.push({ bareName, usage });
      recordShadowTarget(shadowTargetBuckets, usage, bareName);
    } else {
      kept.push(usage);
    }
  }
  if (phantoms.length === 0) {
    return { shadowTargetBuckets: new Map(), usages: kept };
  }

  return {
    shadowTargetBuckets,
    usages: foldPhantomsIntoBuckets(kept, phantoms, resolvedSkills),
  };
}

type ShadowTargetBuckets = Map<string, Set<string>>;

function recordShadowTarget(
  targets: ShadowTargetBuckets,
  usage: SyncedComponentUsage,
  bareName: string
): void {
  const bucket = usageBucketKey({
    ...usage,
    componentKind: AgentComponentKind.Skill,
    componentKey: bareName,
  });
  const existing = targets.get(usage.componentKey);
  if (existing) {
    existing.add(bucket);
    return;
  }
  targets.set(usage.componentKey, new Set([bucket]));
}

function deletableShadowedCommandKeys(
  shadowTargetBuckets: ShadowTargetBuckets,
  droppedRawBuckets: ReadonlySet<string>
): string[] {
  const deletable: string[] = [];
  for (const [commandKey, targets] of shadowTargetBuckets) {
    let allStorable = true;
    for (const bucket of targets) {
      if (droppedRawBuckets.has(bucket)) {
        allStorable = false;
        break;
      }
    }
    if (allStorable) {
      deletable.push(commandKey);
    }
  }
  return deletable;
}

function foldPhantomsIntoBuckets(
  kept: SyncedComponentUsage[],
  phantoms: ReadonlyArray<{ bareName: string; usage: SyncedComponentUsage }>,
  resolvedSkills: ReadonlyMap<string, { externalComponentId: string | null }>
): SyncedComponentUsage[] {
  const byBucket = new Map<string, number>();
  for (const [index, usage] of kept.entries()) {
    byBucket.set(usageBucketKey(usage), index);
  }
  for (const { bareName, usage } of phantoms) {
    const skill = resolvedSkills.get(bareName);
    const rewritten: SyncedComponentUsage = {
      ...usage,
      componentKind: AgentComponentKind.Skill,
      componentKey: bareName,
      externalComponentId: skill?.externalComponentId ?? null,
    };
    const bucketKey = usageBucketKey(rewritten);
    const survivorIndex = byBucket.get(bucketKey);
    if (survivorIndex === undefined) {
      byBucket.set(bucketKey, kept.length);
      kept.push(rewritten);
      continue;
    }
    kept[survivorIndex] = mergeUsage(kept[survivorIndex], rewritten);
  }
  return kept;
}

type ComponentUsageIndexKeyProjection = {
  usages: SyncedComponentUsage[];
  projectedCount: number;
  legacyGroups: ComponentUsageGroup[];
};

function projectComponentUsageIndexKeys(
  usages: readonly SyncedComponentUsage[]
): ComponentUsageIndexKeyProjection {
  let projectedCount = 0;
  const legacyGroupsByKey = new Map<string, ComponentUsageGroup>();
  const projected = usages.map((usage) => {
    const componentKind = projectIndexKey(usage.componentKind);
    const componentKey = projectIndexKey(usage.componentKey);
    const gitBranch = projectIndexKey(usage.gitBranch?.trim() ?? "");
    const externalComponentId = projectNullableIndexKey(
      usage.externalComponentId?.trim() || null
    );
    projectedCount += countProjected(
      componentKind,
      componentKey,
      gitBranch,
      externalComponentId
    );
    if (componentKind.projected || componentKey.projected) {
      legacyGroupsByKey.set(
        `${usage.componentKind}\u0000${usage.componentKey}`,
        {
          componentKind: usage.componentKind,
          componentKey: usage.componentKey,
        }
      );
    }
    return {
      ...usage,
      componentKind: componentKind.value,
      componentKey: componentKey.value,
      externalComponentId: externalComponentId.value,
      gitBranch: gitBranch.value,
    };
  });
  return {
    projectedCount,
    usages: projected,
    legacyGroups: [...legacyGroupsByKey.values()],
  };
}

function partitionStorableUsages(
  rawUsages: readonly SyncedComponentUsage[],
  projectedUsages: readonly SyncedComponentUsage[],
  legacyGroups: readonly ComponentUsageGroup[]
): {
  droppedOverflowUsageBuckets: string[];
  droppedRawBuckets: Set<string>;
  legacyGroups: ComponentUsageGroup[];
  usages: SyncedComponentUsage[];
} {
  const droppedOverflowUsageBuckets: string[] = [];
  const insertable: SyncedComponentUsage[] = [];
  const droppedRawGroups = new Set<string>();
  const droppedRawBuckets = new Set<string>();
  for (const [index, projected] of projectedUsages.entries()) {
    const raw = rawUsages[index];
    if (
      isStorableInt4Count(projected.invocations) &&
      isStorableInt4Count(projected.errorCount)
    ) {
      insertable.push(projected);
      continue;
    }
    droppedRawGroups.add(usageGroupIdentity(raw));
    droppedRawBuckets.add(usageBucketKey(raw));
    droppedOverflowUsageBuckets.push(raw.componentKey);
  }
  return {
    droppedOverflowUsageBuckets,
    droppedRawBuckets,
    legacyGroups: legacyGroups.filter(
      (group) => !droppedRawGroups.has(usageGroupIdentity(group))
    ),
    usages: insertable,
  };
}

function usageGroupIdentity(group: {
  componentKind: string;
  componentKey: string;
}): string {
  return `${group.componentKind}\u0000${group.componentKey}`;
}

type SessionComponentUsageTally = {
  indexKeyProjections: number;
  droppedOverflowUsageBuckets: readonly string[];
};

const EMPTY_COMPONENT_USAGE_TALLY: SessionComponentUsageTally = {
  indexKeyProjections: 0,
  droppedOverflowUsageBuckets: [],
};
