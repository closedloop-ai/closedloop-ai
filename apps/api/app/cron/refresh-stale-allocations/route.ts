import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { createRefreshStaleAllocationsCronHandler } from "./handler";

// The fill, the drain and the log flush share this limit.
export const maxDuration = 300;

export const GET = withRequestCompleted(
  createRefreshStaleAllocationsCronHandler()
);
