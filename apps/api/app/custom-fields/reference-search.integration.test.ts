import { randomUUID } from "node:crypto";
import {
  CustomFieldType,
  REFERENCE_SEARCH_MAX_LIMIT,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import type { Prisma } from "@repo/database";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  DisallowedReferenceSourceError,
  ReferenceFieldNotFoundError,
  referenceSearchService,
} from "@/app/custom-fields/reference-search-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

type Corpus = {
  organizationId: string;
  otherOrganizationId: string;
  issueFieldId: string;
  sessionFieldId: string;
  multiSourceFieldId: string;
  artifactSourceFieldId: string;
  issueId: string;
  legacyIssueId: string;
  sessionId: string;
  branchId: string;
  prdId: string;
  foreignIssueId: string;
};

const SHARED_TERM = "zumbrella";
const UUID_SHAPED_LABEL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
// Generated per run: it becomes an artifact's PRIMARY KEY below, so a fixed
// value leaves a row behind that fails the next run, or a concurrent one,
// against the same database on `artifacts_pkey` (ISS-14840).
const UUID_ID_COLLISION = randomUUID();

async function seedCorpus(): Promise<Corpus> {
  const organizationId = await createTestOrganization();
  const otherOrganizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const otherUser = await createTestUser(otherOrganizationId);

  const artifact = (
    overrides: Partial<Prisma.ArtifactUncheckedCreateInput>
  ): Prisma.ArtifactUncheckedCreateInput => ({
    organizationId,
    createdById: user.id,
    name: `${SHARED_TERM} candidate`,
    status: "TODO",
    type: ArtifactType.DOCUMENT,
    ...overrides,
  });

  const [issue, legacyIssue, session, branch, prd, foreignIssue] = await withDb(
    (db) =>
      Promise.all([
        db.artifact.create({
          data: artifact({
            type: ArtifactType.DOCUMENT,
            subtype: ArtifactSubtype.ISSUE,
            slug: "ISS-4382",
          }),
        }),
        db.artifact.create({
          data: artifact({
            type: ArtifactType.DOCUMENT,
            subtype: ArtifactSubtype.FEATURE,
            slug: "ISS-4383",
          }),
        }),
        db.artifact.create({
          data: artifact({
            type: ArtifactType.SESSION,
            status: "active",
            slug: "SES-7B91",
          }),
        }),
        db.artifact.create({
          data: artifact({
            type: ArtifactType.BRANCH,
            slug: "BRN-grid-table-v2",
          }),
        }),
        db.artifact.create({
          data: artifact({
            type: ArtifactType.DOCUMENT,
            subtype: ArtifactSubtype.PRD,
            slug: "PRD-560",
          }),
        }),
        db.artifact.create({
          data: {
            organizationId: otherOrganizationId,
            createdById: otherUser.id,
            type: ArtifactType.DOCUMENT,
            subtype: ArtifactSubtype.ISSUE,
            status: "TODO",
            name: `${SHARED_TERM} another tenant's issue`,
            slug: "ISS-9999",
          },
        }),
      ])
  );

  const field = (
    name: string,
    sources: ReferenceTargetSource[]
  ): Prisma.CustomFieldUncheckedCreateInput => ({
    organizationId,
    name,
    fieldType: CustomFieldType.ReferenceMulti,
    referenceTargetSources: sources,
    createdById: user.id,
  });

  const [issueField, sessionField, multiSourceField, artifactSourceField] =
    await withDb((db) =>
      Promise.all([
        db.customField.create({
          data: field("Linked issues", [ReferenceTargetSource.Issue]),
        }),
        db.customField.create({
          data: field("Linked sessions", [ReferenceTargetSource.Session]),
        }),
        db.customField.create({
          data: field("Linked work", [
            ReferenceTargetSource.Session,
            ReferenceTargetSource.Branch,
          ]),
        }),
        db.customField.create({
          data: field("Anything", [ReferenceTargetSource.Artifact]),
        }),
      ])
    );

  return {
    organizationId,
    otherOrganizationId,
    issueFieldId: issueField.id,
    sessionFieldId: sessionField.id,
    multiSourceFieldId: multiSourceField.id,
    artifactSourceFieldId: artifactSourceField.id,
    issueId: issue.id,
    legacyIssueId: legacyIssue.id,
    sessionId: session.id,
    branchId: branch.id,
    prdId: prd.id,
    foreignIssueId: foreignIssue.id,
  };
}

