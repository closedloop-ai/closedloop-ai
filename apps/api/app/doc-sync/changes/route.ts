import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { createDocSyncChangesHandler } from "./handler";

export const POST = withRequestCompleted(createDocSyncChangesHandler());
