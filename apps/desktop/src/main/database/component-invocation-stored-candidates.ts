import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import {
  type AgentComponentFootprint,
  agentComponentFootprintFromTokenCount,
} from "@repo/api/src/types/agent-component-footprint";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import {
  commandUserTurnId,
  isAdmissibleCommandComponentKey,
  normalizeCommandComponentKey,
} from "@repo/lib/sessions/command-user-turn-id";
import {
  asRecord,
  parseRecord,
  stringValue,
} from "./component-invocation-json.js";
import {
  type AgentComponentInvocationCandidate,
  type EvidencePointer,
  invocationFootprintColumns,
  invocationLineColumns,
  NO_INVOCATION_FINDINGS,
  NO_INVOCATION_TELEMETRY,
} from "./component-invocation-row-writer.js";
import {
  bareComponentName,
  type SkillShadowSkillOccurrence,
  skillShadowedCommandIndexes,
} from "./component-invocation-skill-shadow.js";
import { parseEvidencePointer } from "./component-invocation-sync-item.js";
import type { Prisma } from "./generated/client.js";

type InvocationKind = AgentComponentInvocationKind;

export async function storedCommandCandidates(input: {
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">;
  sessionId: string;
  metadata: string | null;
  gitBranch: string | null;
  repositoryFullName: string | null;
  now: string;
  skillOccurrences: readonly SkillShadowSkillOccurrence[];
  priorResolvedCommandKeys: ReadonlySet<string>;
}): Promise<AgentComponentInvocationCandidate[]> {
  const {
    sessionId,
    gitBranch,
    repositoryFullName,
    now,
    skillOccurrences,
    priorResolvedCommandKeys,
  } = input;
  const commands = storedSlashCommands(input.metadata);
  const inventoryResolvedKeys = await storedResolvedCommandKeys(
    input.tx,
    commands.map((command) => normalizeCommandComponentKey(command.name))
  );
  const resolvedByIndex = commands.map(
    (command) =>
      command.hasDefinitionSnapshot ||
      inventoryResolvedKeys.has(normalizeCommandComponentKey(command.name)) ||
      priorResolvedCommandKeys.has(normalizeCommandComponentKey(command.name))
  );
  const shadowed = skillShadowedCommandIndexes(
    commands.map((command, index) => ({
      bareName: bareComponentName(normalizeCommandComponentKey(command.name)),
      invokedAt: command.timestamp,
      resolved: resolvedByIndex[index] ?? false,
    })),
    skillOccurrences
  );
  return commands.flatMap((command, index) => {
    if (shadowed.has(index)) {
      return [];
    }
    const componentKey = normalizeCommandComponentKey(command.name);
    if (!isAdmissibleCommandComponentKey(componentKey)) {
      return [];
    }
    const userTurnId = commandUserTurnId(command, index);
    const candidate = storedBaseCandidate({
      sessionId,
      externalInvocationId: userTurnId,
      externalSourceId: command.userTurnId,
      agentId: null,
      parentAgentId: null,
      componentKind: AgentComponentInvocationKind.Command,
      componentKey,
      rawName: command.name,
      normalizedName: componentKey,
      invokedAt: command.timestamp,
      sourceOrder: 200_000 + index,
      anchorKind: AgentComponentInvocationAnchorKind.UserTurn,
      anchorValue: userTurnId,
      gitBranch,
      repositoryFullName,
      now,
    });
    candidate.commandDefinitionWitness = resolvedByIndex[index] ?? false;
    return [candidate];
  });
}

