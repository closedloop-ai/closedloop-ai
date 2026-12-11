import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  type Prisma,
} from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import type { GitHubPullRequestClosingIssueReferences } from "@repo/github/pull-request-issue-references";
import { isRecord } from "@repo/lib/harness/type-guards";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubInstallationRepository: { findFirst: vi.fn(), findMany: vi.fn() },
    gitHubIssueMirror: { findMany: vi.fn() },
    pullRequestDetail: { findMany: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
  },
  acquire: vi.fn(),
  read: vi.fn(),
  queue: {
    enqueueLatest: vi.fn(),
    enqueueLatestMany: vi.fn(),
    settle: vi.fn(),
    reschedule: vi.fn(),
  },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE", SUSPENDED: "SUSPENDED" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.acquire,
}));
vi.mock("@repo/github/pull-request-issue-references", async (original) => ({
  ...(await original<object>()),
  readPullRequestClosingIssueReferences: h.read,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { githubPullRequestIssueReferencesService } from "./pull-request-issue-references-service";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001",
  foreignOrg = "01900000-0000-7000-8000-000000000002",
  repoId = "01900000-0000-7000-8000-000000000003",
  otherRepoId = "01900000-0000-7000-8000-000000000004";
const prUrl = "https://github.com/acme/server/pull/12";
function repository(
  id = repoId,
  githubRepoId = "42",
  organizationId = org,
  removedAt: Date | null = null,
  status: GitHubInstallationStatus = GitHubInstallationStatus.ACTIVE
) {
  return {
    id,
    githubRepoId,
    removedAt,
    enabled: true,
    installation: { organizationId, installationId: "7", status },
  };
}
function claim(
  payload: Prisma.JsonObject = {},
  organizationId = org
): GitHubSyncRequest {
  return {
    id: "01900000-0000-7000-8000-000000000005",
    organizationId,
    actorId: null,
    subjectKey: repoId,
    operationKey: "pull-request-issues:PR_real",
    kind: GitHubSyncWorkKind.PullRequestIssueReferences,
    payload: {
      repositoryId: repoId,
      pullRequestNodeId: "PR_real",
      pullRequestUrl: prUrl,
      ...payload,
    },
    claimGeneration: 2,
    claimedAt: new Date("2026-12-04T12:00:00Z"),
    attempts: 1,
    nextAttemptAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    lastError: null,
  };
}
function issue(index: number, extra: object = {}) {
  return {
    id: `01900000-0000-7000-8000-${String(index).padStart(12, "0")}`,
    organizationId: org,
    artifactId: `01900000-0000-7000-8001-${String(index).padStart(12, "0")}`,
    repositoryId: repoId,
    nodeId: `I_${index}`,
    sourceAccessLostAt: null,
    targetIds: [] as string[],
    closing: [] as object[],
    ...extra,
  };
}
function page(
  nodes: GitHubPullRequestClosingIssueReferences["closingIssuesReferences"]["nodes"] = [],
  hasNextPage = false,
  endCursor: string | null = null
) {
  return {
    status: GitHubProviderResultStatus.Success,
    value: {
      id: "PR_real",
      number: 12,
      url: prUrl,
      repository: {
        id: "R_real",
        databaseId: "42",
        nameWithOwner: "acme/server",
      },
      closingIssuesReferences: { nodes, pageInfo: { hasNextPage, endCursor } },
    },
  } satisfies {
    status: typeof GitHubProviderResultStatus.Success;
    value: GitHubPullRequestClosingIssueReferences;
  };
}
function reference(
  nodeId: string,
  number: number,
  githubRepoId = 42
): GitHubPullRequestClosingIssueReferences["closingIssuesReferences"]["nodes"][number] {
  let nameWithOwner = `external/repository-${githubRepoId}`;
  if (githubRepoId === 42) {
    nameWithOwner = "acme/server";
  } else if (githubRepoId === 43) {
    nameWithOwner = "acme/client";
  }
  return {
    id: nodeId,
    number,
    url: `https://github.com/${nameWithOwner}/issues/${number}`,
    repository: {
      id: `R_${githubRepoId}`,
      databaseId: String(githubRepoId),
      nameWithOwner,
    },
  };
}

function queuedRelations() {
  return h.queue.enqueueLatestMany.mock.calls
    .flatMap(([, inputs]) => inputs)
    .filter((input) => input.kind === GitHubSyncWorkKind.IssueRelations);
}
function queuedIssues() {
  return h.queue.enqueueLatestMany.mock.calls
    .flatMap(([, inputs]) => inputs)
    .filter((input) => input.kind === GitHubSyncWorkKind.Issue);
}
function nextPayload() {
  return h.db.gitHubSyncRequest.updateMany.mock.calls
    .filter(([input]) => input.data.payload)
    .at(-1)?.[0].data.payload;
}

beforeEach(() => {
  vi.clearAllMocks();
  const repos = [
    repository(),
    repository(otherRepoId, "43"),
    repository("01900000-0000-7000-8000-000000000009", "99", foreignOrg),
  ];
  h.db.gitHubInstallationRepository.findFirst.mockImplementation(({ where }) =>
    Promise.resolve(repos.find((row) => matchesRepository(row, where)) ?? null)
  );
  h.db.gitHubInstallationRepository.findMany.mockImplementation(({ where }) =>
    Promise.resolve(repos.filter((row) => matchesRepository(row, where)))
  );
  h.db.gitHubIssueMirror.findMany.mockResolvedValue([]);
  h.db.pullRequestDetail.findMany.mockResolvedValue([
    { artifactId: "native-pr", branchArtifactId: "native-branch" },
  ]);
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.acquire.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { appReadClient: true },
  });
  h.read.mockResolvedValue(page());
});

describe("PR webhook durable intake", () => {
  const event = {
    installation: { id: 7 },
    repository: { id: 42, full_name: "acme/server" },
    pull_request: { node_id: "PR_real", html_url: prUrl, body: "closes #123" },
  };
  it("coalesces the signed PR's real identity into existing durable work without inventing an issue", async () => {
    expect(await githubPullRequestIssueReferencesService.enqueue(event)).toBe(
      org
    );
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(org, {
      subjectKey: repoId,
      operationKey: "pull-request-issues:PR_real",
      kind: GitHubSyncWorkKind.PullRequestIssueReferences,
      payload: {
        repositoryId: repoId,
        pullRequestNodeId: "PR_real",
        pullRequestUrl: prUrl,
      },
    });
    expect(h.read).not.toHaveBeenCalled();
    expect(h.queue.enqueueLatestMany).not.toHaveBeenCalled();
  });
  it("ignores malformed and unmatched sources", async () => {
    expect(
      await githubPullRequestIssueReferencesService.enqueue({})
    ).toBeNull();
    h.db.gitHubInstallationRepository.findFirst.mockResolvedValue(null);
    expect(
      await githubPullRequestIssueReferencesService.enqueue(event)
    ).toBeNull();
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
  it("requires enabled sync, an active installation and a non-removed repository at intake", async () => {
    const disabled = { ...repository(), enabled: false };
    const removed = repository(repoId, "42", org, new Date());
    const suspended = repository(
      repoId,
      "42",
      org,
      null,
      GitHubInstallationStatus.SUSPENDED
    );
    for (const row of [disabled, removed, suspended]) {
      h.db.gitHubInstallationRepository.findFirst.mockImplementation(
        ({ where }) =>
          Promise.resolve(matchesRepository(row, where) ? row : null)
      );
      expect(
        await githubPullRequestIssueReferencesService.enqueue(event)
      ).toBeNull();
    }
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
});

describe("refreshes prior native and retained provider relationships", () => {
  it("revisits removed PR and branch links, plus retained id/url references, while excluding unrelated and foreign ISSs", async () => {
    const rows = [
      issue(10, { targetIds: ["native-pr"] }),
      issue(11, { targetIds: ["native-branch"] }),
      issue(12, { closing: [{ id: "PR_real" }] }),
      issue(13, { closing: [{ url: prUrl }] }),
      issue(14, { targetIds: ["unrelated"] }),
      issue(15, { organizationId: foreignOrg, closing: [{ id: "PR_real" }] }),
      issue(16, {
        sourceAccessLostAt: new Date(),
        closing: [{ id: "PR_real" }],
      }),
    ];
    h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
      Promise.resolve(rows.filter((row) => matchesMirror(row, where)))
    );
    await githubPullRequestIssueReferencesService.execute(claim());
    const jobs = queuedRelations();
    expect(jobs).toHaveLength(
      4 * Object.values(GitHubIssueRelationLane).length
    );
    expect(new Set(jobs.map((job) => job.payload.artifactId))).toEqual(
      new Set(rows.slice(0, 4).map((row) => row.artifactId))
    );
    expect(
      jobs.every(
        (job) =>
          job.operationKey ===
          `issue-relations:${job.payload.artifactId}:${job.payload.lane}`
      )
    ).toBe(true);
    expect(nextPayload().oldComplete).toBe(true);
    expect(h.read).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("checkpoints a bounded prior-reference scan and resumes without dropping the final page", async () => {
    const rows = Array.from({ length: 27 }, (_, index) =>
      issue(index + 100, { closing: [{ id: "PR_real" }] })
    );
    h.db.gitHubIssueMirror.findMany.mockImplementation(({ where, take }) =>
      Promise.resolve(
        rows.filter((row) => matchesMirror(row, where)).slice(0, take)
      )
    );
    await githubPullRequestIssueReferencesService.execute(claim());
    expect(queuedRelations()).toHaveLength(25 * 3);
    const progress = nextPayload();
    expect(progress).toMatchObject({
      oldAfter: rows[24].id,
      oldComplete: false,
    });
    h.queue.enqueueLatestMany.mockClear();
    await githubPullRequestIssueReferencesService.execute(claim(progress));
    expect(queuedRelations()).toHaveLength(2 * 3);
    expect(nextPayload().oldComplete).toBe(true);
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
});

describe("fresh eligible closing references", () => {
  it("refreshes existing issue relations even if the issue's core body has not changed, and imports newly referenced connected issues", async () => {
    const mirrored = issue(10);
    h.read.mockResolvedValue(
      page([
        reference("I_10", 10),
        reference("I_new", 20, 43),
        reference("I_outside", 30, 99),
        reference("I_not_connected", 40, 100),
      ])
    );
    h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
      Promise.resolve([mirrored].filter((row) => matchesMirror(row, where)))
    );
    await githubPullRequestIssueReferencesService.execute(
      claim({ oldComplete: true })
    );
    expect(queuedRelations()).toHaveLength(3);
    expect(queuedIssues()).toEqual([
      {
        subjectKey: otherRepoId,
        operationKey: "issue-refresh:I_new",
        kind: GitHubSyncWorkKind.Issue,
        payload: { repositoryId: otherRepoId, issueNumber: 20 },
      },
    ]);
    expect(h.acquire).toHaveBeenCalledWith("7");
    expect(h.queue.settle).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: org })
    );
  });
  it("uses the existing issue importer when the same issue node moved to another eligible repository", async () => {
    h.read.mockResolvedValue(page([reference("I_10", 10)]));
    h.db.gitHubIssueMirror.findMany.mockResolvedValue([
      issue(10, { repositoryId: otherRepoId }),
    ]);
    await githubPullRequestIssueReferencesService.execute(
      claim({ oldComplete: true })
    );
    expect(queuedIssues()).toEqual([
      {
        subjectKey: repoId,
        operationKey: "issue-refresh:I_10",
        kind: GitHubSyncWorkKind.Issue,
        payload: { repositoryId: repoId, issueNumber: 10 },
      },
    ]);
    expect(queuedRelations()).toHaveLength(3);
  });
  it("retains the provider continuation and settles only after the final page", async () => {
    h.read.mockResolvedValue(page([reference("I_new", 20)], true, "page-two"));
    await githubPullRequestIssueReferencesService.execute(
      claim({ oldComplete: true })
    );
    expect(nextPayload()).toMatchObject({
      oldComplete: true,
      after: "page-two",
    });
    expect(h.queue.settle).not.toHaveBeenCalled();
    h.read.mockResolvedValue(page());
    await githubPullRequestIssueReferencesService.execute(claim(nextPayload()));
    expect(h.read).toHaveBeenLastCalledWith(
      { appReadClient: true },
      "PR_real",
      "page-two"
    );
    expect(h.queue.settle).toHaveBeenCalledOnce();
  });
  it("retains partial provider failures and durable rate-limit delay", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 45,
    });
    const request = claim({ oldComplete: true });
    await githubPullRequestIssueReferencesService.execute(request);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      request,
      GitHubProviderResultStatus.ProviderRateLimit,
      45
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.enqueueLatestMany).not.toHaveBeenCalled();
  });
  it("does not adopt a provider PR from another repository", async () => {
    h.read.mockResolvedValue({
      ...page(),
      value: {
        ...page().value,
        url: "https://github.com/other/repo/pull/12",
        repository: {
          id: "R_other",
          databaseId: "999",
          nameWithOwner: "other/repo",
        },
      },
    });
    await githubPullRequestIssueReferencesService.execute(
      claim({ oldComplete: true })
    );
    expect(h.queue.enqueueLatestMany).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("prevents a cross-org repository claim from even acquiring a provider client", async () => {
    await githubPullRequestIssueReferencesService.execute(
      claim({ oldComplete: true }, foreignOrg)
    );
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.queue.enqueueLatestMany).not.toHaveBeenCalled();
  });
  it("cannot enqueue or settle after a webhook supersedes the active generation", async () => {
    const replacementGeneration = claim().claimGeneration + 1;
    h.db.gitHubSyncRequest.updateMany.mockImplementation(({ where }) =>
      Promise.resolve({
        count:
          where.claimGeneration === undefined ||
          where.claimGeneration === replacementGeneration
            ? 1
            : 0,
      })
    );
    h.read.mockResolvedValue(page([reference("I_new", 20)]));
    await githubPullRequestIssueReferencesService.execute(
      claim({ oldComplete: true })
    );
    expect(h.queue.enqueueLatestMany).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
});

function matchesRepository(row: ReturnType<typeof repository>, where: unknown) {
  const id = readPath(where, "id");
  const repo = readPath(where, "githubRepoId");
  const repos = readPath(repo, "in");
  if (id !== undefined && row.id !== id) {
    return false;
  }
  if (typeof repo === "string" && row.githubRepoId !== repo) {
    return false;
  }
  if (Array.isArray(repos) && !repos.includes(row.githubRepoId)) {
    return false;
  }
  if (readPath(where, "removedAt") === null && row.removedAt !== null) {
    return false;
  }
  const organizationId = readPath(where, "installation", "organizationId");
  const installationId = readPath(where, "installation", "installationId");
  const status = readPath(where, "installation", "status");
  if (
    organizationId !== undefined &&
    row.installation.organizationId !== organizationId
  ) {
    return false;
  }
  if (
    installationId !== undefined &&
    row.installation.installationId !== installationId
  ) {
    return false;
  }
  if (status !== undefined && row.installation.status !== status) {
    return false;
  }
  if (
    readPath(
      where,
      "installation",
      "organization",
      "githubIssueSyncConfig",
      "enabled"
    ) === true &&
    !row.enabled
  ) {
    return false;
  }
  return true;
}
function matchesMirror(row: ReturnType<typeof issue>, where: unknown) {
  const organizationId = readPath(where, "organizationId");
  const nodes = readPath(where, "nodeId", "in");
  const after = readPath(where, "id", "gt");
  if (organizationId !== undefined && row.organizationId !== organizationId) {
    return false;
  }
  if (Array.isArray(nodes) && !nodes.includes(row.nodeId)) {
    return false;
  }
  if (typeof after === "string" && row.id <= after) {
    return false;
  }
  const and = readPath(where, "AND");
  if (
    Array.isArray(and) &&
    and.some((filter) => readPath(filter, "sourceAccessLostAt") === null) &&
    row.sourceAccessLostAt !== null
  ) {
    return false;
  }
  const or = readPath(where, "OR");
  if (!Array.isArray(or)) {
    return true;
  }
  return or.some((filter) => {
    const targets = readPath(
      filter,
      "artifact",
      "sourceLinks",
      "some",
      "targetId",
      "in"
    );
    if (Array.isArray(targets)) {
      return row.targetIds.some((targetId) => targets.includes(targetId));
    }
    const contains = readPath(filter, "relations", "array_contains");
    const expected = Array.isArray(contains) ? contains[0] : undefined;
    return (
      isRecord(expected) &&
      row.closing.some(
        (value) =>
          isRecord(value) &&
          Object.entries(expected).every(
            ([key, property]) => value[key] === property
          )
      )
    );
  });
}
function readPath(input: unknown, ...keys: string[]): unknown {
  let current = input;
  for (const key of keys) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}
