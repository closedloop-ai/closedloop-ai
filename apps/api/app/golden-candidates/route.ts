import {
  type GoldenCandidateListResponse,
  goldenCandidateListQuerySchema,
} from "@repo/api/src/types/golden-candidate";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { parseQueryParams, successResponse } from "@/lib/route-utils";
import { goldenCandidatesService } from "./service";

export const GET = withAnyAuth<
  GoldenCandidateListResponse,
  "/golden-candidates"
>(async ({ user }, request) => {
  const { params, errorResponse: parseError } = parseQueryParams(
    request,
    goldenCandidateListQuerySchema
  );
  if (parseError) {
    return parseError;
  }

  const response = await goldenCandidatesService.listAll({
    organizationId: user.organizationId,
    filters: params,
  });
  return successResponse(response);
});
