import type { CustomFieldReferenceResolveResponse } from "@repo/api/src/types/custom-field";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  DisallowedReferenceSourceError,
  ReferenceFieldNotFoundError,
  referenceSearchService,
} from "../../reference-search-service";
import { referenceTargetResolveValidator } from "../../reference-search-validators";

export const POST = withAnyAuth<
  CustomFieldReferenceResolveResponse,
  "/custom-fields/references/resolve"
>(
  async ({ user }, request) => {
    const { body, errorResponse: parseError } = await parseBody(
      request,
      referenceTargetResolveValidator
    );
    if (parseError) {
      return parseError;
    }

    try {
      const result = await referenceSearchService.resolveTargets(
        body.targetIds,
        user.organizationId
      );
      if (body.labels === undefined || body.fieldId === undefined) {
        return successResponse(result);
      }
      const labelResolution = await referenceSearchService.resolveLabels(
        body.fieldId,
        body.labels,
        user.organizationId
      );
      return successResponse({ ...result, ...labelResolution });
    } catch (error) {
      if (error instanceof ReferenceFieldNotFoundError) {
        return notFoundResponse("Custom field");
      }
      if (error instanceof DisallowedReferenceSourceError) {
        return badRequestResponse(error.message);
      }
      return errorResponse("Failed to resolve reference targets", error);
    }
  },
  { requiredScopes: ["read"] }
);
