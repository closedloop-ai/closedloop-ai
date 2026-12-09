vi.mock("./publication-target", () => ({
  verifyIssuePublicationTarget: async () => true,
}));

import {
  GitHubIssueHierarchyLane,
  GitHubIssueMetadataCommandKind,
  GitHubIssueMetadataOptionsLane,
  GitHubSyncConflictChoice,
} from "@repo/api/src/types/github-issue-sync";
import { Status } from "@repo/api/src/types/result";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    user: { findFirst: vi.fn() },
    gitHubIssueSyncConfig: { findFirst: vi.fn() },
    gitHubIssueMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubSyncRequest: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  credential: vi.fn(),
  client: vi.fn(),
  capabilities: vi.fn(),
  options: vi.fn(),
  updateLabel: vi.fn(),
  readIssue: vi.fn(),
  updateIssue: vi.fn(),
  hierarchy: vi.fn(),
  relationship: vi.fn(),
  queue: {
    enqueue: vi.fn(),
    enqueueLatest: vi.fn(),
    settle: vi.fn(),
    reschedule: vi.fn(),
    refreshBeforeWrite: vi.fn(),
  },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: h.client,
}));
vi.mock("@/lib/github/github-user-credential", () => ({
  resolveGitHubUserCredential: h.credential,
}));
vi.mock("@repo/github/issue-metadata", () => ({
  readIssueMetadataCapabilities: h.capabilities,
  readIssueMetadataOptionsPage: h.options,
  updateRepositoryIssueLabel: h.updateLabel,
}));
vi.mock("@repo/github/issues", () => ({
  readRepositoryIssue: h.readIssue,
  updateRepositoryIssue: h.updateIssue,
}));
vi.mock("@repo/github/issue-hierarchy", async (original) => ({
  ...(await original<object>()),
  readIssueHierarchyPage: h.hierarchy,
  setIssueHierarchyRelationship: h.relationship,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { githubIssueMetadataService } from "./issue-metadata-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "01900000-0000-7000-8000-000000000001";
const actor = "01900000-0000-7000-8000-000000000002";
const artifactId = "01900000-0000-7000-8000-000000000003";
const relatedArtifactId = "01900000-0000-7000-8000-000000000004";
const repositoryId = "01900000-0000-7000-8000-000000000005";
const done = { hasNextPage: false, endCursor: null };
const label = {
  id: 11_638_829_394,
  name: "urgent",
  color: "B60205",
  description: "Urgent",
};
const source = {
  id: 5_531_616_439,
  milestone: { number: 1 },
  type: { name: "Bug" },
  labels: [label],
};
const issue = {
  id: "mirror",
  artifactId,
  nodeId: "I1",
  repositoryId,
  number: 7711,
  source,
  conflict: {},
  repository: { owner: "closedloop-ai", name: "closedloop-ai" },
};
const related = {
  id: "related",
  artifactId: relatedArtifactId,
  nodeId: "I2",
  repositoryId,
  number: 94,
  source: { id: 5_531_616_440 },
};
const capabilities = {
  canManageMetadata: true,
  canManageRelationships: true,
  supportsDuplicateReason: true,
  mutations: [
    "addSubIssue",
    "removeSubIssue",
    "addBlockedBy",
    "removeBlockedBy",
    "addRelatesTo",
    "removeRelatesTo",
    "unmarkIssueAsDuplicate",
  ],
};
function success<T>(value: T) {
  return { status: GitHubProviderResultStatus.Success, value };
}
function command<const T extends object>(input: T) {
  return { artifactId, ...input };
}
function claim(input: object, extra: object = {}) {
  return {
    id: "01900000-0000-7000-8000-000000000006",
    organizationId: org,
    actorId: actor,
    kind: "publish_issue_metadata",
    operationKey: "operation",
    subjectKey: repositoryId,
    attempts: 2,
    claimGeneration: 3,
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    lastError: null,
    payload: JSON.parse(JSON.stringify({ command: command(input), ...extra })),
  } satisfies GitHubSyncRequest;
}

beforeEach(() => {
  h.db.user.findFirst.mockResolvedValue({ id: actor });
  h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue({ enabled: true });
  h.db.gitHubIssueMirror.findFirst.mockImplementation(({ where }) =>
    Promise.resolve(where.artifactId === relatedArtifactId ? related : issue)
  );
  h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "owned" });
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.queue.enqueueLatest.mockResolvedValue({ id: "request" });
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
  h.credential.mockResolvedValue({
    ok: true,
    credential: { token: "original-user-token" },
  });
  h.client.mockReturnValue({ originalUser: true });
  h.capabilities.mockResolvedValue(success(capabilities));
  h.readIssue.mockResolvedValue(success(source));
  h.updateIssue.mockResolvedValue(
    success({ ...source, milestone: { number: 2 } })
  );
  h.options.mockResolvedValue(success({ nodes: [label] }));
  h.hierarchy.mockResolvedValue(success({ nodes: [], pageInfo: done }));
  h.relationship.mockResolvedValue(success({}));
  h.updateLabel.mockResolvedValue(
    success({ ...label, name: "priority", color: "ff0000", description: "" })
  );
});

describe("issue metadata intent and capability truth", () => {
  it("records rapid milestone edits under one latest-intent key with the original actor", async () => {
    const a = command({
      kind: GitHubIssueMetadataCommandKind.SetMilestone,
      milestoneNumber: 2,
    });
    const b = command({
      kind: GitHubIssueMetadataCommandKind.SetMilestone,
      milestoneNumber: null,
    });
    expect(
      await githubIssueMetadataService.enqueueCommand(org, actor, a)
    ).toEqual({ ok: true, value: { accepted: true, requestId: "request" } });
    await githubIssueMetadataService.enqueueCommand(org, actor, b);
    expect(h.queue.enqueueLatest.mock.calls[0][1].operationKey).toBe(
      h.queue.enqueueLatest.mock.calls[1][1].operationKey
    );
    expect(h.queue.enqueueLatest.mock.calls[1][1]).toMatchObject({
      actorId: actor,
      payload: { command: b, base: 1 },
    });
  });
  it("rejects self relationships without queueing an invalid graph mutation", async () => {
    expect(
      await githubIssueMetadataService.enqueueCommand(
        org,
        actor,
        command({
          kind: GitHubIssueMetadataCommandKind.Parent,
          relatedArtifactId: artifactId,
          present: true,
        })
      )
    ).toEqual({ ok: false, error: Status.BadRequest });
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
  it("does not publish a related issue from another organization", async () => {
    h.db.gitHubIssueMirror.findFirst.mockImplementation(({ where }) => {
      if (where.artifactId !== relatedArtifactId) {
        return issue;
      }
      return !where.organizationId || where.organizationId === "other-org"
        ? related
        : null;
    });
    expect(
      await githubIssueMetadataService.enqueueCommand(
        org,
        actor,
        command({
          kind: GitHubIssueMetadataCommandKind.Related,
          relatedArtifactId,
          present: true,
        })
      )
    ).toEqual({ ok: false, error: Status.Forbidden });
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
  it("does not accept a related issue whose source access was lost", async () => {
    hideRelatedSourceAccess();
    expect(
      await githubIssueMetadataService.enqueueCommand(
        org,
        actor,
        command({
          kind: GitHubIssueMetadataCommandKind.Related,
          relatedArtifactId,
          present: true,
        })
      )
    ).toEqual({ ok: false, error: Status.Forbidden });
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
  it("does not publish to a related issue whose source access was lost", async () => {
    hideRelatedSourceAccess();
    await githubIssueMetadataService.execute(
      claim({
        kind: GitHubIssueMetadataCommandKind.Related,
        relatedArtifactId,
        present: true,
      })
    );
    expect(h.relationship).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: org }),
      GitHubSyncRequestReason.RelatedIssueUnavailable,
      300
    );
  });
  it("keeps unsupported provider operations disabled before the user edits them", async () => {
    h.capabilities.mockResolvedValue(
      success({ ...capabilities, mutations: [], canManageMetadata: false })
    );
    const result = await githubIssueMetadataService.readCapabilities(
      org,
      actor,
      artifactId
    );
    expect(result?.[GitHubIssueMetadataCommandKind.Related]).toMatchObject({
      canQueue: false,
    });
    expect(result?.[GitHubIssueMetadataCommandKind.SetMilestone]).toMatchObject(
      { canQueue: false }
    );
  });
  it("returns paged metadata choices from the selected repository using a user credential", async () => {
    expect(
      (
        await githubIssueMetadataService.readOptions(
          org,
          actor,
          artifactId,
          GitHubIssueMetadataOptionsLane.Labels,
          2
        )
      ).ok
    ).toBe(true);
    expect(h.options).toHaveBeenCalledWith(
      { originalUser: true },
      { owner: "closedloop-ai", repo: "closedloop-ai" },
      GitHubIssueMetadataOptionsLane.Labels,
      2
    );
  });
});

describe("shared milestone/type writes", () => {
  it("writes an explicit milestone clear rather than omitting null", async () => {
    h.updateIssue.mockResolvedValue(success({ ...source, milestone: null }));
    await githubIssueMetadataService.execute(
      claim(
        {
          kind: GitHubIssueMetadataCommandKind.SetMilestone,
          milestoneNumber: null,
        },
        { base: 1 }
      )
    );
    expect(h.updateIssue).toHaveBeenCalledWith(
      { originalUser: true },
      { owner: "closedloop-ai", repo: "closedloop-ai", issueNumber: 7711 },
      { milestone: null }
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not report a silently ignored type update as published", async () => {
    h.updateIssue.mockResolvedValue(success(source));
    await githubIssueMetadataService.execute(
      claim(
        { kind: GitHubIssueMetadataCommandKind.SetType, issueType: "Task" },
        { base: "Bug" }
      )
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProviderIgnoredMetadataUpdate,
      300
    );
  });
  it("skips metadata already applied during an ambiguous prior attempt", async () => {
    await githubIssueMetadataService.execute(
      claim(
        { kind: GitHubIssueMetadataCommandKind.SetType, issueType: "Bug" },
        { base: null }
      )
    );
    expect(h.updateIssue).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("retains concurrent GitHub edits as a resolvable conflict", async () => {
    h.readIssue.mockResolvedValue(
      success({ ...source, milestone: { number: 3 } })
    );
    await githubIssueMetadataService.execute(
      claim(
        {
          kind: GitHubIssueMetadataCommandKind.SetMilestone,
          milestoneNumber: 2,
        },
        { base: 1 }
      )
    );
    expect(h.updateIssue).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          conflict: { milestone: { local: 2, remote: 3 } },
        }),
      })
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("revalidates the queued actor and the provider permission before each write", async () => {
    h.db.user.findFirst.mockResolvedValue(null);
    await githubIssueMetadataService.execute(
      claim(
        {
          kind: GitHubIssueMetadataCommandKind.SetMilestone,
          milestoneNumber: 2,
        },
        { base: 1 }
      )
    );
    expect(h.credential).not.toHaveBeenCalled();
    expect(h.updateIssue).not.toHaveBeenCalled();
  });
  it("stops a superseded claim immediately before provider mutation", async () => {
    h.queue.refreshBeforeWrite.mockResolvedValue(false);
    await githubIssueMetadataService.execute(
      claim(
        {
          kind: GitHubIssueMetadataCommandKind.SetMilestone,
          milestoneNumber: 2,
        },
        { base: 1 }
      )
    );
    expect(h.updateIssue).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("preserves provider retry windows across process reloads", async () => {
    h.readIssue.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 123,
    });
    await githubIssueMetadataService.execute(
      claim(
        {
          kind: GitHubIssueMetadataCommandKind.SetMilestone,
          milestoneNumber: 2,
        },
        { base: 1 }
      )
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubProviderResultStatus.ProviderRateLimit,
      123
    );
  });
});

describe("stable, repository-scoped label definitions", () => {
  const edit = {
    kind: GitHubIssueMetadataCommandKind.UpdateLabel,
    labelId: label.id,
    definition: { name: "priority", color: "ff0000", description: "" },
  };
  it("updates the observed label ID in only its mapped repository", async () => {
    await githubIssueMetadataService.execute(
      claim(edit, {
        base: { name: "urgent", color: "b60205", description: "Urgent" },
      })
    );
    expect(h.updateLabel).toHaveBeenCalledWith(
      { originalUser: true },
      { owner: "closedloop-ai", repo: "closedloop-ai" },
      "urgent",
      edit.definition
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("pages by stable ID before writing a label definition", async () => {
    h.options.mockResolvedValue(success({ nodes: [], nextPage: 2 }));
    await githubIssueMetadataService.execute(claim(edit, { base: null }));
    expect(h.updateLabel).not.toHaveBeenCalled();
    expect(h.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: expect.objectContaining({ page: 2 }),
        }),
      })
    );
  });
  it("recognizes a renamed label after an ambiguous successful write", async () => {
    h.options.mockResolvedValue(
      success({ nodes: [{ ...label, ...edit.definition }] })
    );
    await githubIssueMetadataService.execute(
      claim(edit, {
        base: { name: "urgent", color: "b60205", description: "Urgent" },
      })
    );
    expect(h.updateLabel).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
});

describe("structural relationship publication", () => {
  it("uses the actual structural related-issue API with stable provider identities", async () => {
    await githubIssueMetadataService.execute(
      claim({
        kind: GitHubIssueMetadataCommandKind.Related,
        relatedArtifactId,
        present: true,
      })
    );
    expect(h.relationship).toHaveBeenCalledWith(
      { originalUser: true },
      {
        kind: GitHubIssueMetadataCommandKind.Related,
        issueId: "I1",
        relatedIssueId: "I2",
        present: true,
        operationKey: "operation",
      }
    );
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        payload: { artifactId, lane: GitHubIssueHierarchyLane.Related },
      })
    );
  });
  it("does not send another parent mutation when GitHub already has that parent", async () => {
    h.hierarchy.mockResolvedValue(
      success({ nodes: [{ id: "I2" }], pageInfo: done })
    );
    await githubIssueMetadataService.execute(
      claim({
        kind: GitHubIssueMetadataCommandKind.Parent,
        relatedArtifactId,
        present: true,
      })
    );
    expect(h.relationship).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("marks a duplicate using the supported close-reason update and real issue ID", async () => {
    await githubIssueMetadataService.execute(
      claim({
        kind: GitHubIssueMetadataCommandKind.Duplicate,
        relatedArtifactId,
        present: true,
      })
    );
    expect(h.hierarchy).toHaveBeenCalledWith(
      { originalUser: true },
      "I1",
      GitHubIssueHierarchyLane.DuplicateOf,
      undefined
    );
    expect(h.updateIssue).toHaveBeenCalledWith(
      { originalUser: true },
      expect.anything(),
      {
        state: "closed",
        stateReason: "duplicate",
        duplicateIssueId: 5_531_616_440,
      }
    );
  });
  it("does not settle after its publication generation was superseded", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    await githubIssueMetadataService.execute(
      claim({
        kind: GitHubIssueMetadataCommandKind.Parent,
        relatedArtifactId,
        present: true,
      })
    );
    expect(h.relationship).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("rebases a queued conflict onto the chosen GitHub value", async () => {
    const request = claim(
      { kind: GitHubIssueMetadataCommandKind.SetMilestone, milestoneNumber: 2 },
      { base: 1 }
    );
    h.db.gitHubSyncRequest.findMany.mockResolvedValue([request]);
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      conflict: { milestone: { local: 2, remote: 3 } },
    });
    await githubIssueMetadataService.resolveQueuedConflicts(
      org,
      actor,
      artifactId,
      { milestone: GitHubSyncConflictChoice.Github }
    );
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        payload: {
          command: command({
            kind: GitHubIssueMetadataCommandKind.SetMilestone,
            milestoneNumber: 3,
          }),
          base: 3,
        },
      })
    );
  });
});

function hideRelatedSourceAccess() {
  h.db.gitHubIssueMirror.findFirst.mockImplementation(
    ({ where }: { where: { artifactId: string; AND?: object[] } }) => {
      if (where.artifactId !== relatedArtifactId) {
        return Promise.resolve(issue);
      }
      const requiresAccess = (where.AND ?? []).some((clause) =>
        Object.hasOwn(clause, "sourceAccessLostAt")
      );
      return Promise.resolve(requiresAccess ? null : related);
    }
  );
}
