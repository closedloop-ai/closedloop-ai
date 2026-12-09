import type { BranchSessionCostFields } from "./branch-cost.ts";
import type { SessionStatus } from "./session-status.ts";

export type BranchSessionBaseFields = BranchSessionCostFields & {
  primaryModel?: string | null;
  status?: SessionStatus;
};
