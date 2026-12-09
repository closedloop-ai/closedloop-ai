import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  depth: 0,
  db: {
    gitHubIssueSyncConfig: { findUnique: vi.fn() },
    gitHubInstallationRepository: { findFirst: vi.fn() },
    gitHubIssueMirror: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
    artifact: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    documentVersion: { findFirst: vi.fn() },
    $executeRaw: vi.fn(),
  },
  create: vi.fn(),
  index: vi.fn(),
  removeIndex: vi.fn(),
  version: vi.fn(),
  resetRoom: vi.fn(),
  activity: vi.fn(),
  nativeActivity: vi.fn(),
  unblock: vi.fn(),
  tags: vi.fn(),
  assignee: vi.fn(),
  adopt: vi.fn(),
  queue: { enqueue: vi.fn(), enqueueLatest: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: { DbNull: null },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: async (fn: (db: typeof h.db) => unknown) => {
      h.depth += 1;
      try {
        return await fn(h.db);
      } finally {
        h.depth -= 1;
      }
    },
  }),
}));
vi.mock("@/app/documents/document-service", () => ({
  createDocumentRecord: h.create,
  indexDocumentProjection: h.index,
}));
vi.mock("@/app/documents/document-utils", () => ({
  documentIncludeWithUser: { document: true },
  toDocument: (artifact: object) => artifact,
}));
vi.mock("@/app/documents/room-utils", () => ({
  resetDocumentRoom: h.resetRoom,
}));
vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: { createVersion: h.version },
}));
vi.mock("@/app/documents/artifact-activity-service", () => ({
  artifactActivityService: { recordActivityEvent: h.nativeActivity },
}));
vi.mock("@/app/documents/blocked-dependent-unblock-service", () => ({
  blockedDependentUnblockService: {
    resolveBlocksForChangedArtifacts: h.unblock,
  },
}));
vi.mock("@/app/notifications/service/github-sync-events", () => ({
  githubSyncNotificationService: { activity: h.activity },
}));
vi.mock("@/app/search/search-index-service", () => ({
  searchIndexService: { remove: h.removeIndex },
}));
vi.mock("./assignee-mapping", () => ({
  resolveSourceIssueAssignee: h.assignee,
}));
vi.mock("./issue-tag-import", () => ({ importIssueTags: h.tags }));
vi.mock("./pending-publication-adoption", () => ({
  adoptPendingIssuePublication: h.adopt,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { importGitHubIssue } from "./import-issue";

const org = "01900000-0000-7000-8000-000000000001",
  artifactId = "01900000-0000-7000-8000-000000000002";
const originalRepoId = "01900000-0000-7000-8000-000000000003",
  destinationRepoId = "01900000-0000-7000-8000-000000000004";
function source() {
  return {
    node_id: "I94",
    number: 94,
    title: "Existing issue",
    body: "Existing source body",
    html_url: "https://github.com/closedloop-ai/destination/issues/94",
    repository_url: "https://api.github.com/repos/closedloop-ai/destination",
    state: "open",
    updated_at: "2026-12-04T12:00:00Z",
  };
}
function existing() {
  return {
    id: "mirror",
    organizationId: org,
    artifactId,
    repositoryId: originalRepoId,
    number: 7,
    url: "https://github.com/closedloop-ai/original/issues/7",
    source: source(),
    confirmed: {
      title: "Existing issue",
      body: "Existing source body",
      status: IssueStatus.Todo,
      assigneeId: null,
    },
    observedAt: new Date("2026-12-04T12:00:00Z"),
    sourceAccessLostAt: null,
    conflict: null,
  };
}
beforeEach(() => {
  h.depth = 0;
  h.removeIndex.mockImplementation(() => {
    if (h.depth !== 1) {
      throw new Error(
        "Source restriction and index removal must commit together"
      );
    }
  });
  h.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({
    enabled: true,
    configuredById: "actor",
  });
  h.db.gitHubInstallationRepository.findFirst
    .mockResolvedValueOnce({ id: originalRepoId })
    .mockResolvedValue({
      id: destinationRepoId,
      fullName: "closedloop-ai/destination",
      installation: { organizationId: org },
    });
  h.db.gitHubIssueMirror.findUnique.mockResolvedValue(existing());
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue(existing());
  h.db.gitHubIssueMirror.updateMany.mockResolvedValue({ count: 1 });
  h.db.artifact.findFirst.mockResolvedValue({
    id: artifactId,
    organizationId: org,
    type: ArtifactType.Document,
    name: "Existing issue",
    status: IssueStatus.Todo,
    assigneeId: null,
    document: { latestVersion: 1 },
  });
  h.db.documentVersion.findFirst.mockResolvedValue({
    content: "Existing source body",
  });
  h.tags.mockResolvedValue([]);
  h.assignee.mockResolvedValue(null);
});
describe("first import of an issue ClosedLoop just created", () => {
  it("keeps the native status and assignee the create could not send instead of taking GitHub's defaults", async () => {
    h.db.gitHubInstallationRepository.findFirst.mockReset().mockResolvedValue({
      id: destinationRepoId,
      fullName: "closedloop-ai/destination",
      installation: { organizationId: org },
    });
    const created = {
      ...existing(),
      repositoryId: destinationRepoId,
      number: 94,
      url: source().html_url,
      source: {},
      confirmed: { title: "Existing issue", body: "Existing source body" },
      observedAt: new Date(0),
    };
    h.db.gitHubIssueMirror.findUnique.mockResolvedValue(created);
    h.db.artifact.findFirst.mockResolvedValue({
      id: artifactId,
      organizationId: org,
      type: ArtifactType.Document,
      name: "Existing issue",
      status: IssueStatus.Done,
      assigneeId: "01900000-0000-7000-8000-000000000009",
      document: { latestVersion: 1 },
    });
    await importGitHubIssue(org, destinationRepoId, source(), {
      defer: vi.fn(),
      publishedFromNative: true,
    });
    expect(h.db.artifact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: IssueStatus.Done,
          assigneeId: "01900000-0000-7000-8000-000000000009",
        }),
      })
    );
    expect(
      h.db.gitHubIssueMirror.upsert.mock.calls.at(-1)?.[0].update
    ).toMatchObject({ conflict: null, confirmed: { assigneeId: null } });
  });
});

