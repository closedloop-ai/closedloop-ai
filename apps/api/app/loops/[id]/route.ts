import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const GET = withAnyAuth<never, "/loops/[id]">(() =>
  Promise.resolve(loopsRemovedResponse())
);

export const DELETE = withAnyAuth<never, "/loops/[id]">(
  () => Promise.resolve(loopsRemovedResponse()),
  { requiredScopes: ["delete"] }
);

export const PATCH = withAnyAuth<never, "/loops/[id]">(
  () => Promise.resolve(loopsRemovedResponse()),
  { requiredScopes: ["write"] }
);
