import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const POST = withAnyAuth<never, "/loops/[id]/manual-events">(
  () => Promise.resolve(loopsRemovedResponse()),
  { requiredScopes: ["write"] }
);
