import { GitHubProjectCustomFieldType } from "@repo/api/src/types/github-issue-sync";
import type * as database from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  statusIds,
  statusRule,
} from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";

const state = vi.hoisted(() => ({
  reads: 0,
  projectReads: 0,
  removed: false,
  fields: [] as unknown[],
}));
vi.mock("./status-mapping-batch", () => ({
  githubIssueStatusMappingBatch: {},
}));
vi.mock("@/app/documents/artifact-activity-service", () => ({
  artifactActivityService: {},
}));
vi.mock("@/app/documents/document-row-lock", () => ({
  lockDocumentRows: vi.fn(),
}));
vi.mock("@repo/database", async (original) => {
  const actual = await original<typeof database>();
  const db = {
    gitHubInstallationRepository: {
      findMany: ({
        where,
      }: {
        where: { removedAt?: null; installation: { organizationId?: string } };
      }) => {
        state.reads++;
        if (
          (where.installation.organizationId !== undefined &&
            where.installation.organizationId !== statusIds.organization) ||
          (where.removedAt === null && state.removed)
        ) {
          return Promise.resolve([]);
        }
        return Promise.resolve([{ id: statusIds.repository }]);
      },
    },
    $queryRaw: () => {
      state.projectReads++;
      return Promise.resolve([
        { projectId: statusIds.project, fields: state.fields },
      ]);
    },
  };
  return {
    ...actual,
    withDb: Object.assign((fn: (db: unknown) => unknown) => fn(db), {
      tx: (fn: (db: unknown) => unknown) => fn(db),
    }),
  };
});

import { githubIssueStatusMappingService as service } from "./status-mapping-service";

beforeEach(() => {
  state.reads = 0;
  state.projectReads = 0;
  state.removed = false;
  state.fields = [
    {
      id: "field-status",
      dataType: GitHubProjectCustomFieldType.SingleSelect,
      options: [{ id: "ready" }, { id: "active" }, { id: "done" }],
    },
  ];
});
describe("admin status mapping validation", () => {
  it("accepts complete mappings against existing repository and Project field identities", async () => {
    expect(await service.validate(statusIds.organization, [statusRule()])).toBe(
      true
    );
    expect(state.reads).toBe(1);
    expect(state.projectReads).toBe(1);
  });
  it("cannot configure a repository installed in another organization", async () => {
    expect(
      await service.validate(statusIds.foreignOrganization, [statusRule()])
    ).toBe(false);
  });
  it("does not configure a repository removed from the installation", async () => {
    state.removed = true;
    expect(await service.validate(statusIds.organization, [statusRule()])).toBe(
      false
    );
  });
  it("requires a mapping for newly added source options", async () => {
    state.fields = [
      {
        id: "field-status",
        dataType: GitHubProjectCustomFieldType.SingleSelect,
        options: [
          { id: "ready" },
          { id: "active" },
          { id: "done" },
          { id: "paused" },
        ],
      },
    ];
    expect(await service.validate(statusIds.organization, [statusRule()])).toBe(
      false
    );
  });
  it("does not interpret text fields as single-select statuses", async () => {
    state.fields = [
      { id: "field-status", dataType: GitHubProjectCustomFieldType.Text },
    ];
    expect(await service.validate(statusIds.organization, [statusRule()])).toBe(
      false
    );
  });
  it("rejects structurally invalid mappings before database reads", async () => {
    expect(await service.validate(statusIds.organization, [{}])).toBe(false);
    expect(state.reads).toBe(0);
    expect(state.projectReads).toBe(0);
  });
});
