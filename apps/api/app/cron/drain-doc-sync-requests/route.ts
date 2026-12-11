import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { createDrainDocSyncRequestsCronHandler } from "./handler";

export const maxDuration = 300;

export const GET = withRequestCompleted(
  createDrainDocSyncRequestsCronHandler()
);
