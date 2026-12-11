import type { AuditVerifyResult } from "@repo/api/src/types/audit";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { auditLedgerService } from "../audit-ledger-service";

export const POST = withAnyAuth<AuditVerifyResult, "/audit/verify">(
  async ({ user }) => {
    try {
      const result = await auditLedgerService.verifyChain(user.organizationId);
      if (result.ok) {
        const head = await auditLedgerService.readHead(user.organizationId);
        return successResponse({ ok: true, head });
      }
      return successResponse({
        ok: false,
        brokenAtSeq: result.brokenAtSeq.toString(),
        reason: result.reason,
      });
    } catch (error) {
      return errorResponse("Failed to verify audit chain", error);
    }
  },
  { requiredScopes: ["read"] }
);
