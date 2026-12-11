import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { Status } from "@repo/api/src/types/result";
import type {
  CreateStorybookStoryLinkResult,
  StorybookStoryLinkList,
} from "@repo/api/src/types/storybook-story-link";
import type { NextRequest } from "next/server";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import type {
  AuthContext,
  AuthenticatedJsonResponse,
  RouteContext,
} from "@/lib/auth/with-auth";
import { resolveArtifactIdentifier } from "@/lib/identifier-utils";
import {
  type OperationReceiptRecorder,
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { storybookStoryLinksService } from "./service";
import {
  createStorybookStoryLinkValidator,
  listStorybookStoryLinksQueryValidator,
} from "./validators";

const UNLINKABLE_DOCUMENT_MESSAGE =
  "Storybook stories link only from a PRD, implementation plan or issue";

export const GET = withAnyAuth<
  StorybookStoryLinkList,
  "/artifact-links/storybook-stories"
>(async ({ user }, request) => {
  try {
    const { params, errorResponse: parseError } = parseQueryParams(
      request,
      listStorybookStoryLinksQueryValidator
    );
    if (parseError) {
      return parseError;
    }
    const documentArtifactId = await resolveArtifactIdentifier(
      params.documentId,
      user.organizationId
    );
    if (!documentArtifactId) {
      return notFoundResponse("Document");
    }
    const links = await storybookStoryLinksService.listForDocument(
      user.organizationId,
      documentArtifactId
    );
    return successResponse({ links });
  } catch (error) {
    return errorResponse("Failed to fetch Storybook story links", error);
  }
});

export const POST = withAnyAuth<
  CreateStorybookStoryLinkResult,
  "/artifact-links/storybook-stories"
>(withOperationReceipts(OperationKind.LinkCreate, createStoryLinkResponse), {
  requiredScopes: ["write"],
});

async function createStoryLinkResponse(
  { user }: AuthContext,
  request: NextRequest,
  _params: RouteContext<"/artifact-links/storybook-stories">["params"],
  receipts: OperationReceiptRecorder
): Promise<AuthenticatedJsonResponse<CreateStorybookStoryLinkResult>> {
  try {
    const { body, errorResponse: parseError } = await parseBody(
      request,
      createStorybookStoryLinkValidator
    );
    if (parseError) {
      return parseError;
    }
    const documentArtifactId = await resolveArtifactIdentifier(
      body.documentId,
      user.organizationId
    );
    if (!documentArtifactId) {
      return notFoundResponse("Document");
    }
    const result = await storybookStoryLinksService.create({
      organizationId: user.organizationId,
      userId: user.id,
      documentArtifactId,
      reference: {
        storyId: body.targetId,
        branchName: body.branchName ?? null,
        deploymentUrl: body.deploymentUrl ?? null,
      },
      recordLink: receipts.whenRecording<{ id: string; created: boolean }>(
        (tx, link) =>
          receipts.record(tx, {
            operationKind: OperationKind.LinkCreate,
            outcome: link.created
              ? OperationReceiptOutcome.Committed
              : OperationReceiptOutcome.NoOp,
            targetArtifactId: documentArtifactId,
            linkId: link.id,
          })
      ),
    });
    if (result.ok) {
      return successResponse(withOperationReceipt(result.value, receipts));
    }
    return result.error === Status.NotFound
      ? notFoundResponse("Document")
      : badRequestResponse(UNLINKABLE_DOCUMENT_MESSAGE);
  } catch (error) {
    return errorResponse("Failed to create Storybook story link", error);
  }
}
