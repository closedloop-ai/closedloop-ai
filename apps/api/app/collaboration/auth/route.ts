import { withRequestCompleted } from "@/lib/observability/with-request-completed";

export const POST = withRequestCompleted(
  () => new Response(null, { status: 410 })
);
