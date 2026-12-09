import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: vi.fn(),
  Prisma: { QueryMode: { insensitive: "insensitive" } },
  ArtifactType: {
    DOCUMENT: "DOCUMENT",
    BRANCH: "BRANCH",
    DEPLOYMENT: "DEPLOYMENT",
    SESSION: "SESSION",
  },
  ArtifactSubtype: {
    PRD: "PRD",
    IMPLEMENTATION_PLAN: "IMPLEMENTATION_PLAN",
    TEMPLATE: "TEMPLATE",
    FEATURE: "FEATURE",
    DOC: "DOC",
    ISSUE: "ISSUE",
  },
}));

import {
  CustomFieldType,
  REFERENCE_SEARCH_DEFAULT_LIMIT,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import {
  DisallowedReferenceSourceError,
  ReferenceFieldNotFoundError,
  referenceSearchService,
  searchArtifactTargets,
} from "../reference-search-service";
import { referenceSourceScope } from "../reference-targets";

const mockWithDb = withDb as unknown as Mock;

const ORG_ID = "org-1";
const FIELD_ID = "field-1";

type DbMocks = {
  customField: { findFirst: Mock };
  artifact: { findMany: Mock };
};

function installDb(field: unknown, rows: unknown[] = []): DbMocks {
  const mocks: DbMocks = {
    customField: { findFirst: vi.fn().mockResolvedValue(field) },
    artifact: { findMany: vi.fn().mockResolvedValue(rows) },
  };
  mockWithDb.mockImplementation((fn: (db: DbMocks) => unknown) => fn(mocks));
  return mocks;
}

function referenceField(
  sources: ReferenceTargetSource[] = [ReferenceTargetSource.Issue],
  fieldType: CustomFieldType = CustomFieldType.ReferenceMulti
) {
  return {
    id: FIELD_ID,
    name: "Linked issues",
    fieldType,
    referenceTargetSources: sources,
  };
}

function artifactRow(index: number) {
  return {
    id: uuidForIndex(index),
    slug: `ISS-${index}`,
    name: `Issue ${index}`,
    type: ArtifactType.DOCUMENT,
    subtype: ArtifactSubtype.FEATURE,
    status: "TODO",
  };
}

function uuidForIndex(index: number): string {
  return `${String(index).padStart(8, "0")}-1111-4111-8111-111111111111`;
}

const CANONICAL_HEX_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const UPPERCASE_HEX_ID = CANONICAL_HEX_ID.toUpperCase();

function pageOfTargetIds(rows: number, perRow: number): string[] {
  return Array.from({ length: rows * perRow }, (_, i) => uuidForIndex(i));
}

type TextClause = { OR: [{ slug: { contains: string } }, unknown] };

function textClause(
  and: { OR?: { slug?: unknown }[] }[]
): TextClause | undefined {
  return and.find((entry) => entry.OR?.[0]?.slug !== undefined) as
    | TextClause
    | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveTargets query budget", () => {
  it("resolves a 25-row page of 4-target cells in exactly one query", async () => {
    const ids = pageOfTargetIds(25, 4);
    const db = installDb(
      null,
      ids.map((_, i) => artifactRow(i))
    );

    await referenceSearchService.resolveTargets(ids, ORG_ID);

    expect(db.artifact.findMany).toHaveBeenCalledTimes(1);
    expect(db.artifact.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ids },
      organizationId: ORG_ID,
    });
  });

  it("still costs one query when the page and its cells both grow", async () => {
    const ids = pageOfTargetIds(50, 8);
    const db = installDb(
      null,
      ids.map((_, i) => artifactRow(i))
    );

    await referenceSearchService.resolveTargets(ids, ORG_ID);

    expect(db.artifact.findMany).toHaveBeenCalledTimes(1);
    expect(db.artifact.findMany.mock.calls[0][0].where.id.in).toHaveLength(400);
  });

  it("asks the database nothing when no ids are requested", async () => {
    const db = installDb(null);

    const result = await referenceSearchService.resolveTargets([], ORG_ID);

    expect(db.artifact.findMany).not.toHaveBeenCalled();
    expect(result).toEqual({ targets: [], unresolvable: [] });
  });

  it("collapses duplicate ids into a single predicate entry", async () => {
    const id = uuidForIndex(1);
    const db = installDb(null, [artifactRow(1)]);

    await referenceSearchService.resolveTargets([id, id, id], ORG_ID);

    expect(db.artifact.findMany.mock.calls[0][0].where.id.in).toEqual([id]);
  });
});

