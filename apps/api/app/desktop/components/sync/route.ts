import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { failure } from "@repo/api/src/types/common";
import { DesktopComponentsSyncRestErrorCode } from "@repo/api/src/types/desktop-write-lane";
import { NextResponse } from "next/server";
import {
  readBoundedJsonBody,
  requireComputeTargetId,
} from "@/app/desktop/route-helpers";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { parseDesktopAgentComponentsPayload } from "@/lib/desktop-agent-components-parse";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import { writeInShape } from "@/lib/record-write-in-transaction";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  successResponse,
} from "@/lib/route-utils";
import { componentSyncReceiptWrite } from "./component-sync-receipt";
import type { DesktopComponentsSyncResponse } from "./contract";
import { desktopComponentsSyncService } from "./service";

const DESKTOP_COMPONENTS_SYNC_REQUEST_MAX_BYTES = 262_144;

export const maxDuration = 60;

export const POST = withAnyAuth<
  DesktopComponentsSyncResponse,
  "/desktop/components/sync"
>(
  withOperationReceipts(
    OperationKind.DesktopSync,
    async ({ user, clerkUserId }, request, _params, receipts) => {
      const { computeTargetId, response: computeTargetIdResponse } =
        requireComputeTargetId(request);
      if (computeTargetIdResponse) {
        return computeTargetIdResponse;
      }

      const { rawBody, response } = await readBoundedJsonBody(
        request,
        DESKTOP_COMPONENTS_SYNC_REQUEST_MAX_BYTES
      );
      if (response) {
        return response;
      }

      const parsed = parseDesktopAgentComponentsPayload(rawBody);
      if (!parsed.ok) {
        if (parsed.schemaVersionSkew) {
          return badRequestResponse("Invalid component sync payload", {
            code: DesktopComponentsSyncRestErrorCode.SchemaVersionUnsupported,
          });
        }
        return NextResponse.json(
          failure("Invalid component sync payload", {
            code: DesktopComponentsSyncRestErrorCode.ValidationFailed,
            details: { reason: parsed.reason },
          }),
          { status: 422 }
        );
      }

      try {
        const input = {
          clerkUserId,
          computeTargetId,
          organizationId: user.organizationId,
          payload: parsed.payload,
          userId: user.id,
        };
        const result = await writeInShape(
          receipts.whenRecording((tx) =>
            receipts.record(tx, componentSyncReceiptWrite())
          ),
          {
            unrecorded: () => desktopComponentsSyncService.sync(input),
            recorded: (recordWrite) =>
              desktopComponentsSyncService.sync(input, recordWrite),
          }
        );

        if (result.ok) {
          return successResponse(result.value);
        }
        return forbiddenResponse();
      } catch (error) {
        return errorResponse("Failed to sync component inventory", error);
      }
    }
  )
);
