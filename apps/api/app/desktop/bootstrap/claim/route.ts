import "server-only";

import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { handleBootstrapClaim } from "./service";

function handlePost(request: Request) {
  return handleBootstrapClaim(request);
}

export const POST = withRequestCompleted(handlePost);