describeIfDb("reference target search (real Postgres)", () => {
  let corpus: Corpus;

  beforeAll(async () => {
    corpus = await seedCorpus();
  });

  async function searchIds(
    fieldId: string,
    overrides: Record<string, unknown> = {}
  ): Promise<string[]> {
    const result = await referenceSearchService.searchTargets({
      fieldId,
      organizationId: corpus.organizationId,
      query: SHARED_TERM,
      ...overrides,
    });
    return result.targets.map((target) => target.id).sort();
  }

  it("returns only the field's permitted population", async () => {
    expect(await searchIds(corpus.issueFieldId)).toEqual(
      [corpus.issueId, corpus.legacyIssueId].sort()
    );
  });

  it("matches both persisted spellings of an issue subtype", async () => {
    const ids = await searchIds(corpus.issueFieldId);

    expect(ids).toContain(corpus.issueId);
    expect(ids).toContain(corpus.legacyIssueId);
  });

  it("excludes a document subtype the field does not name", async () => {
    expect(await searchIds(corpus.issueFieldId)).not.toContain(corpus.prdId);
  });

  it("returns the union when a field names several sources", async () => {
    expect(await searchIds(corpus.multiSourceFieldId)).toEqual(
      [corpus.sessionId, corpus.branchId].sort()
    );
  });

  it("returns every population for an ARTIFACT-sourced field", async () => {
    expect(await searchIds(corpus.artifactSourceFieldId)).toEqual(
      [
        corpus.issueId,
        corpus.legacyIssueId,
        corpus.sessionId,
        corpus.branchId,
        corpus.prdId,
      ].sort()
    );
  });

  it("never returns another organization's artifacts", async () => {
    expect(await searchIds(corpus.artifactSourceFieldId)).not.toContain(
      corpus.foreignIssueId
    );
  });

  it("matches on slug as readily as on name", async () => {
    const bySlug = await searchIds(corpus.issueFieldId, { query: "ISS-4382" });

    expect(bySlug).toEqual([corpus.issueId]);
  });

  it("matches a slug case-insensitively", async () => {
    expect(await searchIds(corpus.issueFieldId, { query: "iss-4382" })).toEqual(
      [corpus.issueId]
    );
  });

  it("treats a typed wildcard as a literal character", async () => {
    expect(await searchIds(corpus.issueFieldId, { query: "%" })).toEqual([]);
  });

  it("omits the entity being edited", async () => {
    const ids = await searchIds(corpus.issueFieldId, {
      excludeEntityId: corpus.issueId,
    });

    expect(ids).toEqual([corpus.legacyIssueId]);
  });

  it("rejects a population the field does not permit", async () => {
    await expect(
      referenceSearchService.searchTargets({
        fieldId: corpus.sessionFieldId,
        organizationId: corpus.organizationId,
        sources: [ReferenceTargetSource.Issue],
      })
    ).rejects.toBeInstanceOf(DisallowedReferenceSourceError);
  });

  it("narrows within the permitted populations when asked", async () => {
    const ids = await searchIds(corpus.multiSourceFieldId, {
      sources: [ReferenceTargetSource.Branch],
    });

    expect(ids).toEqual([corpus.branchId]);
  });

  it("narrows an ARTIFACT-sourced field to a single population", async () => {
    const ids = await searchIds(corpus.artifactSourceFieldId, {
      sources: [ReferenceTargetSource.Issue],
    });

    expect(ids).toEqual([corpus.issueId, corpus.legacyIssueId].sort());
  });

  it("returns candidates when the picker opens with nothing typed", async () => {
    const ids = await searchIds(corpus.artifactSourceFieldId, {
      query: undefined,
      limit: REFERENCE_SEARCH_MAX_LIMIT,
    });

    expect(ids).toEqual(
      expect.arrayContaining([
        corpus.issueId,
        corpus.legacyIssueId,
        corpus.sessionId,
        corpus.branchId,
        corpus.prdId,
      ])
    );
  });

  it("bounds the page and reports that more remain", async () => {
    const result = await referenceSearchService.searchTargets({
      fieldId: corpus.artifactSourceFieldId,
      organizationId: corpus.organizationId,
      query: SHARED_TERM,
      limit: 2,
    });

    expect(result.targets).toHaveLength(2);
    expect(result.hasMore).toBe(true);
  });

  it("reports a field in another organization as not found", async () => {
    await expect(
      referenceSearchService.searchTargets({
        fieldId: corpus.issueFieldId,
        organizationId: corpus.otherOrganizationId,
      })
    ).rejects.toBeInstanceOf(ReferenceFieldNotFoundError);
  });
});

