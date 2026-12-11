import { withAuth } from "@/lib/auth/with-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const PUT = withAuth<never, "/settings/api-keys/user">(() =>
  Promise.resolve(loopsRemovedResponse())
);

export const DELETE = withAuth<never, "/settings/api-keys/user">(() =>
  Promise.resolve(loopsRemovedResponse())
);
