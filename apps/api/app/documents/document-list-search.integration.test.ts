import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { ProjectStatus } from "@repo/api/src/types/project";
import { matchesFilter } from "@repo/app/documents/lib/document-filter";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { readDocumentListPage } from "@/__tests__/support/documents/document-list-page.test-db";
import {
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { documentListRead } from "./document-list-read";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const PAGE_SIZE = 5;
const DECOY_COUNT = 11;

type SeededOrg = { organizationId: string };

describeIfDb("document list search predicate (ISS-9724)", () => {
  it("returns a match that lives past the first page", async () => {
    const { organizationId } = await seedPagedCorpus();

    const page = await readDocumentListPage({
      organizationId,
      unassignedProject: true,
      limit: PAGE_SIZE,
      offset: 0,
      search: "porcupine",
    });

    expect(page.items.map((item) => item.title)).toEqual([
      "Buried porcupine runbook",
    ]);
    expect(page.total).toBe(1);
    expect(page.hasMore).toBe(false);
  });

  it("returns nothing but the decoys when the same read carries no search", async () => {
    const { organizationId } = await seedPagedCorpus();

    const page = await readDocumentListPage({
      organizationId,
      unassignedProject: true,
      limit: PAGE_SIZE,
      offset: 0,
    });

    expect(page.items).toHaveLength(PAGE_SIZE);
    expect(page.items.map((item) => item.title)).not.toContain(
      "Buried porcupine runbook"
    );
    expect(page.total).toBe(DECOY_COUNT + 1);
  });

  it("matches case-insensitively and on the slug as well as the title", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, {
      name: "Quarterly Planning",
      slug: "ISS-1111",
    });
    await createDocument(organizationId, {
      name: "Unrelated note",
      slug: "ISS-2222",
    });

    const byUpperCasedTitle = await findTitles(organizationId, "QUARTERLY");
    const byLowerCasedSlug = await findTitles(organizationId, "iss-2222");

    expect(byUpperCasedTitle).toEqual(["Quarterly Planning"]);
    expect(byLowerCasedSlug).toEqual(["Unrelated note"]);
  });

  it("keeps a slug-less artifact reachable by its title", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, {
      name: "Slugless evergreen doc",
      slug: null,
    });

    expect(await findTitles(organizationId, "evergreen")).toEqual([
      "Slugless evergreen doc",
    ]);
  });

  it("treats a percent sign as text rather than a wildcard", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, { name: "100% coverage plan" });
    await createDocument(organizationId, { name: "100 percent coverage plan" });

    expect(await findTitles(organizationId, "100%")).toEqual([
      "100% coverage plan",
    ]);
  });

  it("treats an underscore as text rather than a single-character wildcard", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, { name: "release_notes draft" });
    await createDocument(organizationId, { name: "releaseXnotes draft" });

    expect(await findTitles(organizationId, "release_notes")).toEqual([
      "release_notes draft",
    ]);
  });

  it("treats a backslash as text rather than a LIKE escape character", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, { name: String.raw`path\to spec` });
    await createDocument(organizationId, { name: "pathXto spec" });

    expect(await findTitles(organizationId, String.raw`path\to`)).toEqual([
      String.raw`path\to spec`,
    ]);
  });

  it("treats an apostrophe as text rather than a string terminator", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, { name: "Reviewer's checklist" });
    await createDocument(organizationId, { name: "Reviewers checklist" });

    expect(await findTitles(organizationId, "reviewer's")).toEqual([
      "Reviewer's checklist",
    ]);
  });

  it("returns an empty result rather than the whole list when nothing matches", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, { name: "Only document" });

    expect(await findTitles(organizationId, "nothing-matches-this")).toEqual(
      []
    );
  });

  it("applies no narrowing for a blank term", async () => {
    const organizationId = await createTestOrganization();
    await createDocument(organizationId, { name: "Only document" });

    expect(await findTitles(organizationId, "   ")).toEqual(["Only document"]);
  });

  it.each(SEMANTICS_PROBES)(
    "agrees with the index's own client-side filter on %s",
    async (_label, term) => {
      const organizationId = await seedSemanticsCorpus();

      const fromDatabase = await findTitles(organizationId, term);
      const fromClientFilter = SEMANTICS_CORPUS.filter((row) =>
        matchesFilter({ title: row.name, slug: row.slug ?? "" }, term)
      ).map((row) => row.name);

      expect([...fromDatabase].sort()).toEqual([...fromClientFilter].sort());
    }
  );

  it("composes with the archived-project exclusion instead of replacing it", async () => {
    const organizationId = await createTestOrganization();
    const author = await createTestUser(organizationId);
    const archivedProjectId = await createTestProject(
      organizationId,
      author.id,
      {
        status: ProjectStatus.Archived,
      }
    );
    await createDocument(organizationId, {
      name: "Archived shared term",
      projectId: archivedProjectId,
    });
    await createDocument(organizationId, { name: "Live shared term" });

    const documents = await documentListRead.findAllDocuments({
      organizationId,
      search: "shared term",
      includeArchivedProjects: false,
    });

    expect(documents.map((document) => document.title)).toEqual([
      "Live shared term",
    ]);
  });
});

const SEMANTICS_CORPUS: readonly { name: string; slug: string | null }[] = [
  { name: "Quarterly Planning", slug: "ISS-4001" },
  { name: "deployment checklist", slug: "ISS-4002" },
  { name: "100% coverage plan", slug: "ISS-4003" },
  { name: "release_notes draft", slug: "ISS-4004" },
  { name: "Reviewer's checklist", slug: "ISS-4005" },
  { name: "Slugless evergreen", slug: null },
  { name: "100 percent coverage plan", slug: "ISS-4006" },
  { name: "releaseXnotes draft", slug: "ISS-4007" },
  { name: "ISSX4004 lookalike", slug: "ISS-4008" },
];

const SEMANTICS_PROBES: readonly [string, string][] = [
  ["a differently-cased title", "QUARTERLY"],
  ["a mid-word fragment", "eploy"],
  ["a percent sign", "100%"],
  ["an underscore", "release_notes"],
  ["an apostrophe", "reviewer's"],
  ["a slug", "iss-4004"],
  ["a term nothing carries", "zzzz-no-such-thing"],
];

async function seedPagedCorpus(): Promise<SeededOrg> {
  const organizationId = await createTestOrganization();
  const base = Date.UTC(2026, 0, 1);
  const dayMs = 86_400_000;

  for (let index = 0; index < DECOY_COUNT; index++) {
    await createDocument(organizationId, {
      name: `Decoy runbook ${index}`,
      createdAt: new Date(base + (index + 1) * dayMs),
    });
  }
  await createDocument(organizationId, {
    name: "Buried porcupine runbook",
    createdAt: new Date(base),
  });

  return { organizationId };
}

async function seedSemanticsCorpus(): Promise<string> {
  const organizationId = await createTestOrganization();
  for (const row of SEMANTICS_CORPUS) {
    await createDocument(organizationId, row);
  }
  return organizationId;
}

async function createDocument(
  organizationId: string,
  overrides: {
    name: string;
    slug?: string | null;
    projectId?: string;
    createdAt?: Date;
  }
): Promise<void> {
  await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        subtype: DocumentType.Doc,
        status: DocumentStatus.Draft,
        ...overrides,
      },
      select: { id: true },
    })
  );
}

async function findTitles(
  organizationId: string,
  search: string
): Promise<string[]> {
  const documents = await documentListRead.findAllDocuments({
    organizationId,
    search,
  });
  return documents.map((document) => document.title);
}
