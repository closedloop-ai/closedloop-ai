import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { createReconcilePrCommentsCronHandler } from "./handler";

export const maxDuration = 300;

export const GET = withRequestCompleted(createReconcilePrCommentsCronHandler());
