import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { observeStatements } from "@/__tests__/support/db-statement-observer";
import {
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

let mockAuthContext: AuthContext = createTestAuthContext();

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (auth: AuthContext, request: Request) => unknown) =>
    (request: Request) =>
      handler(mockAuthContext, request),
}));

import { GET } from "./route";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const LIST_ARMS = [
  ["the array read", "limit=10"],
  ["the paged read", "limit=10&includeTotal=true"],
  ["the keyset read", `limit=10&pageMode=${ListPageMode.Keyset}`],
] as const;

describeIfDb("document list status-mutation permissions (ISS-13792)", () => {
  let organizationId: string;

  beforeEach(async () => {
    organizationId = await createTestOrganization();
    await createDocument(organizationId, "Permission doc A", DocumentType.Prd);
    await createDocument(organizationId, "Permission doc B", DocumentType.Doc);
  });

  it.each(LIST_ARMS)(
    "%s sends single: false to a read-only key and true to a write key",
    async (_arm, query) => {
      const readOnly = await listRows(organizationId, query, [
        ApiKeyScope.Read,
      ]);
      const writer = await listRows(organizationId, query, [
        ApiKeyScope.Read,
        ApiKeyScope.Write,
      ]);

      expect([readOnly.status, writer.status]).toEqual([200, 200]);
      expect(singleWrites(readOnly.rows)).toEqual({
        "Permission doc A": false,
        "Permission doc B": false,
      });
      expect(singleWrites(writer.rows)).toEqual({
        "Permission doc A": true,
        "Permission doc B": true,
      });
      expect(readOnly.statementCount).toBe(writer.statementCount);
    }
  );
});

async function createDocument(
  organizationId: string,
  name: string,
  subtype: DocumentType
): Promise<void> {
  await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        subtype,
        name,
        status: DocumentStatus.Draft,
      },
      select: { id: true },
    })
  );
}

async function listRows(
  organizationId: string,
  query: string,
  apiKeyScopes: ApiKeyScope[]
): Promise<{
  rows: DocumentWithProject[];
  status: number;
  statementCount: number;
}> {
  mockAuthContext = createTestAuthContext({
    user: { ...createTestAuthContext().user, organizationId },
    authMethod: "api_key",
    apiKeyScopes,
  });
  const { result: response, statements } = await observeStatements(() =>
    GET(
      new NextRequest(`http://localhost:3002/documents?${query}`, {
        method: "GET",
      }),
      createMockRouteContext({})
    )
  );
  const body = (await response.json()) as {
    data: DocumentWithProject[] | { items: DocumentWithProject[] };
  };
  const rows = Array.isArray(body.data) ? body.data : body.data.items;
  return { rows, status: response.status, statementCount: statements.length };
}

function singleWrites(
  rows: readonly DocumentWithProject[]
): Record<string, boolean | undefined> {
  return Object.fromEntries(
    rows.map((row) => [
      row.title,
      row.statusMutation?.permissions?.[DocumentStatusMutationOperation.Single],
    ])
  );
}