describeIfDb("reference target batch resolution (real Postgres)", () => {
  let corpus: Corpus;

  beforeAll(async () => {
    corpus = await seedCorpus();
  });

  it("resolves ids into the chip projection", async () => {
    const result = await referenceSearchService.resolveTargets(
      [corpus.issueId],
      corpus.organizationId
    );

    expect(result.targets).toEqual([
      {
        id: corpus.issueId,
        slug: "ISS-4382",
        name: `${SHARED_TERM} candidate`,
        artifactType: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.FEATURE,
        status: "TODO",
      },
    ]);
    expect(result.unresolvable).toEqual([]);
  });

  it("reports another organization's artifact as unresolvable, not as a chip", async () => {
    const result = await referenceSearchService.resolveTargets(
      [corpus.issueId, corpus.foreignIssueId],
      corpus.organizationId
    );

    expect(result.unresolvable).toEqual([corpus.foreignIssueId]);
    expect(result.targets.map((t) => t.id)).toEqual([corpus.issueId]);
  });

  it("reports a deleted artifact as unresolvable", async () => {
    const doomed = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId: corpus.organizationId,
          type: ArtifactType.DOCUMENT,
          subtype: ArtifactSubtype.ISSUE,
          status: "TODO",
          name: "About to be deleted",
          slug: "ISS-8888",
        },
      })
    );
    await withDb((db) => db.artifact.delete({ where: { id: doomed.id } }));

    const result = await referenceSearchService.resolveTargets(
      [doomed.id],
      corpus.organizationId
    );

    expect(result).toEqual({ targets: [], unresolvable: [doomed.id] });
  });

  it("resolves a mixed batch in one call", async () => {
    const result = await referenceSearchService.resolveTargets(
      [corpus.sessionId, corpus.branchId, corpus.prdId],
      corpus.organizationId
    );

    expect(result.targets.map((t) => t.id)).toEqual([
      corpus.sessionId,
      corpus.branchId,
      corpus.prdId,
    ]);
    expect(result.unresolvable).toEqual([]);
  });
});

