import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { loopsRemovedResponse } from "@/lib/loops-removed-response";

export const GET = withAnyAuth<
  never,
  "/documents/[id]/inherited-additional-repos"
>(() => Promise.resolve(loopsRemovedResponse()));
