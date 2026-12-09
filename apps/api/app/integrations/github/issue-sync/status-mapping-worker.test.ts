import { IssueStatus } from "@repo/api/src/types/document";
import type * as database from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  statusIds,
  statusRule,
} from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";
import { GitHubSyncWorkKind } from "./work-kind";

const state = vi.hoisted(() => ({
  complete: true,
  fieldExists: true,
  claimed: true,
  changed: true,
  order: [] as string[],
  rows: [] as {
    artifactId: string;
    optionId: string;
    observedAt: Date;
    mappingRevision: string | null;
    previousStatus: string;
  }[],
  observe: vi.fn(),
  settle: vi.fn(),
  reschedule: vi.fn(),
  notify: vi.fn(),
  update: vi.fn(),
  unblock: vi.fn(),
  index: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("./project-field-items", () => ({
  lockClaim: () => {
    state.order.push("claim");
    return Promise.resolve(state.claimed);
  },
}));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: {
    settle: (...args: unknown[]) => state.settle(...args),
    reschedule: (...args: unknown[]) => state.reschedule(...args),
    enqueueLatestMany: (...args: unknown[]) => state.refresh(...args),
  },
}));
vi.mock("./status-mapping-service", () => ({
  githubIssueStatusMappingService: {
    revision: () => "current-revision",
    observeProjectOption: (...args: unknown[]) => {
      state.observe(...args);
      return Promise.resolve(state.changed);
    },
  },
}));
vi.mock("@/app/notifications/service/github-sync-events", () => ({
  githubSyncNotificationService: {
    activity: (...args: unknown[]) => state.notify(...args),
  },
}));
vi.mock("@/app/documents/document-service", () => ({
  documentService: { findByIdSimple: (id: string) => Promise.resolve({ id }) },
  indexDocumentProjection: (...args: unknown[]) => state.index(...args),
}));
vi.mock("@/app/documents/blocked-dependent-unblock-service", () => ({
  blockedDependentUnblockService: {
    resolveBlocksForChangedArtifacts: (...args: unknown[]) =>
      state.unblock(...args),
  },
}));
vi.mock("@repo/database", async (original) => {
  const actual = await original<typeof database>();
  const db = {
    gitHubProjectMirror: {
      findFirst: () => Promise.resolve({ nodeId: "project-node" }),
    },
    gitHubIssueSyncConfig: {
      findFirst: () => Promise.resolve({ statusMappings: [statusRule()] }),
    },
    gitHubIssueMirror: {
      updateMany: (...args: unknown[]) => {
        state.update(...args);
        return Promise.resolve({ count: 1 });
      },
    },
    gitHubSyncRequest: {
      updateMany: (...args: unknown[]) => {
        state.update(...args);
        return Promise.resolve({ count: 1 });
      },
    },
    $executeRaw: () => {
      state.order.push("project-lock");
      return Promise.resolve(1);
    },
    $queryRaw: (query: { strings: string[] }) =>
      Promise.resolve(
        query.strings.join("").includes("SELECT p.id,")
          ? [
              {
                id: "project-mirror",
                complete: state.complete,
                fieldExists: state.fieldExists,
              },
            ]
          : state.rows
      ),
  };
  return {
    ...actual,
    withDb: Object.assign((fn: (db: unknown) => unknown) => fn(db), {
      tx: async (fn: (db: unknown) => unknown) => {
        const result = await fn(db);
        state.order.push("commit");
        return result;
      },
    }),
  };
});

import { githubIssueStatusMappingWorker as worker } from "./status-mapping-worker";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const claim = {
  id: statusIds.mirror,
  organizationId: statusIds.organization,
  subjectKey: statusIds.repository,
  operationKey: "status-mapping",
  kind: GitHubSyncWorkKind.StatusMapping,
  actorId: null,
  payload: {
    repositoryId: statusIds.repository,
    projectId: statusIds.project,
    fieldId: "field-status",
  },
  attempts: 1,
  claimGeneration: 1,
  claimedAt: new Date(),
  nextAttemptAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
  lastError: null,
} satisfies database.GitHubSyncRequest;
beforeEach(() => {
  Object.assign(state, {
    complete: true,
    fieldExists: true,
    claimed: true,
    changed: true,
    order: [],
    rows: [
      {
        artifactId: statusIds.artifact,
        optionId: "active",
        observedAt: new Date("2026-12-01T00:00:00Z"),
        mappingRevision: "current-revision",
        previousStatus: IssueStatus.Todo,
      },
    ],
  });
  state.unblock.mockImplementation(() => {
    state.order.push("unblock");
    return Promise.resolve(undefined);
  });
});
describe("selected Project status worker", () => {
  it("takes the shared Project lock before its claim and runs native consequences after commit", async () => {
    await worker.execute(claim);
    expect(state.order).toEqual(["project-lock", "claim", "commit", "unblock"]);
    expect(state.unblock).toHaveBeenCalledWith({
      organizationId: statusIds.organization,
      changedArtifactIds: [statusIds.artifact],
    });
    expect(state.index).toHaveBeenCalledOnce();
    expect(state.notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        isInitialImport: false,
        payload: { snippet: "Todo → In progress" },
      })
    );
  });
  it("does not apply a stale claim", async () => {
    state.claimed = false;
    await worker.execute(claim);
    expect(state.observe).not.toHaveBeenCalled();
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("waits for all source pages before interpreting a missing option", async () => {
    state.complete = false;
    await worker.execute(claim);
    expect(state.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.StatusMappingSourcePending,
      30
    );
    expect(state.observe).not.toHaveBeenCalled();
  });
  it("marks a removed field unavailable and retries rather than guessing a status", async () => {
    state.fieldExists = false;
    await worker.execute(claim);
    expect(state.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.StatusMappingFieldUnavailable,
      300
    );
    expect(state.observe).not.toHaveBeenCalled();
    expect(state.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: statusIds.organization,
        }),
      })
    );
  });
  it("suppresses historical/configuration projections through the existing notification policy", async () => {
    state.rows[0]!.mappingRevision = null;
    await worker.execute(claim);
    expect(state.notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ isInitialImport: true })
    );
  });
  it("does not notify or unblock for an unchanged or conflicted projection", async () => {
    state.changed = false;
    await worker.execute(claim);
    expect(state.notify).not.toHaveBeenCalled();
    expect(state.unblock).not.toHaveBeenCalled();
    expect(state.index).not.toHaveBeenCalled();
  });
  it("checkpoints a four-row chunk instead of settling remaining work", async () => {
    state.rows = Array.from({ length: 4 }, (_, index) => ({
      ...state.rows[0]!,
      artifactId: `artifact-${index}`,
    }));
    await worker.execute(claim);
    expect(state.observe).toHaveBeenCalledTimes(4);
    expect(state.settle).not.toHaveBeenCalled();
    expect(state.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { claimedAt: null, nextAttemptAt: expect.any(Date) },
      })
    );
  });
});
