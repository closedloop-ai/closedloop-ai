import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { hookComponentKey } from "@repo/lib/harness/hook-identity";
import type { ToolCandidateContext } from "./component-invocation-candidate-context.js";
import { withCandidateFootprint } from "./component-invocation-footprint-sources.js";
import type { markdownCandidate as MarkdownCandidateImpl } from "./component-invocation-markdown-candidate.js";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";

type MarkdownCandidateFn = typeof MarkdownCandidateImpl;

export function hookCandidates(
  context: ToolCandidateContext,
  markdownCandidate: MarkdownCandidateFn
): AgentComponentInvocationCandidate[] {
  const { session, mainAgentId, now } = context;
  return (session.hooks ?? []).map((hook, index) => {
    const componentKey = hookComponentKey(hook.name, hook.command);
    const externalInvocationId = `hook:${index}:${hook.timestamp ?? "unknown"}:${componentKey}`;
    return markdownCandidate({
      session,
      mainAgentId,
      externalInvocationId,
      externalSourceId: null,
      providerToolUseId: null,
      componentKind: AgentComponentInvocationKind.Hook,
      componentKey,
      rawName: hook.name,
      normalizedName: componentKey,
      invokedAt: hook.timestamp,
      sourceOrder: 250_000 + index,
      agentId: mainAgentId,
      parentAgentId: null,
      relationship: AgentComponentInvocationRelationship.Direct,
      anchorKind: AgentComponentInvocationAnchorKind.Session,
      anchorValue: session.sessionId,
      snapshot: undefined,
      focusedEvidence: context.evidenceByInvocationId.get(externalInvocationId),
      externalAgentId: null,
      parentExternalInvocationId: null,
      succeeded: hook.succeeded,
      ...withCandidateFootprint(hook.stdoutFootprintTokens),
      now,
    });
  });
}
