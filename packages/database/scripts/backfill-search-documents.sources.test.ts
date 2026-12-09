import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { describe, expect, it } from "vitest";
import type {
  ProjectionRow,
  SearchBackfillClient,
  SearchBackfillCounts,
} from "./backfill-search-documents";
import {
  runSearchDocumentBackfill,
  runSearchDocumentBackfillFromArgv,
} from "./backfill-search-documents";
import {
  AT,
  agentComponent,
  artifact,
  branch,
  comment,
  makeFakeClient,
  ORG_A,
  project,
  pullRequest,
  type SourceReadCalls,
} from "./backfill-search-documents.fixtures";
import {
  ALL_SEARCH_BACKFILL_SOURCES,
  parseSearchBackfillSources,
  SearchBackfillSource,
} from "./search-backfill-sources";

function keyOf(entityType: SearchEntityType, entityId: string): string {
  return `${ORG_A}|${entityType}|${entityId}`;
}

type CorpusWasRead = Record<SearchBackfillSource, boolean>;

function corporaRead(readCalls: SourceReadCalls): CorpusWasRead {
  return Object.fromEntries(
    ALL_SEARCH_BACKFILL_SOURCES.map((source) => [source, readCalls[source] > 0])
  ) as CorpusWasRead;
}

function onlyCorpora(expected: readonly SearchBackfillSource[]): CorpusWasRead {
  const wanted = new Set(expected);
  return Object.fromEntries(
    ALL_SEARCH_BACKFILL_SOURCES.map((source) => [source, wanted.has(source)])
  ) as CorpusWasRead;
}

function existingRow(
  over: Partial<ProjectionRow> & {
    entityType: SearchEntityType;
    entityId: string;
  }
): ProjectionRow {
  return {
    organizationId: ORG_A,
    title: "left by an earlier run",
    body: null,
    projectId: null,
    assigneeId: null,
    status: null,
    priority: null,
    updatedAt: AT,
    slug: null,
    entitySubtype: null,
    teamId: null,
    anchorEntityId: null,
    ...over,
  };
}

function idsMatchingPriorityMedium(
  store: Map<string, ProjectionRow>
): string[] {
  return [...store.values()]
    .filter((row) => row.priority === "MEDIUM")
    .map((row) => row.entityId);
}
function idsMatchingPriorityNotMedium(
  store: Map<string, ProjectionRow>
): string[] {
  return [...store.values()]
    .filter((row) => row.priority !== "MEDIUM")
    .map((row) => row.entityId);
}

describe("parseSearchBackfillSources (ISS-9699)", () => {
  it("returns undefined when --only is absent, so a forgotten flag still sweeps everything", () => {
    expect(parseSearchBackfillSources([])).toBeUndefined();
    expect(parseSearchBackfillSources(["--page-size=10"])).toBeUndefined();
  });

  it("maps the CLI spelling of one corpus to its source", () => {
    expect(parseSearchBackfillSources(["--only=documents"])).toEqual([
      SearchBackfillSource.Documents,
    ]);
  });

  it("accepts a comma list and trims each name", () => {
    expect(
      parseSearchBackfillSources(["--only=documents, pull-requests"])
    ).toEqual([
      SearchBackfillSource.Documents,
      SearchBackfillSource.PullRequests,
    ]);
  });

  it("throws on an unrecognised corpus instead of narrowing to a silent zero-row run", () => {
    expect(() => parseSearchBackfillSources(["--only=docs"])).toThrow("docs");
  });

  it("throws on an empty --only value", () => {
    expect(() => parseSearchBackfillSources(["--only="])).toThrow();
    expect(() => parseSearchBackfillSources(["--only= , "])).toThrow();
  });

  it("unions repeated --only flags instead of honouring only the first", () => {
    expect(
      parseSearchBackfillSources(["--only=documents", "--only=branches"])
    ).toEqual([SearchBackfillSource.Documents, SearchBackfillSource.Branches]);
  });

  it("de-duplicates a corpus named twice", () => {
    expect(parseSearchBackfillSources(["--only=documents,documents"])).toEqual([
      SearchBackfillSource.Documents,
    ]);
  });

  it("throws on a malformed --only rather than falling through to a full sweep", () => {
    expect(() => parseSearchBackfillSources(["--only", "documents"])).toThrow(
      "--only"
    );
    expect(() => parseSearchBackfillSources(["--onlydocuments"])).toThrow();
  });
});

