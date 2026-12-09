import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { TransactionClient } from "@repo/database";
import { carriesOwnDefinitionEvidence } from "@repo/lib/sessions/skill-shadow-identity";
import {
  isSkillShadowedPhantom,
  loadSkillShadowInventory,
  skillShadowBareName,
} from "@/lib/skill-shadow";
import type { StagedInvocationRow } from "./component-invocation-helpers";

export type SkillShadowIdentityRewrite = {
  componentKind: string;
  componentKey: string;
  normalizedName?: string;
};

export type SkillShadowNormalization = {
  rows: StagedInvocationRow[];
  rewritesByInvocationId: ReadonlyMap<string, SkillShadowIdentityRewrite>;
};

export async function normalizeSkillShadowedInvocations(
  tx: TransactionClient,
  computeTargetId: string,
  rows: readonly StagedInvocationRow[]
): Promise<SkillShadowNormalization> {
  const bareNameByInvocationId = new Map<string, string>();
  for (const row of rows) {
    const bareName = repointableBareName(row);
    if (bareName) {
      bareNameByInvocationId.set(row.id, bareName);
    }
  }
  if (bareNameByInvocationId.size === 0) {
    return { rewritesByInvocationId: new Map(), rows: [...rows] };
  }

  const inventory = await loadSkillShadowInventory(tx, computeTargetId, [
    ...new Set(bareNameByInvocationId.values()),
  ]);

  const rewritesByInvocationId = new Map<string, SkillShadowIdentityRewrite>();
  const normalizedRows: StagedInvocationRow[] = [];
  for (const row of rows) {
    const bareName = bareNameByInvocationId.get(row.id);
    const isPhantom = isSkillShadowedPhantom(
      inventory,
      bareName ?? null,
      row.componentKey
    );
    if (!(bareName && isPhantom)) {
      normalizedRows.push(row);
      continue;
    }
    const rewrite: SkillShadowIdentityRewrite = {
      componentKey: bareName,
      componentKind: AgentComponentInvocationKind.Skill,
      ...(row.normalizedName === row.componentKey
        ? { normalizedName: bareName }
        : {}),
    };
    rewritesByInvocationId.set(row.id, rewrite);
    normalizedRows.push({
      ...row,
      componentKey: rewrite.componentKey,
      componentKind: rewrite.componentKind,
      normalizedName: rewrite.normalizedName ?? row.normalizedName,
    });
  }
  return { rewritesByInvocationId, rows: normalizedRows };
}

function repointableBareName(row: StagedInvocationRow): string | null {
  if (carriesOwnDefinitionEvidence(row)) {
    return null;
  }
  return skillShadowBareName(row.componentKind, row.componentKey);
}
