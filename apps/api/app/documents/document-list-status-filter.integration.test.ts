import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  type ArtifactStatus,
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { readDocumentListPage } from "@/__tests__/support/documents/document-list-page.test-db";
import {
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";
import type * as OffsetRead from "./document-list-offset-read";
import { documentListRead } from "./document-list-read";
import { documentListService } from "./document-list-service";

let mockAuthContext: AuthContext = createTestAuthContext();
const afterIdRead = vi.fn(async () => undefined);

vi.mock("./document-list-offset-read", async (importOriginal) => {
  const actual = await importOriginal<typeof OffsetRead>();
  return {
    ...actual,
    readDocumentListIds: async (
      ...args: Parameters<typeof actual.readDocumentListIds>
    ) => {
      const ids = await actual.readDocumentListIds(...args);
      await afterIdRead();
      return ids;
    },
  };
});

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (auth: AuthContext, request: Request) => unknown) =>
    (request: Request) =>
      handler(mockAuthContext, request),
}));

import { GET } from "./route";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const PAGE_SIZE = 5;
const DECOY_COUNT = 11;

describeIfDb("document list status predicate (ISS-6778)", () => {
  it("returns a TODO that lives past the first page", async () => {
    const organizationId = await seedPagedCorpus();

    const page = await readDocumentListPage({
      organizationId,
      limit: PAGE_SIZE,
      offset: 0,
      status: [IssueStatus.Todo],
    });

    expect(page.items.map((item) => item.title)).toEqual(["Buried TODO issue"]);
    expect(page.total).toBe(1);
    expect(page.hasMore).toBe(false);
  });

  it("cannot reach that TODO from page one when the same read carries no status", async () => {
    const organizationId = await seedPagedCorpus();

    const page = await readDocumentListPage({
      organizationId,
      limit: PAGE_SIZE,
      offset: 0,
    });

    expect(page.items).toHaveLength(PAGE_SIZE);
    expect(page.items.map((item) => item.title)).not.toContain(
      "Buried TODO issue"
    );
    expect(page.total).toBe(DECOY_COUNT + 1);
  });

  it("excludes a row that exists in the org but carries another status", async () => {
    const organizationId = await createTestOrganization();
    await createIssue(organizationId, {
      name: "Wanted",
      status: IssueStatus.Todo,
    });
    await createIssue(organizationId, {
      name: "Unwanted",
      status: IssueStatus.Done,
    });

    expect(await findTitles(organizationId, [IssueStatus.Todo])).toEqual([
      "Wanted",
    ]);
  });

  it("unions a multi-value status set rather than intersecting it", async () => {
    const organizationId = await createTestOrganization();
    await createIssue(organizationId, {
      name: "A todo",
      status: IssueStatus.Todo,
    });
    await createIssue(organizationId, {
      name: "An in-progress",
      status: IssueStatus.InProgress,
    });
    await createIssue(organizationId, {
      name: "A done",
      status: IssueStatus.Done,
    });

    const titles = await findTitles(organizationId, [
      IssueStatus.Todo,
      IssueStatus.InProgress,
    ]);

    expect([...titles].sort()).toEqual(["A todo", "An in-progress"]);
  });

  it("applies no narrowing at all when no status is requested", async () => {
    const organizationId = await createTestOrganization();
    await createIssue(organizationId, {
      name: "A todo",
      status: IssueStatus.Todo,
    });
    await createIssue(organizationId, {
      name: "A done",
      status: IssueStatus.Done,
    });

    const documents = await documentListRead.findAllDocuments({
      organizationId,
    });

    expect([...documents.map((d) => d.title)].sort()).toEqual([
      "A done",
      "A todo",
    ]);
  });

  it("returns nothing, not everything, for a status no row carries", async () => {
    const organizationId = await createTestOrganization();
    await createIssue(organizationId, {
      name: "A todo",
      status: IssueStatus.Todo,
    });

    expect(await findTitles(organizationId, [IssueStatus.Blocked])).toEqual([]);
  });

  it("composes with the type filter instead of replacing it", async () => {
    const organizationId = await createTestOrganization();
    await createIssue(organizationId, {
      name: "In-review issue",
      status: IssueStatus.InReview,
    });
    await createDocumentArtifact(organizationId, {
      name: "In-review PRD",
      status: DocumentStatus.InReview,
    });

    expect(
      await findTitles(organizationId, [DocumentStatus.InReview], {
        type: DocumentType.Prd,
      })
    ).toEqual(["In-review PRD"]);
  });

  it("keeps an off-vocabulary row reachable by the status it actually carries", async () => {
    const organizationId = await createTestOrganization();
    await createIssue(organizationId, {
      name: "Off-vocabulary feature",
      status: DocumentStatus.Obsolete,
    });
    await createIssue(organizationId, {
      name: "Ordinary feature",
      status: IssueStatus.Todo,
    });

    expect(
      await findTitles(organizationId, [DocumentStatus.Obsolete], {
        type: DocumentType.Feature,
      })
    ).toEqual(["Off-vocabulary feature"]);
  });

  it.each([
    [
      "bare-array",
      async (organizationId: string) => {
        const read = await documentListService.findArrayWithContinuation({
          organizationId,
          status: [IssueStatus.Todo],
        });
        return read.ok ? read.value.items.map((item) => item.title) : [];
      },
    ],
    ["direct", (id: string) => findTitles(id, [IssueStatus.Todo])],
  ])("%s read drops a row edited out of its filter", async (_arm, read) => {
    const organizationId = await createTestOrganization();
    for (const name of ["Kept", "Moved"]) {
      await createIssue(organizationId, { name, status: IssueStatus.Todo });
    }
    afterIdRead.mockImplementationOnce(async () => {
      await withDb((db) =>
        db.artifact.updateMany({
          where: { organizationId, name: "Moved" },
          data: { status: IssueStatus.Done },
        })
      );
    });

    expect(await read(organizationId)).toEqual(["Kept"]);
  });

  it("narrows through the real HTTP route, not just the service (ISS-6778)", async () => {
    const organizationId = await seedRouteCorpus();
    mockAuthContext = createTestAuthContext({
      user: { ...createTestAuthContext().user, organizationId },
    });

    const response = await GET(
      new NextRequest(
        `http://localhost:3002/documents?limit=${PAGE_SIZE}&includeTotal=true&status=${IssueStatus.Todo}&status=${IssueStatus.InProgress}`,
        { method: "GET" }
      ),
      createMockRouteContext({})
    );
    const body = (await response.json()) as {
      data: { items: { title: string; status: string }[]; total: number };
    };

    expect(response.status).toBe(200);
    expect([...body.data.items.map((item) => item.title)].sort()).toEqual([
      "Buried IN_PROGRESS issue",
      "Buried TODO issue",
    ]);
    expect(body.data.total).toBe(2);
  });

  it("rejects a comma-joined status at the route rather than widening the read", async () => {
    const organizationId = await seedRouteCorpus();
    mockAuthContext = createTestAuthContext({
      user: { ...createTestAuthContext().user, organizationId },
    });

    const response = await GET(
      new NextRequest(
        `http://localhost:3002/documents?limit=${PAGE_SIZE}&status=${IssueStatus.Todo},${IssueStatus.InProgress}`,
        { method: "GET" }
      ),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
  });
});

async function seedRouteCorpus(): Promise<string> {
  const organizationId = await seedPagedCorpus();
  await createIssue(organizationId, {
    name: "Buried IN_PROGRESS issue",
    status: IssueStatus.InProgress,
    createdAt: new Date(Date.UTC(2025, 11, 31)),
  });
  return organizationId;
}

async function seedPagedCorpus(): Promise<string> {
  const organizationId = await createTestOrganization();
  const base = Date.UTC(2026, 0, 1);
  const dayMs = 86_400_000;

  for (let index = 0; index < DECOY_COUNT; index++) {
    await createIssue(organizationId, {
      name: `Decoy issue ${index}`,
      status: index % 2 === 0 ? IssueStatus.Done : IssueStatus.InReview,
      createdAt: new Date(base + (index + 1) * dayMs),
    });
  }
  await createIssue(organizationId, {
    name: "Buried TODO issue",
    status: IssueStatus.Todo,
    createdAt: new Date(base),
  });

  return organizationId;
}

async function createIssue(
  organizationId: string,
  overrides: { name: string; status: ArtifactStatus; createdAt?: Date }
): Promise<void> {
  await createArtifact(organizationId, DocumentType.Feature, overrides);
}

async function createDocumentArtifact(
  organizationId: string,
  overrides: { name: string; status: ArtifactStatus; createdAt?: Date }
): Promise<void> {
  await createArtifact(organizationId, DocumentType.Prd, overrides);
}

async function createArtifact(
  organizationId: string,
  subtype: DocumentType,
  overrides: { name: string; status: ArtifactStatus; createdAt?: Date }
): Promise<void> {
  await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        subtype,
        ...overrides,
      },
      select: { id: true },
    })
  );
}

async function findTitles(
  organizationId: string,
  status: readonly ArtifactStatus[],
  extra: { type?: DocumentType } = {}
): Promise<string[]> {
  const documents = await documentListRead.findAllDocuments({
    organizationId,
    status,
    ...extra,
  });
  return documents.map((document) => document.title);
}
