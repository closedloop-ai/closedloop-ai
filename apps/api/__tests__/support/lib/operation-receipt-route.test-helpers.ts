import { randomUUID } from "node:crypto";
import {
  MCP_CLIENT_HEADER_VALUE,
  OperationEvidenceHeader,
} from "@repo/api/src/types/attribution-evidence";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { NextRequest } from "next/server";
import { receiptRouteState } from "@/__tests__/support/lib/operation-receipt-route.test-mocks";
import { createTestAuthContext } from "@/__tests__/utils/auth-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { createDocumentRecord } from "@/app/documents/document-service";

export function createReceiptRouteHarness() {
  const organizations = createCommittedTestOrganizationTracker();
  const organizationIds: string[] = [];
  return {
    async seedWorld() {
      const organizationId = await organizations.create();
      organizationIds.push(organizationId);
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      receiptRouteState.context = createTestAuthContext({
        user: { ...user, organizationId },
        authMethod: "api_key",
        apiKeyScopes: ["read", "write", "delete"],
        apiKeyId: randomUUID(),
      });
      return { organizationId, userId: user.id, projectId };
    },
    async seedDocument(
      world: { organizationId: string; userId: string; projectId: string },
      title: string
    ): Promise<string> {
      const document = await withDb.tx((tx) =>
        createDocumentRecord(tx, world.organizationId, world.userId, {
          content: "Receipt rollback content",
          projectId: world.projectId,
          status: DocumentStatus.Draft,
          title,
          type: DocumentType.Prd,
        })
      );
      if (!document) {
        throw new Error("Failed to seed the ISS-12552 document");
      }
      return document.id;
    },
    async cleanup() {
      await Promise.all(receiptRouteState.scheduled.splice(0));
      receiptRouteState.context = null;
      receiptRouteState.failReceiptInsert = false;
      receiptRouteState.forcedFailures = 0;
      receiptRouteState.failRejectedReceiptInsert = false;
      receiptRouteState.forcedRejectedFailures = 0;
      receiptRouteState.attributionFlagOn = true;
      receiptRouteState.attributionFlagEvaluations = 0;
      const orgIds = organizationIds.splice(0);
      await withDb((db) =>
        db.artifactOperationReceipt.deleteMany({
          where: { organizationId: { in: orgIds } },
        })
      );
      await organizations.cleanup();
    },
  };
}

export function failReceiptInserts(): void {
  receiptRouteState.failReceiptInsert = true;
}

export function forcedReceiptFailures(): number {
  return receiptRouteState.forcedFailures;
}

export function receiptRouteRequest(
  method: string,
  path: string,
  body?: unknown,
  clientCallId = `toolu_${randomUUID()}`
): NextRequest {
  return new NextRequest(`http://localhost:3002${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: {
      "Content-Type": "application/json",
      "x-internal-secret": "test-internal-secret",
      [OperationEvidenceHeader.McpClient]: MCP_CLIENT_HEADER_VALUE,
      [OperationEvidenceHeader.ClientCallId]: clientCallId,
    },
  });
}

export function receiptRouteParams<T>(params: T): { params: Promise<T> } {
  return { params: Promise.resolve(params) };
}

export function countReceipts(organizationId: string): Promise<number> {
  return withDb((db) =>
    db.artifactOperationReceipt.count({ where: { organizationId } })
  );
}

export function failRejectedReceiptInserts(): void {
  receiptRouteState.failRejectedReceiptInsert = true;
}

export function forcedRejectedReceiptFailures(): number {
  return receiptRouteState.forcedRejectedFailures;
}

export function turnAttributionFlagOff(): void {
  receiptRouteState.attributionFlagOn = false;
}

export function turnAttributionFlagOn(): void {
  receiptRouteState.attributionFlagOn = true;
}

export function apiKeyRouteRequest(
  method: string,
  path: string,
  body?: unknown
): NextRequest {
  return new NextRequest(`http://localhost:3002${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { "Content-Type": "application/json" },
  });
}

export function readReceipts(organizationId: string) {
  return withDb((db) =>
    db.artifactOperationReceipt.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      select: {
        operationKind: true,
        outcome: true,
        source: true,
        targetArtifactId: true,
        createdArtifactId: true,
        changedFields: true,
        route: true,
      },
    })
  );
}
