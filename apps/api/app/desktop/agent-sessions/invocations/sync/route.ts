import {
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_BATCH_BYTES,
  type AgentComponentInvocationSyncAck,
  AgentComponentInvocationSyncRejectReason,
  isSupportedAgentComponentInvocationSyncProtocolVersion,
} from "@repo/api/src/types/agent-component-invocation";
import { agentComponentInvocationSyncBatchSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { failure } from "@repo/api/src/types/common";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJsonBody } from "@/app/desktop/route-helpers";
import { sanitizePostgresText } from "@/lib/agent-sessions-text-sanitizer";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  successResponse,
} from "@/lib/route-utils";
import { invocationSyncReceiptWrite } from "./invocation-sync-receipt";
import { desktopAgentComponentInvocationsSyncService } from "./service";

export const POST = withAnyAuth<
  AgentComponentInvocationSyncAck,
  "/desktop/agent-sessions/invocations/sync"
>(
  withOperationReceipts(
    OperationKind.DesktopSync,
    async ({ user, clerkUserId, authMethod }, request, _params, receipts) => {
      const computeTargetId = new URL(request.url).searchParams
        .get("computeTargetId")
        ?.trim();
      if (!computeTargetId) {
        return badRequestResponse("computeTargetId is required");
      }

      const { rawBody, response } = await readBoundedJsonBody(
        request,
        AGENT_COMPONENT_INVOCATION_SYNC_MAX_BATCH_BYTES
      );
      if (response) {
        return response;
      }
      if (hasUnsupportedProtocolVersion(rawBody)) {
        return NextResponse.json(
          failure("Unsupported component invocation sync protocol", {
            code: AgentComponentInvocationSyncRejectReason.ProtocolUnsupported,
          }),
          { status: 501 }
        );
      }
      const parsed = agentComponentInvocationSyncBatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        logInvocationSyncValidationFailure({
          computeTargetId,
          issues: parsed.error.issues,
          organizationId: user.organizationId,
          rawBody,
        });
        return badRequestResponse("Invalid component invocation sync payload");
      }
      const part = parsed.data.parts[0];
      if (!part) {
        return badRequestResponse("Invalid component invocation sync payload");
      }

      try {
        const result = await desktopAgentComponentInvocationsSyncService.sync(
          {
            authMethod,
            clerkUserId,
            computeTargetId,
            organizationId: user.organizationId,
            part,
            userId: user.id,
          },
          receipts.whenRecording((tx, ingested) =>
            receipts.record(tx, invocationSyncReceiptWrite(ingested))
          )
        );
        if (result.ok) {
          return successResponse(withOperationReceipt(result.value, receipts));
        }
        return forbiddenResponse({ code: result.error });
      } catch (error) {
        return errorResponse("Failed to sync component invocations", error);
      }
    }
  )
);

function hasUnsupportedProtocolVersion(rawBody: unknown): boolean {
  if (
    typeof rawBody !== "object" ||
    rawBody === null ||
    Array.isArray(rawBody)
  ) {
    return false;
  }
  const protocolVersion = Reflect.get(rawBody, "protocolVersion");
  return (
    typeof protocolVersion === "number" &&
    !isSupportedAgentComponentInvocationSyncProtocolVersion(protocolVersion)
  );
}

const rejectedPartIdentitySchema = z
  .object({
    parts: z
      .array(
        z.object({
          externalGenerationId: z.string().optional().catch(undefined),
          externalSessionId: z.string().optional().catch(undefined),
          partIndex: z.number().int().optional().catch(undefined),
        })
      )
      .optional()
      .catch(undefined),
  })
  .catch({});

const MAX_LOGGED_VALIDATION_ISSUES = 20;

function logInvocationSyncValidationFailure(context: {
  computeTargetId: string;
  issues: readonly z.core.$ZodIssue[];
  organizationId: string;
  rawBody: unknown;
}): void {
  const part = rejectedPartIdentitySchema.parse(context.rawBody).parts?.[0];
  log.error("Agent component invocation sync payload rejected", {
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    externalSessionId: part?.externalSessionId,
    externalGenerationId: part?.externalGenerationId,
    partIndex: part?.partIndex,
    issueCount: context.issues.length,
    issues: context.issues
      .slice(0, MAX_LOGGED_VALIDATION_ISSUES)
      .map((issue) => ({
        path: issue.path.map(String).join("."),
        code: issue.code,
        message: sanitizePostgresText(issue.message),
      })),
  });
}
