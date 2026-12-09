import {
  CustomFieldEntityType,
  type CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import { customFieldValuesService } from "@/app/custom-fields/values-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveDocumentId } from "@/lib/identifier-utils";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<CustomFieldValueDetail[]>(
  async ({ user }, _request, params) => {
    const { id } = await params;

    try {
      const documentId = await resolveDocumentId(id, user.organizationId);
      if (!documentId) {
        return notFoundResponse("Document");
      }
      const values = await customFieldValuesService.getValuesForEntity(
        CustomFieldEntityType.Document,
        documentId,
        user.organizationId
      );
      return successResponse(values);
    } catch (error) {
      return errorResponse("Failed to list custom field values", error);
    }
  }
);
