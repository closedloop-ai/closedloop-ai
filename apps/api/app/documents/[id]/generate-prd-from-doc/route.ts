import type { Document } from "@repo/api/src/types/document";
import { GeneratePrdEndpointRemoval } from "@repo/api/src/types/endpoint-removal";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { goneResponse } from "@/lib/route-utils";

export const POST = withAnyAuth<
  Document,
  "/documents/[id]/generate-prd-from-doc"
>(
  () =>
    Promise.resolve(
      goneResponse(GeneratePrdEndpointRemoval.Message, {
        code: GeneratePrdEndpointRemoval.Code,
      })
    ),
  { requiredScopes: ["write"] }
);
