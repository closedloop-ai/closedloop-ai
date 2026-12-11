import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type {
  DeletePublicRepositoryResponse,
  PublicRepositoryResponse,
} from "@repo/api/src/types/github";
import { Status } from "@repo/api/src/types/result";
import { z } from "zod";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import { recordOrganizationWrite } from "@/lib/organization-write-receipt";
import {
  badRequestResponse,
  conflictResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  AddPublicRepositoryErrorCode,
  publicRepositoryService,
} from "./service";

const addPublicRepositoryValidator = z.object({
  url: z.string().min(1),
});

export const POST = withAnyAuth<
  PublicRepositoryResponse,
  "/integrations/github/public-repositories"
>(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async ({ user }, request, _params, receipts) => {
      const { body, errorResponse: parseError } = await parseBody(
        request,
        addPublicRepositoryValidator
      );
      if (parseError) {
        return parseError;
      }

      const result = await publicRepositoryService.addPublicRepository(
        user.organizationId,
        user.id,
        body.url,
        recordOrganizationWrite(receipts)
      );

      if (result.ok) {
        return successResponse(
          withOperationReceipt(
            {
              id: result.value.id,
              url: result.value.htmlUrl,
              fullName: result.value.fullName,
              name: result.value.name,
              owner: result.value.owner,
              private: false,
              lastPushedAt: null,
            },
            receipts
          )
        );
      }

      if (result.error === Status.NotFound) {
        return notFoundResponse("GitHub repository");
      }

      if (result.error === Status.Error) {
        return errorResponse(
          "GitHub API error",
          new Error("GitHub API request failed")
        );
      }

      if (result.error === Status.Conflict) {
        return conflictResponse(
          "Repository already added to this organization"
        );
      }

      if (result.error === AddPublicRepositoryErrorCode.RepositoryNotPublic) {
        return badRequestResponse(
          "This repository is private. Only public repositories can be added."
        );
      }

      return badRequestResponse("Invalid GitHub repository URL");
    }
  )
);

export const DELETE = withAnyAuth<
  DeletePublicRepositoryResponse,
  "/integrations/github/public-repositories"
>(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async ({ user }, request, _params, receipts) => {
      const id = request.nextUrl.searchParams.get("id");
      if (!id) {
        return badRequestResponse("id query parameter is required");
      }

      await publicRepositoryService.removePublicRepository(
        user.organizationId,
        id,
        recordOrganizationWrite(receipts)
      );

      return successResponse(withOperationReceipt({ deleted: true }, receipts));
    }
  )
);