describe("runSearchDocumentBackfillFromArgv (ISS-9699)", () => {
  function seedTwoCorpora() {
    return makeFakeClient({
      artifacts: [artifact({ id: "a1", name: "Doc", priority: null })],
      projects: [project({ id: "p1", name: "Proj" })],
      agentComponents: [agentComponent({ id: "ac1" })],
    });
  }

  it("applies the argv selection to the sweep, not just to the log line", async () => {
    const { client, store, readCalls } = seedTwoCorpora();

    const { counts, sources } = await runSearchDocumentBackfillFromArgv(
      client,
      ["--only=documents"]
    );

    expect(sources).toEqual([SearchBackfillSource.Documents]);
    expect(counts.documents).toBe(1);
    expect(counts.projects).toBe(0);
    expect(store.has(keyOf(SearchEntityType.Project, "p1"))).toBe(false);
    expect(corporaRead(readCalls)).toEqual(
      onlyCorpora([SearchBackfillSource.Documents])
    );
  });

  it("reports the full corpus list when argv names none", async () => {
    const { client, readCalls } = seedTwoCorpora();

    const { counts, sources } = await runSearchDocumentBackfillFromArgv(
      client,
      []
    );

    expect(sources).toEqual(ALL_SEARCH_BACKFILL_SOURCES);
    expect(counts.projects).toBe(1);
    expect(corporaRead(readCalls)).toEqual(
      onlyCorpora(ALL_SEARCH_BACKFILL_SOURCES)
    );
  });

  it("propagates a malformed flag instead of silently sweeping everything", async () => {
    const { client } = seedTwoCorpora();

    await expect(
      runSearchDocumentBackfillFromArgv(client, ["--only", "documents"])
    ).rejects.toThrow("--only");
  });
});

