import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import {
  type ProjectArtifactBoardFilters,
  ProjectArtifactBoardGroup,
  projectArtifactBoardPagePath,
  projectArtifactBoardPageResponseValidator,
} from "@repo/api/src/types/project-artifact-board-page";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDbIssue } from "@/__tests__/support/artifacts/artifact-hierarchy.test-db";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";

let mockAuthContext: import("@/lib/auth/with-auth").AuthContext;

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: unknown, context: { params?: unknown }) =>
      handler(mockAuthContext, request, context?.params),
}));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));
vi.mock("@/app/artifacts/project-artifact-board-status-evidence", async () => {
  const { BoardStatusEvidence } = await import(
    "@/app/artifacts/project-artifact-board-roots"
  );
  return {
    resolveBoardStatusEvidence: vi.fn(() => BoardStatusEvidence.Stored),
  };
});

import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { GET } from "./route";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!hasDatabase)(
  "CT-08 real client path through GET route and board service",
  () => {
    afterEach(() => organizations.cleanup());

    it("carries an opaque cursor across two partial lanes without truncation", async () => {
      await organizations.run(async () => {
        const { projectId, rootOne, rootTwo } = await seedBoard();

        const firstPage = await readPage(projectId);
        expect(firstPage.lanes).toMatchObject([
          { cards: [{ artifact: { id: rootOne } }], complete: true, count: 1 },
          { cards: [], complete: false, count: 1 },
        ]);
        expect(firstPage.rootIds).toEqual([rootOne]);
        expect(firstPage.nextCursor).toBeDefined();

        const secondPage = await readPage(projectId, firstPage.nextCursor);
        expect(secondPage.lanes).toMatchObject([
          { cards: [], complete: true, count: 1 },
          { cards: [{ artifact: { id: rootTwo } }], complete: true, count: 1 },
        ]);
        expect(secondPage.rootIds).toEqual([rootTwo]);
        expect(secondPage.nextCursor).toBeUndefined();
      });
    });

    it("ISS-12929 724-F5 applies the client's filters in the database page and lane counts", async () => {
      await organizations.run(async () => {
        const { projectId, rootTwo } = await seedBoard();

        const page = await readPage(projectId, undefined, {
          search: "second",
          statuses: [IssueStatus.Done],
        });

        expect(page.rootIds).toEqual([rootTwo]);
        expect(page.lanes).toMatchObject([
          { cards: [{ artifact: { id: rootTwo } }], complete: true, count: 1 },
        ]);
        expect(page.nextCursor).toBeUndefined();
      });
    });

    it("AC-5 lanes roots by an enum custom field, with an empty-value lane", async () => {
      await organizations.run(async () => {
        const { organizationId, projectId, rootOne, rootTwo } =
          await seedBoard();
        const field = await withDb((db) =>
          db.customField.create({
            data: {
              organizationId,
              name: "Lane",
              fieldType: CustomFieldType.Enum,
              entityTypes: [CustomFieldEntityType.Document],
              showInTable: true,
              isSortable: true,
              isSearchable: true,
              enumOptions: { create: [{ name: "Alpha", sortOrder: 0 }] },
            },
            select: { id: true, enumOptions: { select: { id: true } } },
          })
        );
        const alpha = field.enumOptions[0]?.id ?? "";
        await withDb((db) =>
          db.customFieldValue.create({
            data: {
              customFieldId: field.id,
              organizationId,
              entityType: CustomFieldEntityType.Document,
              entityId: rootTwo,
              enumValueId: alpha,
              multiEnumValueIds: [],
              peopleValueIds: [],
            },
          })
        );

        const page = await readPage(projectId, undefined, undefined, {
          groupFieldId: field.id,
          pageSize: 10,
        });

        expect(page.lanes).toMatchObject([
          {
            id: LIST_PAGE_EMPTY_GROUP_KEY,
            count: 1,
            cards: [{ artifact: { id: rootOne } }],
          },
          { id: alpha, count: 1, cards: [{ artifact: { id: rootTwo } }] },
        ]);
      });
    });

    it("AC-5 names a reference field's lane by its target", async () => {
      await organizations.run(async () => {
        const { organizationId, projectId, rootOne } = await seedBoard();
        const target = await withDb((db) =>
          db.artifact.create({
            data: {
              organizationId,
              type: ArtifactType.Document,
              subtype: ArtifactSubtype.Doc,
              status: DocumentStatus.Draft,
              name: "Target doc",
            },
            select: { id: true },
          })
        );
        const field = await withDb((db) =>
          db.customField.create({
            data: {
              organizationId,
              name: "Related",
              fieldType: CustomFieldType.Reference,
              entityTypes: [CustomFieldEntityType.Document],
              showInTable: true,
              isSortable: true,
              isSearchable: true,
            },
            select: { id: true },
          })
        );
        await withDb((db) =>
          db.customFieldValue.create({
            data: {
              customFieldId: field.id,
              organizationId,
              entityType: CustomFieldEntityType.Document,
              entityId: rootOne,
              multiEnumValueIds: [],
              peopleValueIds: [],
              references: {
                create: [{ targetArtifactId: target.id, sortOrder: 0 }],
              },
            },
          })
        );

        const page = await readPage(projectId, undefined, undefined, {
          groupFieldId: field.id,
          pageSize: 10,
        });

        expect(page.lanes).toContainEqual(
          expect.objectContaining({
            id: target.id,
            label: "Target doc",
            cards: [
              expect.objectContaining({
                artifact: expect.objectContaining({ id: rootOne }),
              }),
            ],
          })
        );
      });
    });

    it("AC-5 lanes by groupBy when the field belongs to another organization", async () => {
      await organizations.run(async () => {
        const { projectId } = await seedBoard();
        const otherOrganizationId = await organizations.create();
        const foreign = await withDb((db) =>
          db.customField.create({
            data: {
              organizationId: otherOrganizationId,
              name: "Foreign",
              fieldType: CustomFieldType.Enum,
              entityTypes: [CustomFieldEntityType.Document],
              showInTable: true,
              isSortable: true,
              isSearchable: true,
            },
            select: { id: true },
          })
        );

        const page = await readPage(projectId, undefined, undefined, {
          groupFieldId: foreign.id,
          pageSize: 10,
        });

        expect(page.lanes.map((lane) => lane.id)).toEqual([
          IssueStatus.Todo,
          IssueStatus.Done,
        ]);
        expect(page.appliedGroupFieldId).toBeNull();
      });
    });

    it("AC-5 a field that is not a document field lanes by groupBy and says so", async () => {
      await organizations.run(async () => {
        const { organizationId, projectId } = await seedBoard();
        const sessionField = await withDb((db) =>
          db.customField.create({
            data: {
              organizationId,
              name: "Session lane",
              fieldType: CustomFieldType.Enum,
              entityTypes: [CustomFieldEntityType.Session],
              showInTable: true,
              isSortable: true,
              isSearchable: true,
            },
            select: { id: true },
          })
        );

        const page = await readPage(projectId, undefined, undefined, {
          groupFieldId: sessionField.id,
          pageSize: 10,
        });

        expect(page.lanes.map((lane) => lane.id)).toEqual([
          IssueStatus.Todo,
          IssueStatus.Done,
        ]);
        expect(page.appliedGroupFieldId).toBeNull();
      });
    });
  }
);

