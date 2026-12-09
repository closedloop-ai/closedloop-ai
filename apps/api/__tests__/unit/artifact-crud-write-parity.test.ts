import { GitHubCommentThreadKind } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/log", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  };
});

const labelReconciliation = vi.hoisted(() => ({
  // ISS-14759: a promise, as the real one returns, because `waitUntil` takes it.
  reconcileLinkedPullRequestLabelsForArtifact: vi.fn(() => Promise.resolve()),
  reconcileLinkedPullRequestLabelsForArtifacts: vi.fn(),
}));

vi.mock(
  "@/lib/github/artifact-tag-label-reconciliation",
  () => labelReconciliation
);

import { TagEntityType } from "@repo/api/src/types/tag";
import {
  createFakeDelegate,
  type FakeDelegate,
  PrimaryKeyColumn,
  PrismaWriteErrorCode,
} from "@/__tests__/support/prisma-write-semantics.test-fixtures";
import {
  mockWithDbAll,
  mockWithDbCall,
  mockWithDbTx,
} from "@/__tests__/utils/db-helpers";
import { softDeleteAbsentGitHubComments } from "@/app/comments/service/github/github-projection-delete";
import { projectsService } from "@/app/projects/service";
import { tagService } from "@/app/tags/service";

const ORG_ID = "org-1";
const ACTOR = { userId: "test-actor", authMethod: "session" } as const;
const BRANCH_ARTIFACT_ID = "branch-artifact-1";
const PR_DETAIL_ID = "pr-detail-1";
const DELETED_AT = new Date("2026-03-01T00:00:00.000Z");

type SoftDeleteTx = {
  gitHubCommentProjection: FakeDelegate;
  gitHubCommentThreadProjection: FakeDelegate;
  comment: FakeDelegate;
};

function makeSoftDeleteTx(options: { stalePresent: boolean }): SoftDeleteTx {
  const projectionRow = {
    commentId: "comment-1",
    threadId: "thread-1",
    githubCommentId: "gh-stale-1",
    githubUpdatedAt: null,
    githubDeletedAt: null,
    updatedAt: new Date("2026-02-01T00:00:00.000Z"),
  };

  const projection = createFakeDelegate(
    options.stalePresent ? [{ ...projectionRow }] : [],
    [["commentId"]]
  );
  projection.findMany
    .mockResolvedValueOnce([
      {
        commentId: projectionRow.commentId,
        threadId: projectionRow.threadId,
        githubCommentId: projectionRow.githubCommentId,
      },
    ])
    .mockResolvedValueOnce([]);

  const threadProjection = createFakeDelegate(
    [{ threadId: "thread-1", deletedAt: null }],
    [["threadId"]]
  );

  const comment = createFakeDelegate(
    options.stalePresent ? [{ id: "comment-1", deletedAt: null }] : [],
    [["id"]]
  );

  return {
    gitHubCommentProjection: projection,
    gitHubCommentThreadProjection: threadProjection,
    comment,
  };
}

const noLock = () => Promise.resolve();

function softDeleteInput() {
  return {
    organizationId: ORG_ID,
    branchArtifactId: BRANCH_ARTIFACT_ID,
    pullRequestDetailId: PR_DETAIL_ID,
    threadKind: GitHubCommentThreadKind.REVIEW_THREAD,
    liveGithubCommentIds: new Set<string>(),
    listedAt: DELETED_AT,
    maxComments: 50,
    deletedAt: DELETED_AT,
  };
}

describe("ISS-6320 parity: softDeleteAbsentGitHubComments", () => {
  it("soft-deletes the stale projection and its comment, and reports the count", async () => {
    const tx = makeSoftDeleteTx({ stalePresent: true });

    const result = await softDeleteAbsentGitHubComments(
      tx as never,
      softDeleteInput(),
      noLock
    );

    expect(result.commentIds).toHaveLength(1);
    expect(result.deletedThreadCount).toBe(1);
    expect(tx.gitHubCommentProjection.rows[0]?.githubDeletedAt).toEqual(
      DELETED_AT
    );
    expect(tx.comment.rows[0]?.deletedAt).toEqual(DELETED_AT);
    expect(tx.gitHubCommentThreadProjection.rows[0]?.deletedAt).toEqual(
      DELETED_AT
    );
  });

  it("reports only the rows its write deleted, not the rows its read found", async () => {
    const tx = makeSoftDeleteTx({ stalePresent: false });

    const result = await softDeleteAbsentGitHubComments(
      tx as never,
      softDeleteInput(),
      noLock
    );

    expect(result).toEqual({
      commentIds: [],
      threadIds: [],
      deletedThreadCount: 0,
    });
    expect(tx.comment.writes).toEqual([]);
    expect(tx.gitHubCommentThreadProjection.writes).toEqual([]);
  });

  it("returns only each model's primary key from the three writes", async () => {
    const tx = makeSoftDeleteTx({ stalePresent: true });

    await softDeleteAbsentGitHubComments(
      tx as never,
      softDeleteInput(),
      noLock
    );

    expect(tx.gitHubCommentProjection.writes).toEqual([
      expect.objectContaining({
        method: "updateManyAndReturn",
        selected: [PrimaryKeyColumn.GitHubCommentProjection],
      }),
    ]);
    expect(tx.comment.writes).toEqual([
      expect.objectContaining({
        method: "update",
        selected: [PrimaryKeyColumn.Comment],
      }),
    ]);
    expect(tx.gitHubCommentThreadProjection.writes).toEqual([
      expect.objectContaining({
        method: "update",
        selected: [PrimaryKeyColumn.GitHubCommentThreadProjection],
      }),
    ]);
  });
});

