import { withAuth } from "@/lib/auth/with-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const GET = withAuth<never, "/loops/[id]/stream">(() =>
  Promise.resolve(loopsRemovedResponse())
);
