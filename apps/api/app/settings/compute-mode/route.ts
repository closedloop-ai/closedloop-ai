import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withAuth } from "@/lib/auth/with-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const GET = withAnyAuth<never, "/settings/compute-mode">(() =>
  Promise.resolve(loopsRemovedResponse())
);

export const PUT = withAuth<never, "/settings/compute-mode">(() =>
  Promise.resolve(loopsRemovedResponse())
);