describe("ISS-6320 parity: projectsService.clearRepositorySettingsForOrganization", () => {
  function makeProjectDb(options: { rowPresent: boolean }) {
    const settings = { repositoryOverrides: { owner: "acme" }, theme: "dark" };
    const project = createFakeDelegate(
      options.rowPresent ? [{ id: "project-1", settings }] : []
    );
    project.findMany.mockResolvedValue([{ id: "project-1", settings }]);
    return { project };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("clears the override, reports one cleared project, and returns only its id", async () => {
    const db = makeProjectDb({ rowPresent: true });
    mockWithDbTx(db);

    const cleared =
      await projectsService.clearRepositorySettingsForOrganization(ORG_ID);

    expect(cleared).toBe(1);
    expect(db.project.rows[0]?.settings).toEqual({ theme: "dark" });
    expect(db.project.writes).toEqual([
      expect.objectContaining({
        method: "update",
        selected: [PrimaryKeyColumn.Project],
      }),
    ]);
  });

  it("propagates P2025 rather than counting a project it never cleared", async () => {
    const db = makeProjectDb({ rowPresent: false });
    mockWithDbTx(db);

    await expect(
      projectsService.clearRepositorySettingsForOrganization(ORG_ID)
    ).rejects.toMatchObject({ code: PrismaWriteErrorCode.NotFound });
  });
});

describe("ISS-6320 parity: projectsService.addFavorite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("favorites the project and returns only the favorite's id", async () => {
    const favoriteProject = createFakeDelegate([], [["userId", "projectId"]]);
    const project = createFakeDelegate([
      { id: "project-1", organizationId: ORG_ID },
    ]);
    mockWithDbCall({ project, favoriteProject });

    const result = await projectsService.addFavorite(
      "project-1",
      "user-1",
      ORG_ID
    );

    expect(result).toEqual({ favorited: true });
    expect(favoriteProject.rows).toHaveLength(1);
    expect(favoriteProject.writes).toEqual([
      expect.objectContaining({
        method: "upsert",
        selected: [PrimaryKeyColumn.FavoriteProject],
      }),
    ]);
  });

  it("stays idempotent on a second favorite", async () => {
    const favoriteProject = createFakeDelegate(
      [{ id: "fav-1", userId: "user-1", projectId: "project-1" }],
      [["userId", "projectId"]]
    );
    const project = createFakeDelegate([
      { id: "project-1", organizationId: ORG_ID },
    ]);
    mockWithDbCall({ project, favoriteProject });

    const result = await projectsService.addFavorite(
      "project-1",
      "user-1",
      ORG_ID
    );

    expect(result).toEqual({ favorited: true });
    expect(favoriteProject.writes).toHaveLength(1);
    expect(favoriteProject.rows).toHaveLength(1);
  });
});

describe("ISS-6320 parity: tagService.applyTag", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function makeTagDb(existing: Record<string, unknown>[]) {
    const tagArtifact = createFakeDelegate(existing, [["tagId", "artifactId"]]);
    return {
      tag: createFakeDelegate([{ id: "tag-1", organizationId: ORG_ID }]),
      artifact: createFakeDelegate([
        { id: "artifact-1", organizationId: ORG_ID },
      ]),
      tagArtifact,
      gitHubIssueMirror: createFakeDelegate([]),
    };
  }

  it("writes the tag link and returns only its id", async () => {
    const db = makeTagDb([]);
    mockWithDbAll(db);

    await tagService.applyTag(
      "tag-1",
      TagEntityType.Artifact,
      "artifact-1",
      ORG_ID,
      ACTOR
    );

    expect(db.tagArtifact.rows).toHaveLength(1);
    expect(db.tagArtifact.writes).toEqual([
      expect.objectContaining({
        method: "create",
        selected: [PrimaryKeyColumn.TagArtifact],
      }),
    ]);
    expect(
      labelReconciliation.reconcileLinkedPullRequestLabelsForArtifact
    ).toHaveBeenCalledTimes(1);
  });

  it("still reconciles labels when the tag link already exists (P2002)", async () => {
    const db = makeTagDb([
      { id: "tag-artifact-1", tagId: "tag-1", artifactId: "artifact-1" },
    ]);
    mockWithDbAll(db);

    await tagService.applyTag(
      "tag-1",
      TagEntityType.Artifact,
      "artifact-1",
      ORG_ID,
      ACTOR
    );

    expect(db.tagArtifact.rows).toHaveLength(1);
    expect(
      labelReconciliation.reconcileLinkedPullRequestLabelsForArtifact
    ).toHaveBeenCalledTimes(1);
  });
});
