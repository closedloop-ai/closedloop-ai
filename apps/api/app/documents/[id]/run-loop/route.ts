import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const POST = withAnyAuth<never, "/documents/[id]/run-loop">(() =>
  Promise.resolve(loopsRemovedResponse())
);
