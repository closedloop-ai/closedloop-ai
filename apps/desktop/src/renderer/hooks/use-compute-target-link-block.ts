import {
  type ComputeTargetLinkBlockView,
  parseComputeTargetLinkBlock,
} from "../components/settings/compute-target-link-block-alert";
import {
  readRuntimeStatus,
  useRuntimeStatusValue,
} from "./use-runtime-status-poll";

function parseLinkBlockFromRuntimeStatus(
  status: unknown
): ComputeTargetLinkBlockView | null {
  return parseComputeTargetLinkBlock(
    readRuntimeStatus(status).computeTargetLinkBlock
  );
}

export function useComputeTargetLinkBlock(
  active: boolean
): ComputeTargetLinkBlockView | null {
  return useRuntimeStatusValue(active, parseLinkBlockFromRuntimeStatus);
}