async function seedBoard() {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  mockAuthContext = createTestAuthContext({
    user: { ...createTestAuthContext().user, id: user.id, organizationId },
  });
  const projectId = await createTestProject(organizationId, user.id);
  const rootOne = await createDbIssue({
    organizationId,
    projectId,
    name: "First root",
    status: IssueStatus.Todo,
    sortOrder: 0,
  });
  const rootTwo = await createDbIssue({
    organizationId,
    projectId,
    name: "Second root",
    status: IssueStatus.Done,
    sortOrder: 1,
  });
  return {
    organizationId,
    projectId,
    rootOne: rootOne.id,
    rootTwo: rootTwo.id,
  };
}

async function readPage(
  projectId: string,
  cursor?: string,
  filters?: ProjectArtifactBoardFilters,
  overrides: { groupFieldId?: string; pageSize?: number } = {}
) {
  const path = projectArtifactBoardPagePath(projectId, {
    ...(cursor ? { cursor } : {}),
    ...(filters ? { filters } : {}),
    groupBy: ProjectArtifactBoardGroup.Status,
    pageSize: 1,
    ...overrides,
  });
  const response = await GET(
    createMockRequest({ url: `http://localhost:3002${path}` }),
    createMockRouteContext({ id: projectId })
  );
  if (response.status !== 200) {
    throw new Error(`board read answered ${response.status}`);
  }
  const body = await response.json();
  return projectArtifactBoardPageResponseValidator.parse(body.data);
}
