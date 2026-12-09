import { ArtifactSubtype as CanonicalArtifactSubtype } from "@repo/api/src/types/artifact";
import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { ArtifactSubtype, ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  resolveTreeAnchors,
  type TreeAnchorFilters,
} from "@/app/artifacts/assigned-artifact-tree-anchors";
import { generateSlug } from "@/app/documents/document-utils";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

const WINDOW_FROM = new Date("2026-03-10T00:00:00.000Z");
const WINDOW_TO = new Date("2026-03-20T23:59:59.999Z");
const BEFORE_WINDOW = new Date("2026-03-09T23:59:59.999Z");
const AFTER_WINDOW = new Date("2026-03-21T00:00:00.000Z");

const ID = {
  prdDraft: "beef0000-0000-7000-8000-000000000001",
  prdExecuted: "beef0000-0000-7000-8000-000000000002",
  prdApproved: "beef0000-0000-7000-8000-000000000003",
  issueTodo: "beef0000-0000-7000-8000-000000000004",
  issueDone: "beef0000-0000-7000-8000-000000000005",
  nullSubtypeExecuted: "beef0000-0000-7000-8000-000000000006",
  nullSubtypeDraft: "beef0000-0000-7000-8000-000000000007",
  otherAssignee: "beef0000-0000-7000-8000-000000000008",
} as const;

type SeedRow = {
  id: string;
  subtype: ArtifactSubtype | null;
  status: string;
  priority: Priority | null;
  project: "a" | "b";
  createdAt: Date;
  updatedAt: Date;
  ofOtherAssignee?: true;
};

const SEED_ROWS: readonly SeedRow[] = [
  {
    id: ID.prdDraft,
    subtype: ArtifactSubtype.PRD,
    status: DocumentStatus.Draft,
    priority: Priority.High,
    project: "a",
    createdAt: WINDOW_FROM,
    updatedAt: WINDOW_FROM,
  },
  {
    id: ID.prdExecuted,
    subtype: ArtifactSubtype.PRD,
    status: DocumentStatus.Executed,
    priority: null,
    project: "a",
    createdAt: WINDOW_TO,
    updatedAt: WINDOW_TO,
  },
  {
    id: ID.prdApproved,
    subtype: ArtifactSubtype.PRD,
    status: DocumentStatus.Approved,
    priority: Priority.Low,
    project: "a",
    createdAt: BEFORE_WINDOW,
    updatedAt: AFTER_WINDOW,
  },
  {
    id: ID.issueTodo,
    subtype: ArtifactSubtype.ISSUE,
    status: IssueStatus.Todo,
    priority: Priority.Medium,
    project: "b",
    createdAt: AFTER_WINDOW,
    updatedAt: AFTER_WINDOW,
  },
  {
    id: ID.issueDone,
    subtype: ArtifactSubtype.ISSUE,
    status: IssueStatus.Done,
    priority: Priority.Urgent,
    project: "b",
    createdAt: AFTER_WINDOW,
    updatedAt: AFTER_WINDOW,
  },
  {
    id: ID.nullSubtypeExecuted,
    subtype: null,
    status: DocumentStatus.Executed,
    priority: null,
    project: "a",
    createdAt: BEFORE_WINDOW,
    updatedAt: AFTER_WINDOW,
  },
  {
    id: ID.nullSubtypeDraft,
    subtype: null,
    status: DocumentStatus.Draft,
    priority: Priority.High,
    project: "b",
    createdAt: WINDOW_FROM,
    updatedAt: AFTER_WINDOW,
  },
  {
    id: ID.otherAssignee,
    subtype: ArtifactSubtype.PRD,
    status: DocumentStatus.Draft,
    priority: Priority.High,
    project: "a",
    createdAt: WINDOW_FROM,
    updatedAt: WINDOW_FROM,
    ofOtherAssignee: true,
  },
];

type Fixture = {
  organizationId: string;
  assigneeId: string;
  viewerUserId: string;
  projectAId: string;
  projectBId: string;
  sharedTagId: string;
  issueOnlyTagId: string;
};

let fixture: Fixture;

