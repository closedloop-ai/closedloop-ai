import { RoutinesEndpointRemoval } from "@repo/api/src/types/endpoint-removal";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { badRequestResponse } from "@/lib/route-utils";

export const POST = withAnyAuth<never, "/desktop/routines/sync">(() =>
  Promise.resolve(
    badRequestResponse(RoutinesEndpointRemoval.Message, {
      code: RoutinesEndpointRemoval.Code,
    })
  )
);
