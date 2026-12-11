import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProjectSourceKind } from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubInstallationRepository: { findFirst: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn(), findFirst: vi.fn() },
  },
  client: vi.fn(),
  readProject: vi.fn(),
  readValues: vi.fn(),
  readSources: vi.fn(),
  importProject: vi.fn(),
  queue: { reschedule: vi.fn(), settle: vi.fn(), enqueueLatest: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/issue-projects", async (original) => ({
  ...(await original<object>()),
  readIssueProjectWithProviderResult: h.readProject,
  readIssueProjectItemFieldValuesWithProviderResult: h.readValues,
  readIssueProjectFieldSourcesWithProviderResult: h.readSources,
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.client,
}));
vi.mock("./project-import-service", () => ({
  githubProjectImportService: { import: h.importProject },
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { githubProjectReadService } from "./project-read-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "01900000-0000-7000-8000-000000000001";
const repo = "01900000-0000-7000-8000-000000000002";
const done: { hasNextPage: boolean; endCursor: string | null } = {
  hasNextPage: false,
  endCursor: null,
};
function project() {
  return {
    __typename: "ProjectV2",
    id: "P1",
    title: "Delivery",
    number: 1,
    url: "https://github.com/orgs/closedloop-ai/projects/1",
    closed: false,
    shortDescription: null,
    readme: "# Readme",
    updatedAt: "2026-12-04T00:00:00Z",
    owner: { id: "O1" },
    fields: {
      nodes: [
        {
          __typename: "ProjectV2Field",
          id: "F1",
          name: "Estimate",
          dataType: "NUMBER",
        },
      ],
      pageInfo: done,
    },
    items: {
      nodes: [
        {
          id: "ITEM1",
          type: "ISSUE",
          isArchived: false,
          content: { __typename: "Issue", id: "I1" },
        },
      ],
      pageInfo: done,
    },
  };
}
function claim(payload: object = {}) {
  return {
    id: "01900000-0000-7000-8000-000000000003",
    organizationId: org,
    kind: "project",
    subjectKey: repo,
    operationKey: "project:P1",
    actorId: null,
    attempts: 1,
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    claimGeneration: 3,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    payload: JSON.parse(
      JSON.stringify({ repositoryId: repo, projectId: "P1", ...payload })
    ),
  } satisfies GitHubSyncRequest;
}
function checkpoint() {
  return h.db.gitHubSyncRequest.updateMany.mock.calls.at(-1)?.[0].data.payload;
}
function success<T>(value: T) {
  return { status: GitHubProviderResultStatus.Success, value };
}

beforeEach(() => {
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: repo,
    installation: { installationId: 1 },
  });
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.client.mockResolvedValue(success({}));
  h.importProject.mockResolvedValue({ id: "mirror" });
});

describe("durable complete GitHub Project reads", () => {
  it("checkpoints top-level pages without importing a partial Project", async () => {
    const page = project();
    page.fields.pageInfo = { hasNextPage: true, endCursor: "F-next" };
    h.readProject.mockResolvedValue(success(page));
    await githubProjectReadService.execute(claim());
    expect(h.importProject).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(checkpoint()).toMatchObject({
      stage: "project",
      fieldsAfter: "F-next",
    });
    expect(h.db.gitHubSyncRequest.updateMany.mock.calls[0][0].where).toEqual({
      id: claim().id,
      organizationId: org,
      claimGeneration: 3,
    });
  });
  it("merges independent fields/items pages and moves to item values", async () => {
    const first = project();
    const next = project();
    next.fields.nodes = [
      {
        __typename: "ProjectV2Field",
        id: "F2",
        name: "Date",
        dataType: "DATE",
      },
    ];
    next.items.nodes = [];
    h.readProject.mockResolvedValue(success(next));
    await githubProjectReadService.execute(
      claim({ snapshot: first, fieldsAfter: "F-next" })
    );
    expect(
      checkpoint().snapshot.fields.nodes.map((f: { id: string }) => f.id)
    ).toEqual(["F1", "F2"]);
    expect(checkpoint().snapshot.items.nodes).toHaveLength(1);
    expect(checkpoint().stage).toBe("values");
  });
  it("restarts changed Project pagination instead of mixing revisions", async () => {
    const next = { ...project(), updatedAt: "2026-12-04T01:00:00Z" };
    h.readProject.mockResolvedValue(success(next));
    await githubProjectReadService.execute(
      claim({ snapshot: project(), fieldsAfter: "old" })
    );
    expect(checkpoint().snapshot).toBeUndefined();
    expect(checkpoint().fieldsAfter).toBeUndefined();
    expect(checkpoint().stage).toBe("project");
    expect(checkpoint().historical).toBeUndefined();
  });
  it("keeps the historical lane when restarting changed Project pagination", async () => {
    const next = { ...project(), updatedAt: "2026-12-04T01:00:00Z" };
    h.readProject.mockResolvedValue(success(next));
    await githubProjectReadService.execute(
      claim({ snapshot: project(), fieldsAfter: "old", historical: true })
    );
    expect(checkpoint().snapshot).toBeUndefined();
    expect(checkpoint().historical).toBe(true);
  });
  it("retains multi-page typed values before advancing an item", async () => {
    h.readValues.mockResolvedValue(
      success({
        nodes: [
          { __typename: "ProjectV2ItemFieldNumberValue", id: "V1", number: 0 },
        ],
        pageInfo: { hasNextPage: true, endCursor: "V-next" },
      })
    );
    await githubProjectReadService.execute(
      claim({ stage: "values", snapshot: project() })
    );
    expect(checkpoint()).toMatchObject({
      valuesAfter: "V-next",
      valuesItemIndex: 0,
      stage: "values",
      values: [[{ number: 0 }]],
    });
    expect(h.importProject).not.toHaveBeenCalled();
  });
  it("pages nested source values and preserves their initial nodes", async () => {
    const value = {
      __typename: "ProjectV2ItemFieldLabelValue",
      field: { id: "F-label", name: "Labels" },
      labels: {
        nodes: [{ id: "L1", name: "bug" }],
        pageInfo: { hasNextPage: true, endCursor: "labels-next" },
      },
    };
    h.readValues.mockResolvedValue(success({ nodes: [value], pageInfo: done }));
    await githubProjectReadService.execute(
      claim({ stage: "values", snapshot: project() })
    );
    const input = checkpoint();
    expect(input.stage).toBe("sources");
    expect(input.sources[0]).toMatchObject({
      kind: GitHubProjectSourceKind.Labels,
      fieldId: "F-label",
      after: "labels-next",
    });
    h.readSources.mockResolvedValue(
      success({
        nodes: [{ __typename: "Label", id: "L2", name: "urgent" }],
        pageInfo: done,
      })
    );
    await githubProjectReadService.execute(claim(input));
    expect(
      checkpoint().values[0][0].labels.nodes.map(
        (row: { id: string }) => row.id
      )
    ).toEqual(["L1", "L2"]);
    expect(checkpoint().stage).toBe("import");
  });
  it("rejects malformed nested continuations without marking the snapshot complete", async () => {
    h.readValues.mockResolvedValue(
      success({
        nodes: [
          {
            __typename: "ProjectV2ItemFieldLabelValue",
            field: { id: "F-label", name: "Labels" },
            labels: {
              nodes: [],
              pageInfo: { hasNextPage: true, endCursor: null },
            },
          },
        ],
        pageInfo: done,
      })
    );
    await githubProjectReadService.execute(
      claim({ stage: "values", snapshot: project() })
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.InvalidProjectSourceValue,
      300
    );
    expect(h.db.gitHubSyncRequest.updateMany).not.toHaveBeenCalled();
    expect(h.importProject).not.toHaveBeenCalled();
  });
  it("imports complete metadata plus all item values in the owning generation", async () => {
    await githubProjectReadService.execute(
      claim({
        stage: "import",
        snapshot: project(),
        values: [[{ __typename: "ProjectV2ItemFieldTextValue", text: "" }]],
      })
    );
    expect(h.importProject).toHaveBeenCalledWith(
      org,
      repo,
      expect.objectContaining({
        items: expect.objectContaining({
          nodes: [
            expect.objectContaining({
              fieldValues: {
                nodes: [
                  { __typename: "ProjectV2ItemFieldTextValue", text: "" },
                ],
                pageInfo: done,
              },
            }),
          ],
        }),
      })
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not fabricate a complete snapshot for an unfinished item", async () => {
    await githubProjectReadService.execute(
      claim({ stage: "import", snapshot: project() })
    );
    expect(h.importProject).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("does not let expired work apply or settle a successor snapshot", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    await githubProjectReadService.execute(
      claim({ stage: "import", snapshot: project(), values: [[]] })
    );
    expect(h.importProject).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("retains the full snapshot when team mapping needs an operator", async () => {
    h.importProject.mockResolvedValue(null);
    await githubProjectReadService.execute(
      claim({ stage: "import", snapshot: project(), values: [[]] })
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectTeamMappingRequired,
      300
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("preserves provider retry windows without clearing cursors", async () => {
    h.readValues.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 123,
    });
    await githubProjectReadService.execute(
      claim({ stage: "values", snapshot: project(), valuesAfter: "next" })
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubProviderResultStatus.ProviderRateLimit,
      123
    );
    expect(h.db.gitHubSyncRequest.updateMany).not.toHaveBeenCalled();
  });
  it("refuses unavailable or cross-org repository before provider access", async () => {
    h.readProject.mockResolvedValue(success(project()));
    h.db.gitHubInstallationRepository.findFirst.mockImplementation(
      ({ where }) =>
        !where.installation.organizationId ||
        where.installation.organizationId === "other-org"
          ? { installation: { installationId: 1 } }
          : null
    );
    await githubProjectReadService.execute(claim());
    expect(h.client).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.RepositoryUnavailable,
      300
    );
  });
});

it("uses complete initial field-value pages for 1000 Project items without 1000 extra provider reads", async () => {
  const snapshot = project();
  const items = Array.from({ length: 1000 }, (_, index) => ({
    ...snapshot.items.nodes[0],
    id: `ITEM${index}`,
    fieldValues: {
      nodes: [
        {
          __typename: "ProjectV2ItemFieldNumberValue",
          number: 0,
          field: { id: "F1" },
        },
      ],
      pageInfo: done,
    },
  }));
  await githubProjectReadService.execute(
    claim({
      stage: "values",
      snapshot: { ...snapshot, items: { nodes: items, pageInfo: done } },
    })
  );
  expect(h.readValues).not.toHaveBeenCalled();
  expect(checkpoint()).toMatchObject({
    stage: "import",
    valuesItemIndex: 1000,
  });
  expect(checkpoint().values).toHaveLength(1000);
});
