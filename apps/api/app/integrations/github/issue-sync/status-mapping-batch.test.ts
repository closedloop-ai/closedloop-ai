import { IssueStatus } from "@repo/api/src/types/document";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { Status } from "@repo/api/src/types/result";
import type * as database from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  statusIds,
  statusRule,
} from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";

const state = vi.hoisted(() => ({
  enabled: true,
  complete: true,
  member: true,
  owner: true,
  actor: true,
  mirrors: [] as { artifactId: string; repositoryId: string }[],
  reads: [] as string[],
  queued: vi.fn(),
  updates: vi.fn(),
}));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: {
    enqueueLatestMany: (...args: unknown[]) => state.queued(...args),
  },
}));
vi.mock("./project-mutation-service", () => ({
  commandOperationKey: (command: { itemId: string }) =>
    `status:${command.itemId}`,
  nativeProjectFields: (project: unknown) => project,
}));
vi.mock("@repo/database", async (original) => {
  const actual = await original<typeof database>();
  const db = {
    gitHubIssueSyncConfig: {
      findFirst: () => {
        state.reads.push("config");
        return Promise.resolve(
          state.enabled ? { statusMappings: [statusRule()] } : null
        );
      },
    },
    gitHubIssueMirror: {
      findMany: ({ where }: { where: { artifactId: { in: string[] } } }) => {
        state.reads.push("issues");
        return Promise.resolve(
          state.mirrors
            .filter((mirror) => where.artifactId.in.includes(mirror.artifactId))
            .map((mirror) => ({
              ...mirror,
              projectsComplete: state.complete,
              projects: state.member ? [{ projectId: statusIds.project }] : [],
            }))
        );
      },
    },
    gitHubProjectMirror: {
      findMany: () => {
        state.reads.push("projects");
        return Promise.resolve([
          {
            projectId: statusIds.project,
            confirmed: {},
            observedAt: new Date("2026-12-01T00:00:00Z"),
            project: {
              name: "Fixture",
              description: "",
              status: ProjectStatus.InProgress,
            },
          },
        ]);
      },
      updateMany: (...args: unknown[]) => {
        state.updates(...args);
        return Promise.resolve({ count: 1 });
      },
    },
    user: {
      findFirst: ({
        where,
      }: {
        where: { id: string; organizationId: string; active: boolean };
      }) =>
        Promise.resolve(
          state.actor &&
            where.organizationId === statusIds.organization &&
            where.active
            ? { id: where.id }
            : null
        ),
    },
    $queryRaw: () => {
      state.reads.push("ownership");
      return Promise.resolve(
        state.owner
          ? state.mirrors.map((mirror) => ({
              projectId: statusIds.project,
              fieldId: "field-status",
              itemId: `item-${mirror.artifactId}`,
              artifactId: mirror.artifactId,
            }))
          : []
      );
    },
  };
  return {
    ...actual,
    withDb: Object.assign((fn: (db: unknown) => unknown) => fn(db), {
      tx: (fn: (db: unknown) => unknown) => fn(db),
    }),
  };
});

import { githubIssueStatusMappingBatch as batch } from "./status-mapping-batch";

beforeEach(() => {
  Object.assign(state, {
    enabled: true,
    complete: true,
    member: true,
    owner: true,
    actor: true,
    mirrors: [
      { artifactId: statusIds.artifact, repositoryId: statusIds.repository },
    ],
    reads: [],
  });
  state.queued.mockResolvedValue(undefined);
  state.updates.mockClear();
});
describe("native status batch publication", () => {
  it("does no work for an empty batch", async () => {
    expect(
      (await batch.resolve(statusIds.organization, [], IssueStatus.Done))
        .targets
    ).toEqual([]);
    expect(state.reads).toEqual([]);
  });
  it("leaves disabled sync on the existing native status path", async () => {
    state.enabled = false;
    expect(
      (
        await batch.resolve(
          statusIds.organization,
          [statusIds.artifact],
          IssueStatus.Done
        )
      ).targets
    ).toEqual([]);
    expect(state.reads).toEqual(["config"]);
  });
  it("rejects an unsupported mapping before queuing or marking any Project pending", async () => {
    const result = await batch.enqueue(
      statusIds.organization,
      [statusIds.artifact],
      statusIds.user,
      IssueStatus.Blocked
    );
    expect(result.ok).toBe(false);
    expect(state.queued).not.toHaveBeenCalled();
    expect(state.updates).not.toHaveBeenCalled();
  });
  it("reports incomplete membership separately rather than treating it as projectless", async () => {
    state.complete = false;
    const result = await batch.resolve(
      statusIds.organization,
      [statusIds.artifact],
      IssueStatus.Done
    );
    expect(result.failures.get(statusIds.artifact)).toBe(Status.Conflict);
    expect(result.writableStatuses.get(statusIds.artifact)).toEqual([]);
  });
  it("uses the native fallback for issues outside the chosen Project", async () => {
    state.member = false;
    const result = await batch.resolve(
      statusIds.organization,
      [statusIds.artifact],
      IssueStatus.Done
    );
    expect(result.targets).toEqual([]);
    expect(result.failures.size).toBe(0);
    expect(state.reads).toEqual(["config", "issues"]);
  });
  it("does not publish when the selected source field no longer owns the item", async () => {
    state.owner = false;
    const result = await batch.resolve(
      statusIds.organization,
      [statusIds.artifact],
      IssueStatus.Done
    );
    expect(result.failures.get(statusIds.artifact)).toBe(Status.Conflict);
    expect(result.targets).toEqual([]);
  });
  it("batches 501 issues into two bounded issue/ownership reads and one Project read", async () => {
    state.mirrors = Array.from({ length: 501 }, (_, index) => ({
      artifactId: `artifact-${index}`,
      repositoryId: statusIds.repository,
    }));
    const result = await batch.resolve(
      statusIds.organization,
      state.mirrors.map((mirror) => mirror.artifactId),
      IssueStatus.Done
    );
    expect(result.targets).toHaveLength(501);
    expect(state.reads.filter((read) => read === "issues")).toHaveLength(2);
    expect(state.reads.filter((read) => read === "ownership")).toHaveLength(2);
    expect(state.reads.filter((read) => read === "projects")).toHaveLength(1);
  });
  it("records the original active actor and retains unrelated Project conflicts", async () => {
    expect(
      (
        await batch.enqueue(
          statusIds.organization,
          [statusIds.artifact],
          statusIds.user,
          IssueStatus.Done
        )
      ).ok
    ).toBe(true);
    expect(state.queued).toHaveBeenCalledWith(statusIds.organization, [
      expect.objectContaining({
        actorId: statusIds.user,
        payload: expect.objectContaining({
          command: expect.objectContaining({
            value: { singleSelectOptionId: "done" },
          }),
        }),
      }),
    ]);
    expect(state.updates).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: statusIds.organization,
          state: { not: GitHubIssueSyncState.Conflict },
        }),
      })
    );
  });
  it("does not queue a write for a missing or inactive original actor", async () => {
    state.actor = false;
    expect(
      (
        await batch.enqueue(
          statusIds.organization,
          [statusIds.artifact],
          statusIds.user,
          IssueStatus.Done
        )
      ).ok
    ).toBe(false);
    expect(state.queued).not.toHaveBeenCalled();
  });
});