export function storedBaseCandidate(input: {
  sessionId: string;
  externalInvocationId: string;
  externalSourceId: string | null;
  childSessionId?: string | null;
  agentId: string | null;
  parentAgentId: string | null;
  componentKind: InvocationKind;
  componentKey: string;
  rawName: string | null;
  normalizedName: string | null;
  invokedAt: string | null;
  durationMs?: number;
  durationRefusedInvalidEvidence?: true;
  sourceOrder: number;
  anchorKind: string;
  anchorValue: string;
  providerToolUseId?: string | null;
  gitBranch: string | null;
  repositoryFullName: string | null;
  footprint?: AgentComponentFootprint;
  diffDelta?: { add: number; del: number };
  succeeded?: boolean | null;
  now: string;
}): AgentComponentInvocationCandidate {
  return {
    attributionSource: null,
    externalInvocationId: input.externalInvocationId,
    externalSourceId: input.externalSourceId,
    childSessionId: input.childSessionId ?? null,
    agentId: input.agentId,
    parentAgentId: input.parentAgentId,
    componentKind: input.componentKind,
    componentKey: input.componentKey,
    rawName: input.rawName,
    normalizedName: input.normalizedName,
    relationship: input.childSessionId
      ? AgentComponentInvocationRelationship.ChildSession
      : AgentComponentInvocationRelationship.Direct,
    invokedAt: input.invokedAt,
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
    ...(input.durationRefusedInvalidEvidence
      ? { durationRefusedInvalidEvidence: true }
      : {}),
    sourceOrder: input.sourceOrder,
    sequence: 0,
    anchorKind: input.anchorKind,
    anchorValue: input.anchorValue,
    providerToolUseId: input.providerToolUseId ?? null,
    attributionStatus: AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
    evidencePointer: null,
    definitionHash: null,
    normalizerContractVersion: null,
    definitionContent: null,
    localComponentId: null,
    localComponentVersionId: null,
    gitBranch: input.gitBranch,
    repositoryFullName: input.repositoryFullName,
    succeeded: input.succeeded ?? null,
    ...NO_INVOCATION_TELEMETRY,
    ...invocationFootprintColumns({
      footprint: input.footprint,
      telemetry: NO_INVOCATION_TELEMETRY,
    }),
    ...invocationLineColumns({
      componentKind: input.componentKind,
      diffDelta: input.diffDelta,
    }),
    ...NO_INVOCATION_FINDINGS,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

function storedSlashCommands(metadata: string | null): Array<{
  name: string;
  timestamp: string;
  userTurnId: string | null;
  hasDefinitionSnapshot: boolean;
}> {
  const parsed = parseRecord(metadata);
  const commands = parsed?.slashCommands;
  if (!Array.isArray(commands)) {
    return [];
  }
  return commands.flatMap((value) => {
    const record = asRecord(value);
    const name = stringValue(record?.name);
    const timestamp = stringValue(record?.timestamp);
    return name && timestamp
      ? [
          {
            name,
            timestamp,
            userTurnId: stringValue(record?.userTurnId),
            hasDefinitionSnapshot: resolvesDefinitionSnapshot(
              record?.definitionSnapshot
            ),
          },
        ]
      : [];
  });
}

function resolvesDefinitionSnapshot(value: unknown): boolean {
  const snapshot = asRecord(value);
  if (!snapshot) {
    return false;
  }
  const content = stringValue(snapshot.content);
  return (
    stringValue(snapshot.kind) !== null &&
    stringValue(snapshot.rawName) !== null &&
    stringValue(snapshot.normalizedName) !== null &&
    content !== null &&
    content.length > 0
  );
}

export function priorResolvedCommandKeys(
  rows: readonly {
    component_kind: string;
    component_key: string;
    definition_hash: string | null;
    evidence_pointer?: string | EvidencePointer | null;
  }[]
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    if (
      row.component_kind === AgentComponentInvocationKind.Command &&
      (row.definition_hash ||
        parseEvidencePointer(row.evidence_pointer ?? null)?.embeddedBodyHash)
    ) {
      keys.add(row.component_key);
    }
  }
  return keys;
}

async function storedResolvedCommandKeys(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  componentKeys: string[]
): Promise<ReadonlySet<string>> {
  const unique = [...new Set(componentKeys)];
  if (unique.length === 0) {
    return new Set<string>();
  }
  const placeholders = unique.map((_, index) => `$${index + 3}`).join(", ");
  const rows = await tx.$queryRawUnsafe<{ component_key: string }[]>(
    `SELECT component_key
       FROM agent_components
      WHERE component_kind = $1
        AND resolved_state = $2
        AND component_key IN (${placeholders})`,
    AgentComponentInvocationKind.Command,
    ComponentResolvedState.Resolved,
    ...unique
  );
  return new Set(rows.map((row) => row.component_key));
}

export async function storedAgentCandidates(
  tx: Prisma.TransactionClient,
  sessionId: string,
  gitBranch: string | null,
  repositoryFullName: string | null,
  now: string
): Promise<AgentComponentInvocationCandidate[]> {
  const agents = await tx.$queryRawUnsafe<
    {
      id: string;
      parent_agent_id: string | null;
      subagent_type: string | null;
      name: string | null;
      started_at: string | null;
      metadata: string | null;
    }[]
  >(
    `SELECT id, parent_agent_id, subagent_type, name, started_at, metadata
       FROM agents
      WHERE session_id = $1 AND type = 'subagent'
      ORDER BY started_at, id`,
    sessionId
  );
  return agents.map((agent, index) => {
    const metadata = parseRecord(agent.metadata);
    const key = agent.subagent_type ?? "general-purpose";
    const externalAgentId = stringValue(metadata?.nativeSubagentId);
    const transcriptFileId = stringValue(metadata?.transcriptFileId);
    const childSessionId = stringValue(metadata?.childSessionId);
    const candidate = storedBaseCandidate({
      sessionId,
      externalInvocationId: `subagent:${agent.id}`,
      externalSourceId: externalAgentId,
      childSessionId,
      agentId: agent.id,
      parentAgentId: agent.parent_agent_id,
      componentKind: AgentComponentInvocationKind.Subagent,
      componentKey: key,
      rawName: agent.name ?? key,
      normalizedName: key,
      invokedAt: agent.started_at,
      sourceOrder: 300_000 + index,
      anchorKind: AgentComponentInvocationAnchorKind.Agent,
      anchorValue: agent.id,
      gitBranch,
      repositoryFullName,
      now,
    });
    if (externalAgentId || transcriptFileId) {
      candidate.evidencePointer = {
        ...(externalAgentId ? { externalAgentId } : {}),
        ...(transcriptFileId ? { transcriptFileId } : {}),
      };
    }
    return candidate;
  });
}

export function applyStoredSpawnClaimKeys(
  subagentCandidates: AgentComponentInvocationCandidate[],
  storedEventCandidates: AgentComponentInvocationCandidate[],
  delegationToolNames: ReadonlySet<string>
): void {
  const claimKeyByAgentId = new Map<string, string>();
  const footprintByAgentId = new Map<string, number>();
  const timingByAgentId = new Map<string, AgentComponentInvocationCandidate>();
  const ambiguousAgentIds = new Set<string>();
  for (const event of storedEventCandidates) {
    const { agentId, providerToolUseId, rawName } = event;
    if (!(agentId && providerToolUseId && rawName)) {
      continue;
    }
    if (!delegationToolNames.has(rawName)) {
      continue;
    }
    const existing = claimKeyByAgentId.get(agentId);
    if (existing !== undefined && existing !== providerToolUseId) {
      ambiguousAgentIds.add(agentId);
      continue;
    }
    claimKeyByAgentId.set(agentId, providerToolUseId);
    if (event.footprintTokens !== null) {
      footprintByAgentId.set(agentId, event.footprintTokens);
    }
    if (event.durationMs !== undefined) {
      timingByAgentId.set(agentId, event);
    }
    releaseDelegationFootprint(event);
  }
  for (const candidate of subagentCandidates) {
    if (!candidate.agentId || ambiguousAgentIds.has(candidate.agentId)) {
      continue;
    }
    const claimKey = claimKeyByAgentId.get(candidate.agentId);
    if (claimKey) {
      candidate.providerToolUseId = claimKey;
    }
    adoptDelegationTiming(candidate, timingByAgentId.get(candidate.agentId));
    adoptDelegationFootprint(
      candidate,
      footprintByAgentId.get(candidate.agentId)
    );
  }
}

function releaseDelegationFootprint(
  event: AgentComponentInvocationCandidate
): void {
  event.footprintTokens = null;
}

function adoptDelegationFootprint(
  candidate: AgentComponentInvocationCandidate,
  footprintTokens: number | undefined
): void {
  const footprint = agentComponentFootprintFromTokenCount(footprintTokens);
  if (!footprint) {
    return;
  }
  const folded = invocationFootprintColumns({
    footprint,
    telemetry: { usageMeasurement: candidate.usageMeasurement },
  });
  candidate.footprintTokens = folded.footprintTokens;
  candidate.usageMeasurement = folded.usageMeasurement;
  if (folded.footprintRefusedUnlabelled) {
    candidate.footprintRefusedUnlabelled = true;
  }
}

function adoptDelegationTiming(
  candidate: AgentComponentInvocationCandidate,
  event: AgentComponentInvocationCandidate | undefined
): void {
  if (event) {
    candidate.invokedAt = event.invokedAt;
    candidate.durationMs = event.durationMs;
  }
}