describe("resolveTargets unresolvable contract", () => {
  it("reports ids that produced no row instead of dropping them", async () => {
    const present = uuidForIndex(1);
    const missing = uuidForIndex(2);
    installDb(null, [artifactRow(1)]);

    const result = await referenceSearchService.resolveTargets(
      [present, missing],
      ORG_ID
    );

    expect(result.unresolvable).toEqual([missing]);
    expect(result.targets.map((t) => t.id)).toEqual([present]);
  });

  it("carries no data for an unresolvable id beyond the id itself", async () => {
    const missing = uuidForIndex(9);
    installDb(null, []);

    const result = await referenceSearchService.resolveTargets(
      [missing],
      ORG_ID
    );

    expect(result).toEqual({ targets: [], unresolvable: [missing] });
  });

  it("returns targets in the caller's order, not the database's", async () => {
    const first = uuidForIndex(1);
    const second = uuidForIndex(2);
    installDb(null, [artifactRow(2), artifactRow(1)]);

    const result = await referenceSearchService.resolveTargets(
      [first, second],
      ORG_ID
    );

    expect(result.targets.map((t) => t.id)).toEqual([first, second]);
  });

  it("resolves a target asked for in uppercase hex instead of calling it unresolvable", async () => {
    expect(UPPERCASE_HEX_ID).not.toBe(CANONICAL_HEX_ID);
    const db = installDb(null, [{ ...artifactRow(1), id: CANONICAL_HEX_ID }]);

    const result = await referenceSearchService.resolveTargets(
      [UPPERCASE_HEX_ID],
      ORG_ID
    );

    expect(result.unresolvable).toEqual([]);
    expect(result.targets.map((t) => t.id)).toEqual([CANONICAL_HEX_ID]);
    expect(db.artifact.findMany.mock.calls[0][0].where.id.in).toEqual([
      CANONICAL_HEX_ID,
    ]);
  });

  it("treats two spellings of one id as one requested target", async () => {
    const db = installDb(null, [{ ...artifactRow(1), id: CANONICAL_HEX_ID }]);

    const result = await referenceSearchService.resolveTargets(
      [CANONICAL_HEX_ID, UPPERCASE_HEX_ID],
      ORG_ID
    );

    expect(db.artifact.findMany.mock.calls[0][0].where.id.in).toEqual([
      CANONICAL_HEX_ID,
    ]);
    expect(result).toEqual({
      targets: [expect.objectContaining({ id: CANONICAL_HEX_ID })],
      unresolvable: [],
    });
  });
});