describe("runSearchDocumentBackfill — targeted refresh (ISS-9699)", () => {
  function seedStaleCorpus() {
    const fake = makeFakeClient({
      artifacts: [artifact({ id: "a1", name: "Doc", priority: null })],
      projects: [project({ id: "p1", name: "Proj" })],
      comments: [comment({ id: "c1" })],
      pullRequests: [pullRequest({ id: "pr1" })],
      branches: [branch({ artifactId: "b1" })],
      agentComponents: [agentComponent({ id: "ac1" })],
    });

    fake.store.set(
      keyOf(SearchEntityType.Document, "a1"),
      existingRow({
        entityType: SearchEntityType.Document,
        entityId: "a1",
        title: "Doc",
        priority: "MEDIUM",
      })
    );
    fake.store.set(
      keyOf(SearchEntityType.Project, "p1"),
      existingRow({
        entityType: SearchEntityType.Project,
        entityId: "p1",
        title: "stale project title",
      })
    );
    fake.store.set(
      keyOf(SearchEntityType.AgentComponent, "orphan"),
      existingRow({
        entityType: SearchEntityType.AgentComponent,
        entityId: "orphan",
      })
    );

    return fake;
  }

  it("corrects a stale MEDIUM row for an unset priority: priority:medium loses it, priority!=MEDIUM gains it", async () => {
    const { client, store } = seedStaleCorpus();

    expect(idsMatchingPriorityMedium(store)).toContain("a1");
    expect(idsMatchingPriorityNotMedium(store)).not.toContain("a1");

    await runSearchDocumentBackfill(client, {
      sources: [SearchBackfillSource.Documents],
    });

    expect(
      store.get(keyOf(SearchEntityType.Document, "a1"))?.priority
    ).toBeNull();
    expect(idsMatchingPriorityMedium(store)).not.toContain("a1");
    expect(idsMatchingPriorityNotMedium(store)).toContain("a1");
  });

  it("corrects the row in place rather than adding a competing projection", async () => {
    const { client, store } = seedStaleCorpus();
    const before = store.size;

    await runSearchDocumentBackfill(client, {
      sources: [SearchBackfillSource.Documents],
    });

    expect(store.size).toBe(before);
  });

  it("reads and rewrites only the named corpus", async () => {
    const { client, store, readCalls } = seedStaleCorpus();

    const backfillClient: SearchBackfillClient = client;
    const counts: SearchBackfillCounts = await runSearchDocumentBackfill(
      backfillClient,
      { sources: [SearchBackfillSource.Documents] }
    );

    expect(corporaRead(readCalls)).toEqual(
      onlyCorpora([SearchBackfillSource.Documents])
    );

    expect(counts.documents).toBe(1);
    expect(counts.projects).toBe(0);
    expect(counts.comments).toBe(0);
    expect(counts.pullRequests).toBe(0);
    expect(counts.branches).toBe(0);
    expect(counts.agentComponents).toBe(0);
    expect(counts.total).toBe(1);

    expect(store.get(keyOf(SearchEntityType.Project, "p1"))?.title).toBe(
      "stale project title"
    );
  });

  it("does not run the destructive component prune for a corpus it was not asked to refresh", async () => {
    const { client, store, readCalls } = seedStaleCorpus();

    const counts = await runSearchDocumentBackfill(client, {
      sources: [SearchBackfillSource.Documents],
    });

    expect(readCalls[SearchBackfillSource.AgentComponents]).toBe(0);
    expect(counts.staleAgentComponentsRemoved).toBe(0);
    expect(store.has(keyOf(SearchEntityType.AgentComponent, "orphan"))).toBe(
      true
    );
  });

  it("is idempotent: a second targeted run re-derives the same row and adds none", async () => {
    const { client, store } = seedStaleCorpus();

    const first = await runSearchDocumentBackfill(client, {
      sources: [SearchBackfillSource.Documents],
    });
    const sizeAfterFirst = store.size;
    const second = await runSearchDocumentBackfill(client, {
      sources: [SearchBackfillSource.Documents],
    });

    expect(second.documents).toBe(first.documents);
    expect(store.size).toBe(sizeAfterFirst);
    expect(
      store.get(keyOf(SearchEntityType.Document, "a1"))?.priority
    ).toBeNull();
  });

  it("re-derives a branch row from the artifact's own priority, so the reconcile net cannot erase one (ISS-10332)", async () => {
    const fake = makeFakeClient({
      artifacts: [],
      projects: [],
      branches: [
        branch({ artifactId: "b-high", priority: "HIGH" }),
        branch({ artifactId: "b-none", priority: null }),
      ],
    });
    fake.store.set(
      keyOf(SearchEntityType.Branch, "b-high"),
      existingRow({
        entityType: SearchEntityType.Branch,
        entityId: "b-high",
        priority: "HIGH",
      })
    );

    await runSearchDocumentBackfill(fake.client, {
      sources: [SearchBackfillSource.Branches],
    });

    expect(
      fake.store.get(keyOf(SearchEntityType.Branch, "b-high"))?.priority
    ).toBe("HIGH");
    expect(
      fake.store.get(keyOf(SearchEntityType.Branch, "b-none"))?.priority
    ).toBeNull();
  });

  it("sweeps every corpus, and prunes, when no sources are named", async () => {
    const { client, store, readCalls } = seedStaleCorpus();

    const counts = await runSearchDocumentBackfill(client);

    expect(corporaRead(readCalls)).toEqual(
      onlyCorpora(ALL_SEARCH_BACKFILL_SOURCES)
    );
    expect(counts.documents).toBe(1);
    expect(counts.projects).toBe(1);
    expect(counts.comments).toBe(1);
    expect(counts.pullRequests).toBe(1);
    expect(counts.branches).toBe(1);
    expect(counts.agentComponents).toBe(1);
    expect(counts.staleAgentComponentsRemoved).toBe(1);
    expect(store.get(keyOf(SearchEntityType.Project, "p1"))?.title).toBe(
      "Proj"
    );
  });
});
