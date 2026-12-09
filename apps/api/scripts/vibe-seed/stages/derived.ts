import { seedSessionAllocations } from "../derived/allocations";
import { registerGoldenDefinitionVersions } from "../derived/definition-registry";
import {
  backfillSearchDocuments,
  refreshBranchAnalyticsRollups,
} from "../derived/rollups";
import type { VibeSeedStage } from "../stage";

export const STAGES: readonly VibeSeedStage[] = [
  {
    name: "session-allocations",
    models: [
      "AgentSessionOperationEvidence",
      "AgentSessionAllocation",
      "AgentSessionAllocationShare",
    ],
    run: seedSessionAllocations,
  },
  {
    name: "definition-registry",
    models: ["DefinitionVersion", "SourceOccurrence"],
    run: registerGoldenDefinitionVersions,
  },
  {
    name: "branch-analytics-rollup",
    models: ["BranchAnalyticsSessionRollup", "BranchAnalyticsRollupState"],
    run: refreshBranchAnalyticsRollups,
  },
  {
    name: "search-documents",
    models: ["SearchDocument"],
    run: backfillSearchDocuments,
  },
];
