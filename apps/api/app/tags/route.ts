import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { machineWriteReceipt } from "@/lib/machine-write-receipt";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  conflictResponse,
  errorResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import {
  DuplicateNameError,
  type ExactNameTagRow,
  type TagListReadQuery,
  tagService,
} from "./service";
import { createTagValidator, tagListQuerySchema } from "./validators";

export const GET = withAnyAuth<TagsGetResponse, "/tags">(
  async ({ user }, request) => {
    const { params, errorResponse: parseError } = parseQueryParams(
      request,
      tagListQuerySchema
    );
    if (parseError) {
      return parseError;
    }

    const { includeTotal, ...query } = params;
    try {
      if (query.name !== undefined) {
        const tag = await tagService.findByExactName(
          user.organizationId,
          query.name
        );
        const items = tag ? [tag] : [];
        return successResponse(
          includeTotal ? { items, total: items.length, hasMore: false } : items
        );
      }
      if (includeTotal) {
        return successResponse(
          await tagService.findPageByOrg(user.organizationId, query)
        );
      }
      if (hasNarrowingParams(query)) {
        return successResponse(
          await tagService.findManyByOrg(user.organizationId, query)
        );
      }
      return successResponse(await tagService.findByOrg(user.organizationId));
    } catch (error) {
      return errorResponse("Failed to fetch tags", error);
    }
  }
);

export const POST = withAnyAuth(
  withOperationReceipts<CreatedTag, "/tags">(
    OperationKind.OrganizationWrite,
    async ({ user }, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } = await parseBody(
          request,
          createTagValidator
        );
        if (parseError) {
          return parseError;
        }

        const tag = await tagService.create(
          user.organizationId,
          user.id,
          body,
          receipts.whenRecording((tx) =>
            receipts.record(
              tx,
              machineWriteReceipt(OperationKind.OrganizationWrite, true)
            )
          )
        );
        return successResponse(withOperationReceipt(tag, receipts));
      } catch (error) {
        if (error instanceof DuplicateNameError) {
          return conflictResponse("Tag with this name already exists");
        }
        return errorResponse("Failed to create tag", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);

type TagsGetResponse =
  | Awaited<ReturnType<typeof tagService.findByOrg>>
  | Awaited<ReturnType<typeof tagService.findPageByOrg>>
  | ExactNameTagRow[]
  | ExactNameTagPage;

type ExactNameTagPage = {
  items: ExactNameTagRow[];
  total: number;
  hasMore: boolean;
};

type CreatedTag = Awaited<ReturnType<typeof tagService.create>>;

function hasNarrowingParams(query: TagListReadQuery): boolean {
  return (
    query.limit !== undefined ||
    query.offset !== undefined ||
    query.search !== undefined
  );
}
