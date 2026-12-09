import type { GitHubSyncRequest } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const state = { inTx: false, events: [] as string[] };
  const record =
    <T>(name: string, value: T) =>
    () => {
      state.events.push(`${name}:${state.inTx ? "tx" : "bare"}`);
      return value;
    };
  return {
    state,
    record,
    db: {
      gitHubIssueSyncConfig: { findFirst: vi.fn() },
      artifact: { findFirst: vi.fn() },
      gitHubIssueMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
      gitHubProjectMirror: { findFirst: vi.fn() },
      gitHubSyncRequest: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
      $executeRaw: vi.fn(),
    },
    queue: { enqueueLatest: vi.fn(), reschedule: vi.fn(), settle: vi.fn() },
    mutation: { enqueueCommand: vi.fn() },
  };
});
vi.mock("@repo/database", () => ({
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: async (fn: (db: typeof h.db) => Promise<unknown>) => {
      h.state.inTx = true;
      try {
        return await fn(h.db);
      } finally {
        h.state.inTx = false;
      }
    },
  }),
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("./project-mutation-service", () => ({
  githubProjectMutationService: h.mutation,
}));

import { githubNativeProjectMembershipService } from "./native-project-membership-service";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001";
const actor = "01900000-0000-7000-8000-000000000002";
const artifactId = "01900000-0000-7000-8000-000000000003";
const projectId = "01900000-0000-7000-8000-000000000004";
const mirrorId = "01900000-0000-7000-8000-000000000005";
const FOR_UPDATE = /FROM github_issue_mirrors .*FOR UPDATE/;

function lockSql() {
  return h.db.$executeRaw.mock.calls.map(([strings]) =>
    (strings as TemplateStringsArray).join("?")
  );
}
function claim(): GitHubSyncRequest {
  return {
    id: "job",
    organizationId: org,
    kind: GitHubSyncWorkKind.NativeProjectMembership,
    subjectKey: `native-project:${artifactId}`,
    operationKey: `native-project:${artifactId}`,
    actorId: actor,
    attempts: 0,
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    claimGeneration: 1,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    payload: { artifactId },
  };
}

beforeEach(() => {
  h.state.inTx = false;
  h.state.events = [];
  h.db.$executeRaw.mockImplementation(h.record("lock", 1));
  h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue({ enabled: true });
  h.db.artifact.findFirst.mockResolvedValue({ projectId });
  h.db.gitHubSyncRequest.findMany.mockResolvedValue([]);
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue({ projectId });
  h.db.gitHubIssueMirror.updateMany.mockImplementation(
    h.record("write", { count: 1 })
  );
});

describe("native Project membership confirmed baseline writes", () => {
  it("locks the mirror row before reading and rewriting confirmed on enqueue", async () => {
    h.db.gitHubIssueMirror.findFirst.mockImplementation(
      h.record("read", {
        id: mirrorId,
        confirmed: { title: "Concurrent title" },
      })
    );
    await githubNativeProjectMembershipService.enqueue(org, actor, artifactId);
    expect(h.state.events).toEqual(["lock:tx", "read:tx", "write:tx"]);
    expect(lockSql()[0]).toMatch(FOR_UPDATE);
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith({
      where: { id: mirrorId, organizationId: org },
      data: {
        confirmed: {
          title: "Concurrent title",
          nativeProjectIntentId: projectId,
        },
      },
    });
  });
  it("locks the mirror row before fencing the claim and clearing the intent on execute", async () => {
    h.db.gitHubSyncRequest.updateMany.mockImplementation(
      h.record("fence", { count: 1 })
    );
    h.db.gitHubIssueMirror.findFirst
      .mockResolvedValueOnce({
        id: mirrorId,
        confirmed: { nativeManagedProjectId: projectId },
        artifact: { projectId },
        projects: [{ projectId }],
      })
      .mockImplementationOnce(
        h.record("read", {
          confirmed: {
            title: "Concurrent title",
            nativeProjectIntentId: projectId,
          },
        })
      );
    await githubNativeProjectMembershipService.execute(claim());
    expect(h.state.events).toEqual([
      "lock:tx",
      "fence:tx",
      "read:tx",
      "write:tx",
    ]);
    expect(lockSql()[0]).toMatch(FOR_UPDATE);
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith({
      where: { id: mirrorId, organizationId: org },
      data: {
        confirmed: { title: "Concurrent title", nativeProjectId: projectId },
      },
    });
    expect(h.queue.settle).toHaveBeenCalled();
  });
});