describeIfDb("exact saved Reference labels (real Postgres)", () => {
  let corpus: Corpus;
  let uuidNamedId: string;
  let collisionNamedId: string;

  beforeAll(async () => {
    corpus = await seedCorpus();
    await withDb(async (db) => {
      await db.artifact.update({
        where: { id: corpus.issueId },
        data: { name: `${SHARED_TERM} unique saved label` },
        select: { id: true },
      });
      await db.artifact.update({
        where: { id: corpus.prdId },
        data: { name: `${SHARED_TERM} unique saved label` },
        select: { id: true },
      });
      const owner = await db.artifact.findUniqueOrThrow({
        where: { id: corpus.issueId },
        select: { createdById: true },
      });
      await db.artifact.createMany({
        data: Array.from(
          { length: REFERENCE_SEARCH_MAX_LIMIT + 1 },
          (_, index) => ({
            organizationId: corpus.organizationId,
            createdById: owner.createdById,
            name: `${SHARED_TERM} other candidate ${index}`,
            type: ArtifactType.DOCUMENT,
            subtype: ArtifactSubtype.ISSUE,
            status: "TODO",
          })
        ),
      });
      await db.artifact.updateMany({
        where: {
          organizationId: corpus.organizationId,
          name: `${SHARED_TERM} other candidate 0`,
        },
        data: { name: `${SHARED_TERM} candidate` },
      });
      const uuidNamed = await db.artifact.create({
        data: {
          organizationId: corpus.organizationId,
          createdById: owner.createdById,
          name: UUID_SHAPED_LABEL,
          type: ArtifactType.DOCUMENT,
          subtype: ArtifactSubtype.ISSUE,
          status: "TODO",
        },
        select: { id: true },
      });
      const collisionNamed = await db.artifact.create({
        data: {
          organizationId: corpus.organizationId,
          createdById: owner.createdById,
          name: UUID_ID_COLLISION,
          type: ArtifactType.DOCUMENT,
          subtype: ArtifactSubtype.ISSUE,
          status: "TODO",
        },
        select: { id: true },
      });
      await db.artifact.create({
        data: {
          id: UUID_ID_COLLISION,
          organizationId: corpus.organizationId,
          createdById: owner.createdById,
          name: "ID collision target",
          type: ArtifactType.DOCUMENT,
          subtype: ArtifactSubtype.ISSUE,
          status: "TODO",
        },
        select: { id: true },
      });
      uuidNamedId = uuidNamed.id;
      collisionNamedId = collisionNamed.id;
    });
  });

  it("finds the exact saved label past 50 substring matches, independent of list filters", async () => {
    expect(
      await referenceSearchService.resolveLabels(
        corpus.issueFieldId,
        [`${SHARED_TERM} unique saved label`],
        corpus.organizationId
      )
    ).toEqual({
      labelMatches: [
        { label: `${SHARED_TERM} unique saved label`, id: corpus.issueId },
      ],
      ambiguousLabels: [],
    });
  });

  it("fails closed for missing and ambiguous labels", async () => {
    expect(
      await referenceSearchService.resolveLabels(
        corpus.issueFieldId,
        ["missing", `${SHARED_TERM} candidate`],
        corpus.organizationId
      )
    ).toEqual({
      labelMatches: [],
      ambiguousLabels: [`${SHARED_TERM} candidate`],
    });
    expect(
      await referenceSearchService.resolveLabels(
        corpus.artifactSourceFieldId,
        [`${SHARED_TERM} unique saved label`],
        corpus.organizationId
      )
    ).toEqual({
      labelMatches: [],
      ambiguousLabels: [`${SHARED_TERM} unique saved label`],
    });
  });

  it("scopes both the field and targets to the authenticated organization", async () => {
    expect(
      await referenceSearchService.resolveLabels(
        corpus.issueFieldId,
        [`${SHARED_TERM} another tenant's issue`],
        corpus.organizationId
      )
    ).toEqual({ labelMatches: [], ambiguousLabels: [] });
    await expect(
      referenceSearchService.resolveLabels(
        corpus.issueFieldId,
        [`${SHARED_TERM} unique saved label`],
        corpus.otherOrganizationId
      )
    ).rejects.toBeInstanceOf(ReferenceFieldNotFoundError);
  });

  it("resolves UUID-shaped names and exposes a different-ID collision", async () => {
    expect(
      await referenceSearchService.resolveLabels(
        corpus.issueFieldId,
        [UUID_SHAPED_LABEL, UUID_ID_COLLISION],
        corpus.organizationId
      )
    ).toEqual({
      labelMatches: [
        { label: UUID_SHAPED_LABEL, id: uuidNamedId },
        { label: UUID_ID_COLLISION, id: collisionNamedId },
      ],
      ambiguousLabels: [],
    });
    expect(
      (
        await referenceSearchService.resolveTargets(
          [UUID_ID_COLLISION],
          corpus.organizationId
        )
      ).targets.map((target) => target.id)
    ).toEqual([UUID_ID_COLLISION]);
  });
});