async function seedFixture(): Promise<Fixture> {
  const organizationId = await organizations.create();
  const assignee = await createTestUser(organizationId);
  const viewer = await createTestUser(organizationId);
  const otherAssignee = await createTestUser(organizationId);
  const projectAId = await createTestProject(organizationId, assignee.id, {
    name: "Facet Project A",
  });
  const projectBId = await createTestProject(organizationId, assignee.id, {
    name: "Facet Project B",
  });

  for (const row of SEED_ROWS) {
    await withDb((db) =>
      db.artifact.create({
        data: {
          id: row.id,
          name: `facet-${row.id.slice(-2)}`,
          slug: generateSlug(),
          type: ArtifactType.DOCUMENT,
          subtype: row.subtype,
          status: row.status,
          priority: row.priority,
          organizationId,
          createdById: assignee.id,
          assigneeId: row.ofOtherAssignee ? otherAssignee.id : assignee.id,
          projectId: row.project === "a" ? projectAId : projectBId,
          createdAt: row.createdAt,
        },
        select: { id: true },
      })
    );
    await withDb((db) =>
      db.$executeRaw(
        Prisma.sql`UPDATE artifacts SET updated_at = ${row.updatedAt} WHERE id = ${row.id}::uuid`
      )
    );
  }

  const sharedTag = await withDb((db) =>
    db.tag.create({
      data: {
        organizationId,
        name: "facet-tag-shared",
        color: "#123456",
        createdById: assignee.id,
        tagArtifacts: {
          create: [{ artifactId: ID.prdDraft }, { artifactId: ID.issueTodo }],
        },
      },
      select: { id: true },
    })
  );
  const issueOnlyTag = await withDb((db) =>
    db.tag.create({
      data: {
        organizationId,
        name: "facet-tag-issue-only",
        color: "#654321",
        createdById: assignee.id,
        tagArtifacts: { create: [{ artifactId: ID.issueDone }] },
      },
      select: { id: true },
    })
  );

  await withDb((db) =>
    db.favoriteArtifact.createMany({
      data: [
        { userId: viewer.id, artifactId: ID.prdApproved },
        { userId: assignee.id, artifactId: ID.issueTodo },
      ],
    })
  );

  return {
    organizationId,
    assigneeId: assignee.id,
    viewerUserId: viewer.id,
    projectAId,
    projectBId,
    sharedTagId: sharedTag.id,
    issueOnlyTagId: issueOnlyTag.id,
  };
}

const ABSENT_ID = "beef0000-0000-7000-8000-0000000000ff";

function storesWindowFromAtFaceValue(): Promise<boolean> {
  return withDb(async (db) => {
    const rows = await db.$queryRaw<Array<{ exact: boolean }>>(
      Prisma.sql`
        SELECT (a.created_at = TIMESTAMP '2026-03-10 00:00:00.000') AS exact
        FROM artifacts a
        WHERE a.id = ${ID.prdDraft}::uuid
      `
    );
    return rows[0]?.exact === true;
  });
}

async function anchorIds(filters: TreeAnchorFilters): Promise<string[]> {
  const { ids } = await resolveTreeAnchors(
    fixture.assigneeId,
    fixture.organizationId,
    fixture.viewerUserId,
    filters
  );
  return [...ids].sort();
}

function sorted(...ids: string[]): string[] {
  return [...ids].sort();
}

