import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import {
  commandUserTurnId,
  isAdmissibleCommandComponentKey,
  normalizeCommandComponentKey,
} from "@repo/lib/sessions/command-user-turn-id";
import type { ToolCandidateContext } from "./component-invocation-candidate-context.js";
import type { MarkdownCandidateFn } from "./component-invocation-markdown-candidate.js";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";
import {
  bareComponentName,
  type SkillShadowSkillOccurrence,
  skillShadowedCommandIndexes,
} from "./component-invocation-skill-shadow.js";

export function commandCandidates(
  context: ToolCandidateContext,
  markdownCandidate: MarkdownCandidateFn,
  skillOccurrences: readonly SkillShadowSkillOccurrence[]
): AgentComponentInvocationCandidate[] {
  const { session, mainAgentId, now } = context;
  const keyed = (session.slashCommands ?? []).map((command) => ({
    command,
    componentKey: normalizeCommandComponentKey(
      command.normalizedName ?? command.name
    ),
  }));
  const resolvedByIndex = keyed.map(
    ({ command }) => command.definitionSnapshot != null
  );
  const shadowed = skillShadowedCommandIndexes(
    keyed.map(({ command, componentKey }, index) => ({
      bareName: bareComponentName(componentKey),
      invokedAt: command.timestamp,
      resolved: resolvedByIndex[index] ?? false,
    })),
    skillOccurrences
  );
  return keyed.flatMap(({ command, componentKey }, index) => {
    if (shadowed.has(index)) {
      return [];
    }
    if (!isAdmissibleCommandComponentKey(componentKey)) {
      return [];
    }
    const externalInvocationId = commandUserTurnId(command, index);
    return [
      withCommandDefinitionWitness(
        markdownCandidate({
          session,
          mainAgentId,
          externalInvocationId,
          externalSourceId: command.userTurnId ?? null,
          providerToolUseId: null,
          componentKind: AgentComponentInvocationKind.Command,
          componentKey,
          rawName: command.rawName ?? command.name,
          normalizedName: componentKey,
          invokedAt: command.timestamp,
          sourceOrder: 200_000 + index,
          agentId: mainAgentId,
          parentAgentId: null,
          relationship: AgentComponentInvocationRelationship.Direct,
          anchorKind: AgentComponentInvocationAnchorKind.UserTurn,
          anchorValue: externalInvocationId,
          snapshot: command.definitionSnapshot,
          ...(command.usage ? { usage: command.usage } : {}),
          focusedEvidence:
            context.evidenceByInvocationId.get(externalInvocationId),
          externalAgentId: null,
          parentExternalInvocationId: null,
          now,
        }),
        resolvedByIndex[index] ?? false
      ),
    ];
  });
}

function withCommandDefinitionWitness(
  candidate: AgentComponentInvocationCandidate,
  witness: boolean
): AgentComponentInvocationCandidate {
  candidate.commandDefinitionWitness = witness;
  return candidate;
}
