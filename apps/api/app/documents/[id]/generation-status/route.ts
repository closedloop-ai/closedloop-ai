import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const GET = withAnyAuth<never, "/documents/[id]/generation-status">(() =>
  Promise.resolve(loopsRemovedResponse())
);