describe("searchTargets request rejection", () => {
  it("rejects a source the field does not permit rather than filtering it out", async () => {
    const db = installDb(referenceField([ReferenceTargetSource.Issue]));

    await expect(
      referenceSearchService.searchTargets({
        fieldId: FIELD_ID,
        organizationId: ORG_ID,
        sources: [ReferenceTargetSource.Session],
      })
    ).rejects.toBeInstanceOf(DisallowedReferenceSourceError);

    expect(db.artifact.findMany).not.toHaveBeenCalled();
  });

  it("accepts a source the field does permit", async () => {
    const db = installDb(referenceField([ReferenceTargetSource.Issue]), []);

    await expect(
      referenceSearchService.searchTargets({
        fieldId: FIELD_ID,
        organizationId: ORG_ID,
        sources: [ReferenceTargetSource.Issue],
      })
    ).resolves.toEqual({ targets: [], hasMore: false });

    expect(db.artifact.findMany).toHaveBeenCalledTimes(1);
  });

  it("accepts a narrowing on an ARTIFACT-sourced field", async () => {
    const db = installDb(referenceField([ReferenceTargetSource.Artifact]), []);

    await expect(
      referenceSearchService.searchTargets({
        fieldId: FIELD_ID,
        organizationId: ORG_ID,
        sources: [ReferenceTargetSource.Issue],
      })
    ).resolves.toEqual({ targets: [], hasMore: false });

    expect(db.artifact.findMany).toHaveBeenCalledTimes(1);
    expect(db.artifact.findMany.mock.calls[0][0].where.AND).toContainEqual({
      OR: [
        {
          type: ArtifactType.DOCUMENT,
          subtype: { in: [ArtifactSubtype.FEATURE, ArtifactSubtype.ISSUE] },
        },
      ],
    });
  });

  it("rejects the whole request when only one of several sources is disallowed", async () => {
    installDb(referenceField([ReferenceTargetSource.Issue]));

    await expect(
      referenceSearchService.searchTargets({
        fieldId: FIELD_ID,
        organizationId: ORG_ID,
        sources: [ReferenceTargetSource.Issue, ReferenceTargetSource.Branch],
      })
    ).rejects.toBeInstanceOf(DisallowedReferenceSourceError);
  });

  it("rejects a field that holds no references at all", async () => {
    const db = installDb(referenceField([], CustomFieldType.Text));

    await expect(
      referenceSearchService.searchTargets({
        fieldId: FIELD_ID,
        organizationId: ORG_ID,
      })
    ).rejects.toBeInstanceOf(DisallowedReferenceSourceError);
    expect(db.artifact.findMany).not.toHaveBeenCalled();
  });

  it("reports an unknown field id as not found", async () => {
    installDb(null);

    await expect(
      referenceSearchService.searchTargets({
        fieldId: FIELD_ID,
        organizationId: ORG_ID,
      })
    ).rejects.toBeInstanceOf(ReferenceFieldNotFoundError);
  });

  it("scopes the field lookup to the caller's organization", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
    });

    expect(db.customField.findFirst.mock.calls[0][0].where).toEqual({
      id: FIELD_ID,
      organizationId: ORG_ID,
    });
  });

  it("searches nothing for a field that declares no sources", async () => {
    const db = installDb(referenceField([]));

    const result = await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
    });

    expect(result).toEqual({ targets: [], hasMore: false });
    expect(db.artifact.findMany).not.toHaveBeenCalled();
  });
});

describe("searchTargets result bounding", () => {
  it("caps the page and reports that more remain", async () => {
    const limit = 2;
    const db = installDb(
      referenceField(),
      [0, 1, 2].map((i) => artifactRow(i))
    );

    const result = await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      limit,
    });

    expect(db.artifact.findMany.mock.calls[0][0].take).toBe(limit + 1);
    expect(result.targets).toHaveLength(limit);
    expect(result.hasMore).toBe(true);
  });

  it("reports an exhausted list when the page is not full", async () => {
    installDb(referenceField(), [artifactRow(0), artifactRow(1)]);

    const result = await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      limit: 2,
    });

    expect(result.targets).toHaveLength(2);
    expect(result.hasMore).toBe(false);
  });

  it("defaults the page size when the caller names none", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
    });

    expect(db.artifact.findMany.mock.calls[0][0].take).toBe(
      REFERENCE_SEARCH_DEFAULT_LIMIT + 1
    );
  });

  it("breaks ties on a stable key so the page boundary cannot drift", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
    });

    expect(db.artifact.findMany.mock.calls[0][0].orderBy).toEqual([
      { updatedAt: "desc" },
      { id: "asc" },
    ]);
  });
});

