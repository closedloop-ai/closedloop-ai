import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { createDrainStoredValuesCronHandler } from "./handler";

export const maxDuration = 300;

export const GET = withRequestCompleted(createDrainStoredValuesCronHandler());
