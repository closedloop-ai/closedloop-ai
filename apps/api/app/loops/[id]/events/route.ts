import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";

export const GET = withAnyAuth<never, "/loops/[id]/events">(() =>
  Promise.resolve(loopsRemovedResponse())
);

export const POST = withRequestCompleted(() => loopsRemovedResponse());