describe("searchTargets predicate", () => {
  it("matches the typed text against slug and name", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      query: "grid table",
    });

    expect(db.artifact.findMany.mock.calls[0][0].where.AND).toContainEqual({
      OR: [
        { slug: { contains: "grid table", mode: "insensitive" } },
        { name: { contains: "grid table", mode: "insensitive" } },
      ],
    });
  });

  it("escapes LIKE metacharacters so a typed wildcard stays literal", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      query: "100%_done",
    });

    const clause = textClause(db.artifact.findMany.mock.calls[0][0].where.AND);
    expect(clause?.OR[0].slug.contains).toBe(String.raw`100\%\_done`);
  });

  it("adds no text predicate for a whitespace-only query", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      query: "   ",
    });

    expect(
      textClause(db.artifact.findMany.mock.calls[0][0].where.AND)
    ).toBeUndefined();
  });

  it("excludes the entity being edited when one is named", async () => {
    const owner = uuidForIndex(7);
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      excludeEntityId: owner,
    });

    expect(db.artifact.findMany.mock.calls[0][0].where.AND).toContainEqual({
      id: { not: owner },
    });
  });

  it("adds no exclusion when no entity is named", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
    });

    const and = db.artifact.findMany.mock.calls[0][0].where.AND;
    expect(and.some((entry: { id?: unknown }) => Boolean(entry.id))).toBe(
      false
    );
  });

  it("scopes every candidate read to the caller's organization", async () => {
    const db = installDb(referenceField(), []);

    await referenceSearchService.searchTargets({
      fieldId: FIELD_ID,
      organizationId: ORG_ID,
      query: "anything",
    });

    expect(db.artifact.findMany.mock.calls[0][0].where.organizationId).toBe(
      ORG_ID
    );
  });
});

describe("searchArtifactTargets", () => {
  it("adds no type predicate for a null scope and keeps the organization", async () => {
    const db = installDb(null, []);
    const exclude = uuidForIndex(3);

    await searchArtifactTargets({
      organizationId: ORG_ID,
      scopeWhere: null,
      query: "plan",
      limit: 5,
      excludeEntityId: exclude,
    });

    const where = db.artifact.findMany.mock.calls[0][0].where;
    expect(where.organizationId).toBe(ORG_ID);
    expect(where.AND).toHaveLength(2);
    expect(textClause(where.AND)).toBeDefined();
    expect(where.AND).toContainEqual({ id: { not: exclude } });
    expect(db.customField.findFirst).not.toHaveBeenCalled();
  });
});

describe("referenceSourceScope", () => {
  it("projects ISSUE onto both persisted subtype spellings", () => {
    expect(referenceSourceScope([ReferenceTargetSource.Issue])).toEqual({
      kind: "SHAPES",
      where: {
        OR: [
          {
            type: ArtifactType.DOCUMENT,
            subtype: {
              in: [ArtifactSubtype.FEATURE, ArtifactSubtype.ISSUE],
            },
          },
        ],
      },
    });
  });

  it("projects SESSION and BRANCH onto a bare artifact type", () => {
    expect(
      referenceSourceScope([
        ReferenceTargetSource.Session,
        ReferenceTargetSource.Branch,
      ])
    ).toEqual({
      kind: "SHAPES",
      where: {
        OR: [{ type: ArtifactType.SESSION }, { type: ArtifactType.BRANCH }],
      },
    });
  });

  it("widens to every artifact only when ARTIFACT is declared", () => {
    expect(
      referenceSourceScope([
        ReferenceTargetSource.Issue,
        ReferenceTargetSource.Artifact,
      ])
    ).toEqual({ kind: "ALL" });
  });

  it("reaches nothing when no source is declared", () => {
    expect(referenceSourceScope([])).toEqual({ kind: "NONE" });
  });
});
