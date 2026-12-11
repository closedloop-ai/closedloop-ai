import {
  GitHubIssueSyncState,
  type GitHubProjectCommand,
  GitHubProjectCommandKind,
  GitHubSyncConflictChoice,
} from "@repo/api/src/types/github-issue-sync";
import type { GitHubSyncRequest } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    gitHubProjectMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubSyncRequest: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
  observe: vi.fn(),
  queue: { reschedule: vi.fn(), enqueueLatest: vi.fn() },
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: (fn: (db: typeof h.db) => unknown) => fn(h.db),
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("./project-publication-receipts", () => ({
  withOwnedClaim: (_claim: unknown, fn: () => Promise<unknown>) => fn(),
  enqueueProjectPublicationObservation: h.observe,
}));

import type { GitHubProjectPublicationMirror } from "./project-publication-receipts";
import {
  projectValueWriteDecision,
  readProjectValueBaseline,
  resolveProjectValuePublicationConflicts,
} from "./project-value-publication-conflicts";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001";
const projectId = "01900000-0000-7000-8000-000000000002";
const actor = "01900000-0000-7000-8000-000000000003";
const command = {
  kind: GitHubProjectCommandKind.SetFieldValue,
  projectId,
  itemId: "ITEM",
  fieldId: "F",
  value: { number: 2 },
} satisfies GitHubProjectCommand;
const mirror: GitHubProjectPublicationMirror = {
  id: "01900000-0000-7000-8000-000000000004",
  organizationId: org,
  projectId,
  nodeId: "P",
  ownerId: "O",
  installationId: null,
  host: "github.com",
  url: "https://github.com/orgs/o/projects/1",
  state: GitHubIssueSyncState.Pending,
  confirmed: {},
  conflict: null,
  observedAt: new Date(),
};
const claim: GitHubSyncRequest = {
  id: "01900000-0000-7000-8000-000000000005",
  organizationId: org,
  actorId: actor,
  operationKey: "value",
  subjectKey: `project:${projectId}`,
  kind: GitHubSyncWorkKind.PublishProject,
  claimGeneration: 1,
  claimedAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
  nextAttemptAt: new Date(),
  attempts: 0,
  lastError: null,
  payload: { command },
};
beforeEach(() => {
  vi.clearAllMocks();
  h.db.$queryRaw.mockResolvedValue([
    {
      mapped: true,
      mappedValue: { number: 1 },
      sourceValue: null,
      statusBase: null,
    },
  ]);
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
    conflict: { name: { local: "a", remote: "b" } },
  });
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubSyncRequest.findMany.mockResolvedValue([]);
});
describe("Project value publication three-way guard", () => {
  it("permits an independent local change only while the provider matches its enqueue-time baseline", async () => {
    expect(
      await projectValueWriteDecision(
        claim,
        command,
        mirror,
        { number: 1 },
        { number: 1 }
      )
    ).toBe(true);
    expect(h.db.gitHubProjectMirror.updateMany).not.toHaveBeenCalled();
  });
  it("retains both competing values and unrelated conflicts without overwriting GitHub", async () => {
    expect(
      await projectValueWriteDecision(
        claim,
        command,
        mirror,
        { number: 3 },
        { number: 1 },
        {
          __typename: "ProjectV2ItemFieldNumberValue",
          number: 3,
          field: { id: "F" },
        }
      )
    ).toBeNull();
    expect(h.db.gitHubProjectMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          state: GitHubIssueSyncState.Conflict,
          conflict: {
            name: { local: "a", remote: "b" },
            "customField:F:ITEM": {
              local: { number: 2 },
              remote: { number: 3 },
            },
          },
        },
      })
    );
    expect(h.observe).toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.FieldConflict,
      300
    );
  });
  it("accepts an independent remote edit when the local value never changed", async () => {
    expect(
      await projectValueWriteDecision(
        claim,
        { ...command, value: { number: 1 } },
        mirror,
        { number: 3 },
        { number: 1 }
      )
    ).toBe(false);
    expect(h.db.gitHubProjectMirror.updateMany).not.toHaveBeenCalled();
  });
  it("treats clear separately from zero and empty text", async () => {
    expect(
      await projectValueWriteDecision(
        claim,
        { ...command, value: { text: "" } },
        mirror,
        null,
        null
      )
    ).toBe(true);
    expect(
      await projectValueWriteDecision(
        claim,
        {
          kind: GitHubProjectCommandKind.ClearFieldValue,
          projectId,
          itemId: "ITEM",
          fieldId: "F",
        },
        mirror,
        { number: 0 },
        { number: 0 }
      )
    ).toBe(true);
  });
  it("does not invent a baseline for a missing source snapshot", async () => {
    h.db.$queryRaw.mockResolvedValue([]);
    expect(
      await projectValueWriteDecision(
        claim,
        command,
        mirror,
        { number: 3 },
        undefined
      )
    ).toBeNull();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.ProjectFieldBaselinePending,
      30
    );
  });
  it("uses the mapped confirmed value before an unmerged newer source cache", async () => {
    h.db.$queryRaw.mockResolvedValue([
      {
        mapped: true,
        mappedValue: { number: 1 },
        sourceValue: { __typename: "ProjectV2ItemFieldNumberValue", number: 3 },
        statusBase: null,
      },
    ]);
    expect(await readProjectValueBaseline(org, command)).toEqual({ number: 1 });
  });
  it("uses the selected ISS status baseline for a status-driven Project write", async () => {
    h.db.$queryRaw.mockResolvedValue([
      {
        mapped: true,
        mappedValue: { singleSelectOptionId: "REMOTE" },
        sourceValue: null,
        statusBase: { projectId, fieldId: "F", optionId: "BASE" },
      },
    ]);
    expect(await readProjectValueBaseline(org, command, actor)).toEqual({
      singleSelectOptionId: "BASE",
    });
  });
});
describe("queued Project value conflict resolution", () => {
  const key = "customField:F:ITEM";
  const pair = { [key]: { local: { number: 2 }, remote: { number: 3 } } };
  function pending(value = 2) {
    h.db.gitHubSyncRequest.findMany.mockResolvedValue([
      {
        id: claim.id,
        claimGeneration: 1,
        payload: {
          command: { ...command, value: { number: value } },
          desired: {},
          base: {},
        },
      },
    ]);
  }
  it("rebases Local against the observed provider value with the explicit resolver actor", async () => {
    pending();
    expect(
      await resolveProjectValuePublicationConflicts(
        org,
        projectId,
        actor,
        { [key]: GitHubSyncConflictChoice.Local },
        pair
      )
    ).toBe(true);
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        payload: expect.objectContaining({
          baseValue: { number: 3 },
          progress: {},
        }),
      })
    );
  });
  it("removes only the exact obsolete original intent for a GitHub choice", async () => {
    pending();
    expect(
      await resolveProjectValuePublicationConflicts(
        org,
        projectId,
        actor,
        { [key]: GitHubSyncConflictChoice.Github },
        pair
      )
    ).toBe(true);
    expect(h.db.gitHubSyncRequest.deleteMany).toHaveBeenCalledWith({
      where: { id: claim.id, organizationId: org, claimGeneration: 1 },
    });
  });
  it("rejects a stale choice before deleting or rebasing a newer queued local edit", async () => {
    pending(4);
    expect(
      await resolveProjectValuePublicationConflicts(
        org,
        projectId,
        actor,
        { [key]: GitHubSyncConflictChoice.Github },
        pair
      )
    ).toBe(false);
    expect(h.db.gitHubSyncRequest.deleteMany).not.toHaveBeenCalled();
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
});
