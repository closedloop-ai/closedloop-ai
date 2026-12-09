import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import { recordToolResultFacts } from "@repo/lib/harness/tool-result-facts";
import { z } from "zod";
import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import {
  OPENCODE_DEFAULT_TOOL_NAME,
  OPENCODE_WRITE_TOOL_NAME,
} from "../evidence/adapters/opencode-adapter.js";
import {
  extractErrorMessage,
  safeJson,
  truncateText,
} from "../parsing/parser-utils.js";
import type { NormalizedToolResultError, NormalizedToolUse } from "../types.js";

export function collectOpencodeToolUse(
  toolUses: NormalizedToolUse[],
  toolResultErrors: NormalizedToolResultError[],
  part: Record<string, unknown>,
  timestamp: string | null
): void {
  const state = opencodeToolStateSchema.safeParse(part.state).data;
  const input = state?.input ?? part.input ?? part.parameters ?? null;
  const status = state?.status;
  const stateOutput = state?.output;

  let output: unknown;
  let isError = false;
  const errorMessage = extractErrorMessage(state?.error ?? part.error);

  let outputFootprintTokens: number | undefined;
  let fullResultText: string | undefined;

  if (status === "failed" || status === "error" || errorMessage) {
    isError = true;
    const { rawOutputStr, outputStr } = errorOutputStrings(stateOutput, part);
    const injected = errorMessage || rawOutputStr || "OpenCode tool error";
    fullResultText = injected;
    outputFootprintTokens = estimateAgentComponentFootprintTokens(injected);
    output = truncateText(
      errorMessage || outputStr || "OpenCode tool error",
      4096
    );
    toolResultErrors.push({
      content: (errorMessage || outputStr || "OpenCode tool error").slice(
        0,
        500
      ),
      timestamp,
    });
  } else if (stateOutput != null) {
    const outputStr =
      typeof stateOutput === "string"
        ? stateOutput
        : JSON.stringify(stateOutput);
    fullResultText = outputStr;
    outputFootprintTokens = estimateAgentComponentFootprintTokens(outputStr);
    output = truncateText(outputStr, 4096);
  }

  const name =
    (typeof part.tool === "string" ? part.tool : null) ||
    (typeof part.name === "string" ? part.name : null) ||
    OPENCODE_DEFAULT_TOOL_NAME;
  const toolUse: NormalizedToolUse = {
    name,
    timestamp,
    input: safeJson(input),
    output,
    ...(outputFootprintTokens === undefined ? {} : { outputFootprintTokens }),
    isError:
      isError ||
      (name === OPENCODE_WRITE_TOOL_NAME &&
      status === "completed" &&
      stateOutput != null
        ? false
        : undefined),
  };
  if (
    fullResultText !== undefined &&
    effectiveParsePolicy().attributionEvidence
  ) {
    recordToolResultFacts(toolUse, fullResultText, isError);
  }
  toolUses.push(toolUse);
}

function errorOutputStrings(
  stateOutput: unknown,
  part: Record<string, unknown>
) {
  const text = z.string().safeParse(stateOutput);
  if (text.success) {
    return { rawOutputStr: text.data, outputStr: text.data };
  }
  const rawOutputStr = JSON.stringify(stateOutput ?? part.state ?? part);
  return { rawOutputStr, outputStr: rawOutputStr.slice(0, 500) };
}

const opencodeToolStateSchema = z.record(z.string(), z.unknown());
