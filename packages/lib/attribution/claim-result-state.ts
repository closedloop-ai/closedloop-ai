import { ToolResultState } from "@repo/api/src/types/operation-claims";
import type { NormalizedToolUse } from "../harness/types";

export function resultStateOf(tu: NormalizedToolUse): ToolResultState {
  if (tu.resultState) {
    return tu.resultState;
  }
  if (tu.output === undefined) {
    return ToolResultState.Missing;
  }
  return tu.isError ? ToolResultState.Error : ToolResultState.Present;
}