describe.skipIf(!hasDatabase)("assigned-tree anchor facets (Postgres)", () => {
  beforeAll(async () => {
    fixture = await seedFixture();
  });

  afterAll(async () => {
    await organizations.cleanup();
  });

  it("admits every row of the assignee and none of another's with no facet", async () => {
    await expect(anchorIds({})).resolves.toEqual(
      sorted(
        ID.prdDraft,
        ID.prdExecuted,
        ID.prdApproved,
        ID.issueTodo,
        ID.issueDone,
        ID.nullSubtypeExecuted,
        ID.nullSubtypeDraft
      )
    );
  });

  it("narrows on subtype, and does NOT hide a row stored as the ISSUE alias", async () => {
    await expect(
      anchorIds({ subtypes: [ArtifactSubtype.FEATURE] })
    ).resolves.toEqual(sorted(ID.issueTodo, ID.issueDone));

    await expect(
      anchorIds({ subtypes: [ArtifactSubtype.PRD] })
    ).resolves.toEqual(sorted(ID.prdDraft, ID.prdExecuted, ID.prdApproved));
  });

  it("drops a NULL-subtype row from every subtype selection", async () => {
    for (const subtype of Object.values(CanonicalArtifactSubtype)) {
      const ids = await anchorIds({ subtypes: [subtype] });

      expect(ids).not.toContain(ID.nullSubtypeExecuted);
      expect(ids).not.toContain(ID.nullSubtypeDraft);
    }
  });

  it("selects the union when several subtypes are requested", async () => {
    await expect(
      anchorIds({ subtypes: [ArtifactSubtype.PRD, ArtifactSubtype.FEATURE] })
    ).resolves.toEqual(
      sorted(
        ID.prdDraft,
        ID.prdExecuted,
        ID.prdApproved,
        ID.issueTodo,
        ID.issueDone
      )
    );
  });

  it("narrows nothing on an omitted or empty subtype selection", async () => {
    const every = sorted(
      ID.prdDraft,
      ID.prdExecuted,
      ID.prdApproved,
      ID.issueTodo,
      ID.issueDone,
      ID.nullSubtypeExecuted,
      ID.nullSubtypeDraft
    );

    await expect(anchorIds({ subtypes: [] })).resolves.toEqual(every);
    await expect(anchorIds({})).resolves.toEqual(every);
  });

  it("narrows on status, across both lifecycle vocabularies", async () => {
    await expect(
      anchorIds({ status: [DocumentStatus.Approved, IssueStatus.Done] })
    ).resolves.toEqual(sorted(ID.prdApproved, ID.issueDone));
  });

  it("narrows on priority against the enum column, unset as its own arm", async () => {
    await expect(
      anchorIds({ priority: [Priority.High, Priority.Urgent] })
    ).resolves.toEqual(sorted(ID.prdDraft, ID.nullSubtypeDraft, ID.issueDone));

    await expect(
      anchorIds({ priority: [PRIORITY_UNSET_VALUE] })
    ).resolves.toEqual(sorted(ID.prdExecuted, ID.nullSubtypeExecuted));

    await expect(
      anchorIds({ priority: [Priority.Urgent, PRIORITY_UNSET_VALUE] })
    ).resolves.toEqual(
      sorted(ID.issueDone, ID.prdExecuted, ID.nullSubtypeExecuted)
    );
  });

  it("narrows on tag membership, ANY of the selected tags", async () => {
    await expect(anchorIds({ tagIds: [fixture.sharedTagId] })).resolves.toEqual(
      sorted(ID.prdDraft, ID.issueTodo)
    );
    await expect(
      anchorIds({ tagIds: [fixture.issueOnlyTagId] })
    ).resolves.toEqual([ID.issueDone]);

    await expect(
      anchorIds({ tagIds: [fixture.sharedTagId, fixture.issueOnlyTagId] })
    ).resolves.toEqual(sorted(ID.prdDraft, ID.issueTodo, ID.issueDone));
  });

  it("narrows on project", async () => {
    await expect(
      anchorIds({ projectIds: [fixture.projectBId] })
    ).resolves.toEqual(sorted(ID.issueTodo, ID.issueDone, ID.nullSubtypeDraft));

    await expect(
      anchorIds({ projectIds: [ABSENT_ID, fixture.projectAId] })
    ).resolves.toEqual(
      sorted(
        ID.prdDraft,
        ID.prdExecuted,
        ID.prdApproved,
        ID.nullSubtypeExecuted
      )
    );
  });

  it("narrows on the VIEWER's favorites, never the assignee's", async () => {
    await expect(anchorIds({ favoritesOnly: true })).resolves.toEqual([
      ID.prdApproved,
    ]);

    await expect(anchorIds({ favoritesOnly: false })).resolves.toEqual(
      await anchorIds({})
    );
  });

  it("hides completed per vocabulary, judging a null subtype by the document arm", async () => {
    const visible = await anchorIds({ hideCompletedItems: true });

    expect(visible).toEqual(
      sorted(ID.prdDraft, ID.prdApproved, ID.issueTodo, ID.nullSubtypeDraft)
    );

    expect(visible).toContain(ID.nullSubtypeDraft);
    expect(visible).not.toContain(ID.nullSubtypeExecuted);
  });

  it("bounds a created_at window inclusively at both ends", async () => {
    await expect(storesWindowFromAtFaceValue()).resolves.toBe(true);

    await expect(
      anchorIds({
        dateWindow: {
          field: ArtifactDateField.CreatedAt,
          from: WINDOW_FROM,
          to: WINDOW_TO,
        },
      })
    ).resolves.toEqual(
      sorted(ID.prdDraft, ID.prdExecuted, ID.nullSubtypeDraft)
    );
  });

  it("reads updated_at when asked for it, not created_at", async () => {
    await expect(
      anchorIds({
        dateWindow: {
          field: ArtifactDateField.UpdatedAt,
          from: WINDOW_FROM,
          to: WINDOW_TO,
        },
      })
    ).resolves.toEqual(sorted(ID.prdDraft, ID.prdExecuted));
  });
});
