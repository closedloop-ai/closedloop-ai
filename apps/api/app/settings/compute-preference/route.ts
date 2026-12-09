import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const GET = withAnyAuth<never, "/settings/compute-preference">(() =>
  Promise.resolve(loopsRemovedResponse())
);

export const PUT = withAnyAuth<never, "/settings/compute-preference">(() =>
  Promise.resolve(loopsRemovedResponse())
);
