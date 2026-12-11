import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const GET = withAnyAuth<never, "/loops">(() =>
  Promise.resolve(loopsRemovedResponse())
);

export const POST = withAnyAuth<never, "/loops">(
  () => Promise.resolve(loopsRemovedResponse()),
  { requiredScopes: ["write"] }
);
