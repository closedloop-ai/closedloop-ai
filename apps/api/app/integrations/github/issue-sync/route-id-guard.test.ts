import {
  GitHubIssueMetadataOptionsLane,
  GitHubSyncSubjectKind,
} from "@repo/api/src/types/github-issue-sync";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: {
    id: "7b0c6f1e-0000-7000-8000-000000000001",
    organizationId: "7b0c6f1e-0000-7000-8000-000000000002",
  },
  hierarchyRead: vi.fn(),
  relationsRead: vi.fn(),
  pullRequestEnqueue: vi.fn(),
  metadataReadOptions: vi.fn(),
  capabilityRead: vi.fn(),
  schedule: vi.fn(),
  candidatesRead: vi.fn(),
  conflictRead: vi.fn(),
  conflictResolve: vi.fn(),
  workerRun: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler({ user: mocks.user }, request, context.params),
}));
vi.mock("./issue-hierarchy-service", () => ({
  githubIssueHierarchyService: { read: mocks.hierarchyRead },
}));
vi.mock("./issue-relations-service", () => ({
  githubIssueRelationsService: { read: mocks.relationsRead },
}));
vi.mock("./issue-pull-request-service", () => ({
  githubIssuePullRequestService: { enqueue: mocks.pullRequestEnqueue },
}));
vi.mock("./issue-metadata-service", () => ({
  githubIssueMetadataService: { readOptions: mocks.metadataReadOptions },
}));
vi.mock("./capability-service", () => ({
  githubSyncCapabilityService: { read: mocks.capabilityRead },
}));
vi.mock("./schedule", () => ({ scheduleGitHubIssueSync: mocks.schedule }));
vi.mock("./issue-pull-request-candidates", () => ({
  githubIssuePullRequestCandidates: { read: mocks.candidatesRead },
}));
vi.mock("./conflict-service", () => ({
  githubSyncConflictService: {
    read: mocks.conflictRead,
    resolve: mocks.conflictResolve,
  },
}));
vi.mock("./worker", () => ({
  githubIssueSyncWorker: { run: mocks.workerRun },
}));

import { GET as getCapabilities } from "./capabilities/[kind]/[id]/route";
import {
  GET as getConflict,
  POST as postConflict,
} from "./conflicts/[kind]/[id]/route";
import { GET as getHierarchy } from "./issues/[id]/hierarchy/route";
import { GET as getMetadataOptions } from "./issues/[id]/metadata/options/route";
import { GET as getPullRequestCandidates } from "./issues/[id]/pull-requests/candidates/route";
import {
  GET as getPullRequests,
  POST as postPullRequest,
} from "./issues/[id]/pull-requests/route";

const MALFORMED_ID = "not-a-uuid";
const BASE_URL = "https://api.example.test/integrations/github/issue-sync";

function context<T>(params: T) {
  return { params: Promise.resolve(params) };
}

describe("issue-sync routes reject a malformed id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("answers 404 from the hierarchy route without querying", async () => {
    const response = await getHierarchy(
      new NextRequest(`${BASE_URL}/issues/${MALFORMED_ID}/hierarchy`),
      context({ id: MALFORMED_ID })
    );

    expect(response.status).toBe(404);
    expect(mocks.hierarchyRead).not.toHaveBeenCalled();
  });

  it("answers 404 from the pull-requests GET route without querying", async () => {
    const response = await getPullRequests(
      new NextRequest(`${BASE_URL}/issues/${MALFORMED_ID}/pull-requests`),
      context({ id: MALFORMED_ID })
    );

    expect(response.status).toBe(404);
    expect(mocks.relationsRead).not.toHaveBeenCalled();
  });

  it("answers 404 from the pull-requests POST route without enqueueing", async () => {
    const response = await postPullRequest(
      new NextRequest(`${BASE_URL}/issues/${MALFORMED_ID}/pull-requests`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
      context({ id: MALFORMED_ID })
    );

    expect(response.status).toBe(404);
    expect(mocks.pullRequestEnqueue).not.toHaveBeenCalled();
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it("answers 404 from the metadata options route without querying", async () => {
    const response = await getMetadataOptions(
      new NextRequest(
        `${BASE_URL}/issues/${MALFORMED_ID}/metadata/options?lane=${GitHubIssueMetadataOptionsLane.Labels}`
      ),
      context({ id: MALFORMED_ID })
    );

    expect(response.status).toBe(404);
    expect(mocks.metadataReadOptions).not.toHaveBeenCalled();
  });

  it.each([GitHubSyncSubjectKind.Issue, GitHubSyncSubjectKind.Project])(
    "answers 404 from the %s capabilities route without querying",
    async (kind) => {
      const response = await getCapabilities(
        new NextRequest(`${BASE_URL}/capabilities/${kind}/${MALFORMED_ID}`),
        context({ kind, id: MALFORMED_ID })
      );

      expect(response.status).toBe(404);
      expect(mocks.capabilityRead).not.toHaveBeenCalled();
    }
  );

  it("answers 404 from the pull-request candidates route without querying", async () => {
    const response = await getPullRequestCandidates(
      new NextRequest(
        `${BASE_URL}/issues/${MALFORMED_ID}/pull-requests/candidates`
      ),
      context({ id: MALFORMED_ID })
    );

    expect(response.status).toBe(404);
    expect(mocks.candidatesRead).not.toHaveBeenCalled();
  });

  it.each([GitHubSyncSubjectKind.Issue, GitHubSyncSubjectKind.Project])(
    "answers 404 from the %s conflict GET route without querying",
    async (kind) => {
      const response = await getConflict(
        new NextRequest(`${BASE_URL}/conflicts/${kind}/${MALFORMED_ID}`),
        context({ kind, id: MALFORMED_ID })
      );

      expect(response.status).toBe(404);
      expect(mocks.conflictRead).not.toHaveBeenCalled();
    }
  );

  it.each([GitHubSyncSubjectKind.Issue, GitHubSyncSubjectKind.Project])(
    "answers 404 from the %s conflict POST route without resolving",
    async (kind) => {
      const response = await postConflict(
        new NextRequest(`${BASE_URL}/conflicts/${kind}/${MALFORMED_ID}`, {
          method: "POST",
          body: JSON.stringify({}),
        }),
        context({ kind, id: MALFORMED_ID })
      );

      expect(response.status).toBe(404);
      expect(mocks.conflictResolve).not.toHaveBeenCalled();
      expect(mocks.workerRun).not.toHaveBeenCalled();
    }
  );

  it("still reads a well-formed id", async () => {
    mocks.hierarchyRead.mockResolvedValue(null);

    const response = await getHierarchy(
      new NextRequest(`${BASE_URL}/issues/${mocks.user.id}/hierarchy`),
      context({ id: mocks.user.id })
    );

    expect(response.status).toBe(404);
    expect(mocks.hierarchyRead).toHaveBeenCalledWith(
      mocks.user.organizationId,
      mocks.user.id
    );
  });
});