describe("GitHub issue transfer reconciliation", () => {
  it("moves the same ISS mirror to the actual connected destination even when payload is otherwise unchanged", async () => {
    await importGitHubIssue(org, originalRepoId, source());
    expect(h.create).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueMirror.upsert.mock.calls[0][0]).toMatchObject({
      update: {
        repositoryId: destinationRepoId,
        number: 94,
        url: source().html_url,
        sourceAccessLostAt: null,
      },
    });
    expect(h.db.artifact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: artifactId, organizationId: org },
      })
    );
    expect(h.adopt).toHaveBeenCalledWith(
      h.db,
      org,
      destinationRepoId,
      expect.anything()
    );
  });
  it("validates the actual repository against active installation access in the same organization", async () => {
    await importGitHubIssue(org, originalRepoId, source());
    expect(
      h.db.gitHubInstallationRepository.findFirst.mock.calls[1][0].where
    ).toEqual({
      owner: { equals: "closedloop-ai", mode: "insensitive" },
      name: { equals: "destination", mode: "insensitive" },
      removedAt: null,
      installation: { organizationId: org, status: "ACTIVE" },
    });
  });
  it("does not duplicate an ISS or adopt content when transferred outside connected scope", async () => {
    h.db.gitHubInstallationRepository.findFirst
      .mockReset()
      .mockResolvedValueOnce({ id: originalRepoId })
      .mockResolvedValue(null);
    expect(await importGitHubIssue(org, originalRepoId, source())).toBeNull();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.db.artifact.update).not.toHaveBeenCalled();
    expect(h.adopt).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: org }),
        data: expect.objectContaining({
          sourceAccessLostAt: expect.any(Date),
          url: source().html_url,
          number: 94,
        }),
      })
    );
    expect(h.removeIndex).toHaveBeenCalledWith({
      organizationId: org,
      entityType: SearchEntityType.Document,
      entityId: artifactId,
    });
    expect(
      h.db.gitHubIssueMirror.updateMany.mock.calls[0][0].data
    ).not.toHaveProperty("source");
  });
  it("keeps disabled synchronization records visible and does not mark source access lost", async () => {
    h.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({ enabled: false });
    await importGitHubIssue(org, originalRepoId, source());
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(h.removeIndex).not.toHaveBeenCalled();
  });
  it("clears source access restriction when the same actual destination becomes connected", async () => {
    h.db.gitHubIssueMirror.findUnique.mockResolvedValue({
      ...existing(),
      url: source().html_url,
      sourceAccessLostAt: new Date(),
    });
    await importGitHubIssue(org, originalRepoId, source());
    expect(
      h.db.gitHubIssueMirror.upsert.mock.calls[0][0].update.sourceAccessLostAt
    ).toBeNull();
  });
  it("does not let an older original-repo observation clear a later transfer restriction", async () => {
    h.db.gitHubIssueMirror.findUnique.mockResolvedValue({
      ...existing(),
      url: "https://github.com/closedloop-ai/third/issues/95",
      sourceAccessLostAt: new Date(),
    });
    await importGitHubIssue(org, originalRepoId, source());
    expect(h.db.gitHubIssueMirror.upsert).not.toHaveBeenCalled();
    expect(h.db.artifact.update).not.toHaveBeenCalled();
  });
  it("skips truly unchanged identity and content without rewriting the native record", async () => {
    h.db.gitHubIssueMirror.findUnique.mockResolvedValue({
      ...existing(),
      repositoryId: destinationRepoId,
      number: 94,
      url: source().html_url,
    });
    await importGitHubIssue(org, originalRepoId, source());
    expect(h.db.artifact.update).not.toHaveBeenCalled();
  });
  it("preserves non-core metadata conflicts during a transfer correction", async () => {
    h.db.gitHubIssueMirror.findUnique.mockResolvedValue({
      ...existing(),
      conflict: { milestone: { local: 1, remote: 2 } },
    });
    await importGitHubIssue(org, originalRepoId, source());
    expect(h.db.gitHubIssueMirror.upsert.mock.calls[0][0].update).toMatchObject(
      {
        state: GitHubIssueSyncState.Conflict,
        conflict: { milestone: { local: 1, remote: 2 } },
      }
    );
  });
  it("rejects contradictory provider identity before touching persistence", async () => {
    await expect(
      importGitHubIssue(org, originalRepoId, {
        ...source(),
        repository_url: "https://api.github.com/repos/closedloop-ai/wrong",
      })
    ).rejects.toThrow("Invalid GitHub issue source identity");
    expect(h.db.gitHubIssueSyncConfig.findUnique).not.toHaveBeenCalled();
  });
  it("publishes changed source content through the existing room outbox only after the import transaction commits", async () => {
    const incoming = { ...source(), body: "New body" };
    h.resetRoom.mockImplementation(() => {
      expect(h.depth).toBe(0);
    });
    await importGitHubIssue(org, originalRepoId, incoming);
    expect(h.version).toHaveBeenCalledWith(
      artifactId,
      org,
      expect.any(String),
      "New body",
      undefined,
      { sourceIssueImport: true, publishLatest: true }
    );
    expect(h.resetRoom).toHaveBeenCalledWith(
      expect.objectContaining({ id: artifactId })
    );
  });
  it("defers room publication when an outer claim owns the transaction", async () => {
    const deferred: Array<() => Promise<void>> = [];
    await importGitHubIssue(
      org,
      originalRepoId,
      { ...source(), body: "New body" },
      { defer: (effect) => deferred.push(effect) }
    );
    expect(h.resetRoom).not.toHaveBeenCalled();
    for (const effect of deferred) {
      await effect();
    }
    expect(h.resetRoom).toHaveBeenCalledTimes(1);
  });
});
describe("first import of a source-only issue", () => {
  it("creates the ISS without a project, creator assignee or a GitHub publication", async () => {
    h.db.gitHubInstallationRepository.findFirst.mockReset().mockResolvedValue({
      id: destinationRepoId,
      fullName: "closedloop-ai/destination",
      installation: { organizationId: org },
    });
    h.db.gitHubIssueMirror.findUnique.mockResolvedValue(null);
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue(null);
    h.create.mockResolvedValue({ id: artifactId });
    await importGitHubIssue(org, destinationRepoId, source());
    expect(h.create).toHaveBeenCalledWith(
      h.db,
      org,
      expect.any(String),
      expect.objectContaining({ type: DocumentType.Feature }),
      {
        allowMissingProject: true,
        defaultAssigneeToCreator: false,
        publishToGitHub: false,
      }
    );
  });
});
