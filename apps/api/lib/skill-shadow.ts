import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import type { TransactionClient } from "@repo/database";
import {
  isSkillInvokedSlashKey,
  type SkillShadowEvidence,
  slashKeyBareName,
} from "@repo/lib/sessions/skill-shadow-identity";
import { indexKeyLookupCandidates } from "@/lib/index-key-lookup";
import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

export type SkillShadowInventory = {
  resolvedSkills: ReadonlyMap<
    string,
    { id: string; externalComponentId: string }
  >;
  resolvedCommandKeys: ReadonlySet<string>;
  definedCommandKeys: ReadonlySet<string>;
  evidence: SkillShadowEvidence;
};

export function skillShadowBareName(
  componentKind: string,
  componentKey: string | null | undefined
): string | null {
  if (componentKind !== AgentComponentKind.Command) {
    return null;
  }
  return slashKeyBareName(componentKey);
}

export async function loadSkillShadowInventory(
  db: TransactionClient,
  computeTargetId: string,
  bareNames: readonly string[]
): Promise<SkillShadowInventory> {
  const resolvedSkills = new Map<
    string,
    { id: string; externalComponentId: string }
  >();
  const resolvedCommandKeys = new Set<string>();
  const definedCommandKeys = new Set<string>();
  const distinctNames = [...new Set(bareNames)];

  for (
    let offset = 0;
    offset < distinctNames.length;
    offset += SKILL_SHADOW_BARE_NAME_CHUNK_SIZE
  ) {
    const slice = distinctNames.slice(
      offset,
      offset + SKILL_SHADOW_BARE_NAME_CHUNK_SIZE
    );
    const skillKeysByStored = storedKeyIndex(slice);
    const commandKeysByStored = storedKeyIndex(slice.map((name) => `/${name}`));
    const rows = await db.agentComponent.findMany({
      where: {
        computeTargetId,
        OR: [
          {
            componentKind: AgentComponentKind.Skill,
            componentKey: { in: [...skillKeysByStored.keys()] },
            resolvedState: ComponentResolvedState.Resolved,
          },
          {
            componentKind: AgentComponentKind.Command,
            componentKey: { in: [...commandKeysByStored.keys()] },
          },
        ],
      },
      select: {
        componentKey: true,
        componentKind: true,
        content: true,
        externalComponentId: true,
        id: true,
        resolvedState: true,
      },
    });
    collectInventoryRows(
      rows,
      resolvedSkills,
      resolvedCommandKeys,
      definedCommandKeys,
      (storedKey) =>
        skillKeysByStored.get(storedKey) ?? commandKeysByStored.get(storedKey)
    );
  }

  return {
    definedCommandKeys,
    evidence: collapseEvidence(
      resolvedSkills,
      resolvedCommandKeys,
      definedCommandKeys
    ),
    resolvedCommandKeys,
    resolvedSkills,
  };
}

export function isSkillShadowedPhantom(
  inventory: SkillShadowInventory,
  bareName: string | null,
  componentKey: string
): boolean {
  return isSkillInvokedSlashKey(inventory.evidence, bareName, componentKey);
}

function collapseEvidence(
  resolvedSkills: ReadonlyMap<
    string,
    { id: string; externalComponentId: string }
  >,
  resolvedCommandKeys: ReadonlySet<string>,
  definedCommandKeys: ReadonlySet<string>
): SkillShadowEvidence {
  return {
    resolvedSkillNames: new Set(resolvedSkills.keys()),
    vouchedCommandKeys: new Set([
      ...resolvedCommandKeys,
      ...definedCommandKeys,
    ]),
  };
}

const BIND_PARAMETERS_PER_BARE_NAME = 4;

const FIXED_BIND_PARAMETERS = 5;

export const SKILL_SHADOW_BARE_NAME_CHUNK_SIZE = Math.max(
  1,
  Math.floor(
    (POSTGRES_MAX_BIND_PARAMETERS - 1 - FIXED_BIND_PARAMETERS) /
      BIND_PARAMETERS_PER_BARE_NAME
  )
);

function collectInventoryRows(
  rows: readonly {
    componentKey: string | null;
    componentKind: string;
    content: string | null;
    externalComponentId: string;
    id: string;
    resolvedState: string;
  }[],
  resolvedSkills: Map<string, { id: string; externalComponentId: string }>,
  resolvedCommandKeys: Set<string>,
  definedCommandKeys: Set<string>,
  lookupKeyOf: (storedKey: string) => string | undefined
): void {
  for (const row of rows) {
    const key = row.componentKey ? lookupKeyOf(row.componentKey) : undefined;
    if (!key) {
      continue;
    }
    if (row.componentKind === AgentComponentKind.Command) {
      if (row.resolvedState === ComponentResolvedState.Resolved) {
        resolvedCommandKeys.add(key);
      }
      if (row.content?.trim()) {
        definedCommandKeys.add(key);
      }
      continue;
    }
    const existing = resolvedSkills.get(key);
    if (!existing || row.id < existing.id) {
      resolvedSkills.set(key, {
        externalComponentId: row.externalComponentId,
        id: row.id,
      });
    }
  }
}

function storedKeyIndex(keys: readonly string[]): Map<string, string> {
  const byStoredKey = new Map<string, string>();
  for (const key of keys) {
    for (const candidate of indexKeyLookupCandidates(key)) {
      byStoredKey.set(candidate, key);
    }
  }
  return byStoredKey;
}
