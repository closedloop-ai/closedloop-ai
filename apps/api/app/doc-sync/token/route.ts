import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { log } from "@repo/observability/log";
import type {
  DOC_SYNC_TOKEN_PATH,
  DocSyncTokenResponse,
} from "@repo/realtime-contract/protocol";
import { env } from "@/env";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  parseBody,
  serviceUnavailableResponse,
  successResponse,
} from "@/lib/route-utils";
import { realtimeTokenSigning } from "../../realtime/token/token-signing";
import { docSyncInternalClient } from "../internal/internal-client";
import { ownerUrlFor } from "../owner/owner-url";
import {
  DOC_SYNC_TOKEN_ISSUED_EVENT,
  DocSyncTokenErrorCode,
  docSyncTokenRequestSchema,
} from "./doc-sync-token-contract";
import { failureResponse } from "./doc-sync-token-responses";
import { docSyncTokenService } from "./service";

export const POST = withAnyAuth<
  DocSyncTokenResponse,
  typeof DOC_SYNC_TOKEN_PATH
>(
  async ({ user, authMethod }, request) => {
    const signing = realtimeTokenSigning();
    const url = env.DOC_SYNC_PUBLIC_URL;
    if (signing === undefined || url === undefined) {
      return serviceUnavailableResponse(DOC_SYNC_NOT_CONFIGURED_MESSAGE, {
        code: DocSyncTokenErrorCode.NotConfigured,
      });
    }
    const { body, errorResponse: invalidBody } = await parseBody(
      request,
      docSyncTokenRequestSchema
    );
    if (invalidBody) {
      return invalidBody;
    }
    try {
      const result = await docSyncTokenService.issueToken({
        user,
        room: body.room,
        signing,
      });
      if (!result.ok) {
        return failureResponse(result.error);
      }
      const { issued, slug, firstOpenSeed } = result.value;
      log.debug(DOC_SYNC_TOKEN_ISSUED_EVENT, {
        userId: user.id,
        organizationId: user.organizationId,
        slug,
        authMethod,
        expiresAt: issued.expiresAt,
      });
      const ownerUrl = ownerUrlFor(
        body.room,
        url,
        await docSyncInternalClient().listOwners()
      );
      return successResponse({
        ...issued,
        url,
        firstOpenSeed,
        ...(ownerUrl === undefined ? {} : { ownerUrl }),
      });
    } catch (error) {
      return errorResponse("Unable to issue document sync token", error);
    }
  },
  { requiredScopes: [ApiKeyScope.Write] }
);

const DOC_SYNC_NOT_CONFIGURED_MESSAGE = "Document sync is not configured";
