import type { SyncedComponentUsage } from "@repo/api/src/types/agent-session";
import { MAX_SYNCED_COMPONENT_USAGE } from "@repo/api/src/types/agent-session";
import { remainingChunkByteBudget } from "./agent-session-sync-chunk-packer.js";
import {
  componentUsageMergeKey,
  componentUsageWireKey,
  groupComponentUsageByComponent,
} from "./agent-session-sync-component-usage-identity.js";
import type { SyncPayloadSizer } from "./agent-session-sync-compression.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";

export type ComponentUsageParts = {
  foldUnits: SyncedComponentUsage[][];
  wireUnits: SyncedComponentUsage[][];
  sendableUnits: SyncedComponentUsage[][];
};

const NO_COMPONENT_USAGE_PARTS: ComponentUsageParts = {
  foldUnits: [],
  wireUnits: [],
  sendableUnits: [],
};

export function collectComponentUsageParts(input: {
  session: SyncedAgentSession;
  paginate: boolean;
  buildComponentUsageChunk: (
    slice: SyncedComponentUsage[][]
  ) => SyncedAgentSession;
  maxBytes: number;
  sizer: SyncPayloadSizer;
  maxDecompressedBytes: number;
}): ComponentUsageParts {
  if (!input.paginate) {
    return NO_COMPONENT_USAGE_PARTS;
  }
  const foldUnits = groupComponentUsageByComponent(
    input.session.components,
    componentUsageMergeKey
  );
  const unitBudget = remainingChunkByteBudget(
    input.buildComponentUsageChunk([]),
    input.maxBytes,
    input.sizer,
    input.maxDecompressedBytes
  );
  return {
    foldUnits,
    wireUnits: groupComponentUsageByComponent(
      input.session.components,
      componentUsageWireKey
    ),
    sendableUnits: foldUnits.filter(
      (unit) =>
        unit.length <= MAX_SYNCED_COMPONENT_USAGE &&
        Buffer.byteLength(JSON.stringify(unit)) <= unitBudget
    ),
  };
}
