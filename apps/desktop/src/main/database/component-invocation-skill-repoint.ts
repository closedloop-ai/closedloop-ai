import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import {
  carriesOwnDefinitionEvidence,
  isSkillInvokedSlashKey,
  type SkillShadowEvidence,
  slashKeyBareName,
} from "@repo/lib/sessions/skill-shadow-identity";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";
import { EVENT_INSERT_PARAM_CAP } from "./db-constants.js";
import type { Prisma } from "./generated/client.js";

type InventoryRow = {
  component_kind: string;
  component_key: string;
  resolved_state: string | null;
  content: string | null;
};

const SKILL_SHADOW_NAMES_PER_READ = Math.floor(
  (EVENT_INSERT_PARAM_CAP - 3) / 2
);

export async function repointSkillInvokedCommandCandidates(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  candidates: AgentComponentInvocationCandidate[]
): Promise<string[]> {
  const bareNameByCandidate = new Map<
    AgentComponentInvocationCandidate,
    string
  >();
  for (const candidate of candidates) {
    const bareName = repointableBareName(candidate);
    if (bareName) {
      bareNameByCandidate.set(candidate, bareName);
    }
  }
  if (bareNameByCandidate.size === 0) {
    return [];
  }

  const evidence = await loadSkillShadowEvidence(tx, [
    ...new Set(bareNameByCandidate.values()),
  ]);
  const repointed = new Set<string>();
  for (const [candidate, bareName] of bareNameByCandidate) {
    if (!isSkillInvokedSlashKey(evidence, bareName, candidate.componentKey)) {
      continue;
    }
    const slashKey = candidate.componentKey;
    repointed.add(slashKey);
    candidate.componentKind = AgentComponentInvocationKind.Skill;
    candidate.componentKey = bareName;
    if (candidate.normalizedName === slashKey) {
      candidate.normalizedName = bareName;
    }
    candidate.localComponentId = null;
    candidate.localComponentVersionId = null;
  }
  return [...repointed];
}

function repointableBareName(
  candidate: AgentComponentInvocationCandidate
): string | null {
  if (candidate.componentKind !== AgentComponentInvocationKind.Command) {
    return null;
  }
  if (candidate.commandDefinitionWitness) {
    return null;
  }
  if (carriesOwnDefinitionEvidence(candidate)) {
    return null;
  }
  return slashKeyBareName(candidate.componentKey);
}

async function loadSkillShadowEvidence(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  bareNames: string[]
): Promise<SkillShadowEvidence> {
  const resolvedSkillNames = new Set<string>();
  const vouchedCommandKeys = new Set<string>();
  for (
    let offset = 0;
    offset < bareNames.length;
    offset += SKILL_SHADOW_NAMES_PER_READ
  ) {
    const chunk = bareNames.slice(offset, offset + SKILL_SHADOW_NAMES_PER_READ);
    const rows = await readInventoryChunk(tx, chunk);
    for (const row of rows) {
      if (row.component_kind === AgentComponentInvocationKind.Skill) {
        resolvedSkillNames.add(row.component_key);
        continue;
      }
      if (
        row.resolved_state === ComponentResolvedState.Resolved ||
        row.content?.trim()
      ) {
        vouchedCommandKeys.add(row.component_key);
      }
    }
  }
  return { resolvedSkillNames, vouchedCommandKeys };
}

function readInventoryChunk(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  bareNames: string[]
): Promise<InventoryRow[]> {
  const skillPlaceholders = bareNames
    .map((_, index) => `$${index + 4}`)
    .join(", ");
  const commandPlaceholders = bareNames
    .map((_, index) => `$${index + 4 + bareNames.length}`)
    .join(", ");
  return tx.$queryRawUnsafe<InventoryRow[]>(
    `SELECT component_kind, component_key, resolved_state, content
       FROM agent_components
      WHERE (component_kind = $1
             AND resolved_state = $3
             AND component_key IN (${skillPlaceholders}))
         OR (component_kind = $2
             AND component_key IN (${commandPlaceholders}))`,
    AgentComponentInvocationKind.Skill,
    AgentComponentInvocationKind.Command,
    ComponentResolvedState.Resolved,
    ...bareNames,
    ...bareNames.map((name) => `/${name}`)
  );
}
