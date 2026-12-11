import { LoopsEndpointRemoval } from "@repo/api/src/types/endpoint-removal";
import { goneResponse } from "@/lib/route-utils";

export function loopsRemovedResponse() {
  return goneResponse(LoopsEndpointRemoval.Message, {
    code: LoopsEndpointRemoval.Code,
  });
}
