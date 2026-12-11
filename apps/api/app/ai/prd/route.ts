import { GeneratePrdEndpointRemoval } from "@repo/api/src/types/endpoint-removal";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { goneResponse } from "@/lib/route-utils";

export const POST = withRequestCompleted(() =>
  goneResponse(GeneratePrdEndpointRemoval.Message, {
    code: GeneratePrdEndpointRemoval.Code,
  })
);
