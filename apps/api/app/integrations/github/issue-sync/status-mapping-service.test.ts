import { IssueStatus } from "@repo/api/src/types/document";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import type * as database from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  statusIds,
  statusMirror,
  statusRule,
} from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";

const state = vi.hoisted(() => ({
  mirror: undefined as ReturnType<typeof statusMirror> | undefined,
  writes: [] as { kind: string; data: unknown }[],
  order: [] as string[],
}));
vi.mock("@/app/documents/artifact-activity-service", () => ({
  artifactActivityService: { recordActivityEvent: vi.fn() },
}));
vi.mock("./status-mapping-batch", () => ({
  githubIssueStatusMappingBatch: {
    resolve: vi.fn(),
    enqueue: vi.fn(),
    enqueueResolved: vi.fn(),
  },
}));
vi.mock("@/app/documents/document-row-lock", () => ({
  lockDocumentRows: () => {
    state.order.push("artifact");
    return Promise.resolve([{ id: "locked" }]);
  },
}));
vi.mock("@repo/database", async (original) => {
  const actual = await original<typeof database>();
  const findMirror = ({ where }: { where: Record<string, unknown> }) => {
    const row = state.mirror;
    if (
      !row ||
      (where.organizationId !== undefined &&
        where.organizationId !== row.organizationId) ||
      (where.artifactId !== undefined && where.artifactId !== row.artifactId)
    ) {
      return Promise.resolve(null);
    }
    const clauses = (where.AND ?? []) as {
      sourceAccessLostAt?: null;
      repository?: { removedAt?: null; installation?: { status?: string } };
    }[];
    for (const clause of clauses) {
      if (
        clause.sourceAccessLostAt !== undefined &&
        row.sourceAccessLostAt !== clause.sourceAccessLostAt
      ) {
        return Promise.resolve(null);
      }
      if (
        clause.repository?.installation?.status !== undefined &&
        row.repository.installation.status !==
          clause.repository.installation.status
      ) {
        return Promise.resolve(null);
      }
    }
    return Promise.resolve(row);
  };
  const db = {
    gitHubIssueMirror: {
      findFirst: findMirror,
      updateMany: ({ data }: { data: unknown }) => {
        state.writes.push({ kind: "mirror", data });
        return Promise.resolve({ count: 1 });
      },
    },
    artifact: {
      updateMany: ({ data }: { data: unknown }) => {
        state.writes.push({ kind: "artifact", data });
        return Promise.resolve({ count: 1 });
      },
    },
    $queryRaw: () => {
      state.order.push("mirror");
      return Promise.resolve([]);
    },
  };
  const withDb = Object.assign((fn: (db: unknown) => unknown) => fn(db), {
    tx: (fn: (db: unknown) => unknown) => fn(db),
  });
  return { ...actual, withDb };
});

import { githubIssueStatusMappingService as service } from "./status-mapping-service";

const input = {
  organizationId: statusIds.organization,
  projectId: statusIds.project,
  fieldId: "field-status",
  artifactId: statusIds.artifact,
  optionId: "active",
};
beforeEach(() => {
  state.mirror = statusMirror();
  state.writes = [];
  state.order = [];
});
describe("selected Project status projection", () => {
  it("projects the chosen option through the native ISS while taking the native row lock first", async () => {
    expect(await service.observeProjectOption(input)).toBe(true);
    expect(state.writes.find((row) => row.kind === "artifact")?.data).toEqual({
      status: IssueStatus.InProgress,
    });
    expect(state.order).toEqual(["artifact", "mirror"]);
    expect(
      state.writes.find((row) => row.kind === "mirror")?.data
    ).not.toMatchObject({ state: GitHubIssueSyncState.Conflict });
  });
  it("does not allow another Project to fight the chosen authority", async () => {
    expect(
      await service.observeProjectOption({
        ...input,
        projectId: "00000000-0000-4000-8000-000000000008",
      })
    ).toBe(false);
    expect(state.writes).toEqual([]);
  });
  it("cannot project a different organization's source", async () => {
    expect(
      await service.observeProjectOption({
        ...input,
        organizationId: statusIds.foreignOrganization,
      })
    ).toBe(false);
    expect(state.writes).toEqual([]);
  });
  it("retains both sides of a concurrent local status edit", async () => {
    const row = statusMirror();
    row.artifact.status = IssueStatus.Blocked;
    state.mirror = row;
    expect(await service.observeProjectOption(input)).toBe(false);
    expect(state.writes.some((write) => write.kind === "artifact")).toBe(false);
    expect(
      state.writes.find((write) => write.kind === "mirror")?.data
    ).toMatchObject({
      state: GitHubIssueSyncState.Conflict,
      conflict: {
        status: { local: IssueStatus.Blocked, remote: IssueStatus.InProgress },
      },
    });
  });
  it("marks an unknown option unavailable without pretending it completed work", async () => {
    expect(
      await service.observeProjectOption({
        ...input,
        optionId: "future-option",
      })
    ).toBe(false);
    expect(state.writes.some((write) => write.kind === "artifact")).toBe(false);
    expect(state.writes[0]?.data).toMatchObject({
      state: GitHubIssueSyncState.Unavailable,
    });
  });
  it("does not reopen a closed issue just because its Project field lags", async () => {
    const row = statusMirror();
    row.source.state = "closed";
    row.artifact.status = IssueStatus.Done;
    row.confirmed.status = IssueStatus.Done;
    state.mirror = row;
    expect(await service.observeProjectOption(input)).toBe(false);
    expect(state.writes.some((write) => write.kind === "artifact")).toBe(false);
  });
  it("uses an unchanged source baseline without querying every Project on an issue webhook", () => {
    const rule = statusRule();
    expect(
      service.determineSource({
        source: { state: "open", status: "In progress" },
        previous: { state: "open", status: "In progress" },
        prior: IssueStatus.Blocked,
        repositoryId: rule.repositoryId,
        mappings: [rule],
        baseline: {
          projectId: rule.projectId,
          fieldId: rule.fieldId,
          optionId: "active",
          status: IssueStatus.InProgress,
        },
      }).status
    ).toBe(IssueStatus.Blocked);
  });
  it("keeps an explicit reopening until that Project option actually changes", () => {
    const rule = statusRule();
    const base = {
      projectId: rule.projectId,
      fieldId: rule.fieldId,
      optionId: "done",
      status: IssueStatus.Done,
    };
    const reopened = service.determineSource({
      source: { state: "open" },
      previous: { state: "closed" },
      prior: IssueStatus.Done,
      repositoryId: rule.repositoryId,
      mappings: [rule],
      baseline: base,
    });
    expect(reopened.status).toBe(IssueStatus.Backlog);
    expect(reopened.baseline).toMatchObject({ ignoredWhileOpen: true });
    expect(
      service.determineSource({
        source: { state: "open" },
        previous: { state: "open" },
        prior: IssueStatus.Backlog,
        repositoryId: rule.repositoryId,
        mappings: [rule],
        baseline: reopened.baseline,
      }).status
    ).toBe(IssueStatus.Backlog);
  });
});
