import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const POST = withAnyAuth<never, "/plans/start-loop-from-local">(
  () => Promise.resolve(loopsRemovedResponse()),
  { requiredScopes: ["write"] }
);
