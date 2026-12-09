import {
  type AgentComponentInvocationKind,
  isAgentComponentInvocationKindIn,
  TOOL_RESULT_SUCCESS_BEARING_INVOCATION_KINDS,
} from "@repo/api/src/types/agent-component-invocation";
import { codexToolOutputSucceeded } from "../../shared/codex-tool-output.js";
import { Harness, type NormalizedToolUse } from "../collectors/types.js";

type ToolResultFields = Pick<
  NormalizedToolUse,
  "output" | "resultTimestamp" | "isError"
>;

export function toolUseHasResult(toolUse: ToolResultFields): boolean {
  return (
    toolUse.output !== undefined ||
    toolUse.resultTimestamp != null ||
    toolUse.isError !== undefined
  );
}

export function toolUseSucceeded(
  toolUse: ToolResultFields,
  harness: string | null
): boolean | null {
  if (!toolUseHasResult(toolUse)) {
    return null;
  }
  if (harness === Harness.Codex) {
    return codexToolOutputSucceeded(toolUse.output);
  }
  return toolUse.isError !== true;
}

export function storedToolResultSucceeded(
  kind: AgentComponentInvocationKind,
  data: Record<string, unknown> | null,
  harness: string | null
): boolean | null {
  if (
    !isAgentComponentInvocationKindIn(
      TOOL_RESULT_SUCCESS_BEARING_INVOCATION_KINDS,
      kind
    )
  ) {
    return null;
  }
  if (typeof data?.isError !== "boolean") {
    return null;
  }
  if (harness === Harness.Codex) {
    return codexToolOutputSucceeded(data.tool_response);
  }
  return !data.isError;
}
