import {
  ClaudeCodeOtelAttributeKey,
  readString,
  withoutUndefinedValues,
} from "./claude-code-otel-attributes.js";
import type { ClaudeCodeEventCorrelation } from "./claude-code-otel-signal-contract.js";

export function eventCorrelationFrom(
  attributes: Record<string, unknown>
): ClaudeCodeEventCorrelation {
  return withoutUndefinedValues({
    promptId: readString(attributes, ClaudeCodeOtelAttributeKey.PromptId),
    messageUuid: readString(attributes, ClaudeCodeOtelAttributeKey.MessageUuid),
    workflowRunId: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.WorkflowRunId
    ),
    workflowName: readString(
      attributes,
      ClaudeCodeOtelAttributeKey.WorkflowName
    ),
  } satisfies Record<
    keyof Required<ClaudeCodeEventCorrelation>,
    string | undefined
  >);
}

export function eventCorrelationColumns(
  event: ClaudeCodeEventCorrelation
): Record<keyof Required<ClaudeCodeEventCorrelation>, string | null> {
  return {
    promptId: event.promptId ?? null,
    messageUuid: event.messageUuid ?? null,
    workflowRunId: event.workflowRunId ?? null,
    workflowName: event.workflowName ?? null,
  };
}

export function sameEventCorrelation(
  first: ClaudeCodeEventCorrelation,
  second: ClaudeCodeEventCorrelation
): boolean {
  return (
    first.promptId === second.promptId &&
    first.messageUuid === second.messageUuid &&
    first.workflowRunId === second.workflowRunId &&
    first.workflowName === second.workflowName
  );
}
