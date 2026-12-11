import type { AuditChainHead } from "@repo/api/src/types/audit";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { auditLedgerService } from "../audit-ledger-service";

export const GET = withAnyAuth<AuditChainHead, "/audit/head">(
  async ({ user }) => {
    try {
      const head = await auditLedgerService.readHead(user.organizationId);
      return successResponse(head);
    } catch (error) {
      return errorResponse("Failed to read audit chain head", error);
    }
  },
  { requiredScopes: ["read"] }
);
