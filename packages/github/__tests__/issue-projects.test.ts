import { Octokit } from "@octokit/rest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addIssueProjectItemWithProviderResult,
  clearIssueProjectFieldValueWithProviderResult,
  createIssueProjectFieldWithProviderResult,
  createIssueProjectWithProviderResult,
  deleteIssueProjectFieldWithProviderResult,
  GitHubProjectSourceKind,
  listOwnerIssueProjectsWithProviderResult,
  listRepositoryIssueProjectsWithProviderResult,
  projectItemFieldValueForPublication,
  readGitHubProjectWebhook,
  readIssueProjectCommandTargetsWithProviderResult,
  readIssueProjectFieldSourcesWithProviderResult,
  readIssueProjectFieldsWithProviderResult,
  readIssueProjectItemFieldValuesWithProviderResult,
  readIssueProjectWithProviderResult,
  removeIssueProjectItemWithProviderResult,
  setIssueProjectFieldValueWithProviderResult,
  updateIssueProjectFieldWithProviderResult,
  updateIssueProjectWithProviderResult,
} from "../issue-projects";
import { GitHubProviderResultStatus } from "../provider-result";

const octokit = new Octokit();
const graphql = vi.spyOn(octokit, "graphql");

beforeEach(() => {
  graphql.mockReset();
});

describe("GitHub Project source reads", () => {
  it.each([
    { updatedAt: "not-a-date" },
    { updatedAt: "2026-02-30T00:00:00Z" },
    { updatedAt: "2026-12-03" },
    { url: "not-a-url" },
  ])("rejects malformed Project persistence metadata %j", async (metadata) => {
    graphql.mockResolvedValue({
      repository: { projectsV2: page([{ ...project("P1"), ...metadata }]) },
    });
    expect(
      await listRepositoryIssueProjectsWithProviderResult(
        octokit,
        "acme",
        "repo"
      )
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
  });

  it.each([
    { createdAt: "yesterday" },
    { updatedAt: "2026-13-03T00:00:00Z" },
    { content: { __typename: "Issue", id: "issue1", url: "broken" } },
  ])("rejects malformed item persistence metadata %j", async (metadata) => {
    graphql.mockResolvedValue({
      node: {
        ...project("P1"),
        fields: page([]),
        items: page([
          {
            id: "item1",
            type: "ISSUE",
            isArchived: false,
            content: null,
            ...metadata,
          },
        ]),
      },
    });
    expect(await readIssueProjectWithProviderResult(octokit, "P1")).toEqual({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });
  });

  it("rejects malformed nested source URLs while retaining valid source timestamps", async () => {
    graphql
      .mockResolvedValueOnce({
        node: {
          id: "item1",
          fieldValues: page([
            {
              __typename: "ProjectV2ItemFieldRepositoryValue",
              repository: { id: "repo1", url: "broken" },
            },
          ]),
        },
      })
      .mockResolvedValueOnce({
        node: {
          id: "item1",
          fieldValues: page([
            {
              __typename: "ProjectV2ItemFieldTextValue",
              id: "value1",
              text: "Done",
              updatedAt: "2026-12-03T00:00:00Z",
            },
          ]),
        },
      });
    expect(
      await readIssueProjectItemFieldValuesWithProviderResult(octokit, "item1")
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
    expect(
      await readIssueProjectItemFieldValuesWithProviderResult(octokit, "item1")
    ).toEqual(
      success(
        page([
          {
            __typename: "ProjectV2ItemFieldTextValue",
            id: "value1",
            text: "Done",
            updatedAt: "2026-12-03T00:00:00Z",
          },
        ])
      )
    );
  });

  it("bounds integral page sizes to GitHub's supported connection range", async () => {
    graphql.mockResolvedValue({ repository: { projectsV2: page([]) } });
    await listRepositoryIssueProjectsWithProviderResult(
      octokit,
      "acme",
      "repo",
      { pageSize: 0 }
    );
    await listRepositoryIssueProjectsWithProviderResult(
      octokit,
      "acme",
      "repo",
      { pageSize: 101 }
    );
    expect(graphql.mock.calls.map((call) => call[1])).toEqual([
      { owner: "acme", repo: "repo", first: 1, after: undefined },
      { owner: "acme", repo: "repo", first: 100, after: undefined },
    ]);
  });

  it("resumes a nested read-only source connection and verifies its stable field ID", async () => {
    const input = {
      itemId: "item1",
      fieldId: "labels1",
      fieldName: "Labels",
      kind: GitHubProjectSourceKind.Labels,
    };
    graphql
      .mockResolvedValueOnce({
        node: {
          fieldValueByName: {
            field: { id: "labels1" },
            sources: page([{ __typename: "Label", id: "label2", name: "bug" }]),
          },
        },
      })
      .mockResolvedValueOnce({
        node: {
          fieldValueByName: {
            field: { id: "different-field" },
            sources: page([]),
          },
        },
      });
    expect(
      await readIssueProjectFieldSourcesWithProviderResult(octokit, input, {
        after: "labels2",
      })
    ).toEqual(
      success(page([{ __typename: "Label", id: "label2", name: "bug" }]))
    );
    expect(graphql.mock.calls[0]?.[1]).toEqual({
      itemId: "item1",
      fieldName: "Labels",
      first: 100,
      after: "labels2",
    });
    expect(
      await readIssueProjectFieldSourcesWithProviderResult(octokit, input)
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
  });

  it.each([1.5, Number.POSITIVE_INFINITY, Number.NaN])(
    "rejects invalid page size %s through the provider result",
    async (pageSize) => {
      expect(
        await listRepositoryIssueProjectsWithProviderResult(
          octokit,
          "acme",
          "repo",
          { pageSize }
        )
      ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
      expect(graphql).not.toHaveBeenCalled();
    }
  );

  it("continues repository discovery past the first page without claiming completeness", async () => {
    graphql
      .mockResolvedValueOnce({
        repository: { projectsV2: page([project("P1")], "next") },
      })
      .mockResolvedValueOnce({
        repository: { projectsV2: page([project("P2")]) },
      });
    const first = await listRepositoryIssueProjectsWithProviderResult(
      octokit,
      "acme",
      "repo"
    );
    expect(first).toEqual(success(page([project("P1")], "next")));
    const second = await listRepositoryIssueProjectsWithProviderResult(
      octokit,
      "acme",
      "repo",
      { after: "next" }
    );
    expect(second).toEqual(success(page([project("P2")])));
    expect(graphql.mock.calls[1]?.[1]).toEqual({
      owner: "acme",
      repo: "repo",
      first: 100,
      after: "next",
    });
  });

  it.each([null, {}, { projectsV2: null }])(
    "does not report inaccessible or malformed repository %j as empty",
    async (repository) => {
      graphql.mockResolvedValue({ repository });
      expect(
        await listRepositoryIssueProjectsWithProviderResult(
          octokit,
          "acme",
          "repo"
        )
      ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
    }
  );

  it("reads an unlinked Project by node ID and pages fields and items independently", async () => {
    const fields = page(
      [{ __typename: "FutureField", opaque: { retained: true } }],
      "fields2"
    );
    const items = page(
      [
        {
          id: "item1",
          type: "ISSUE",
          isArchived: false,
          content: { __typename: "Issue", id: "issue1" },
        },
        {
          id: "item2",
          type: "PULL_REQUEST",
          isArchived: false,
          content: { __typename: "PullRequest", id: "pr1" },
        },
        {
          id: "item3",
          type: "DRAFT_ISSUE",
          isArchived: true,
          content: { __typename: "DraftIssue", id: "draft1" },
        },
        { id: "item4", type: "REDACTED", isArchived: false, content: null },
      ],
      "items2"
    );
    graphql.mockResolvedValue({ node: { ...project("P3"), fields, items } });
    expect(
      await readIssueProjectWithProviderResult(octokit, "P3", {
        fieldsAfter: "f1",
        itemsAfter: "i1",
        pageSize: 20,
      })
    ).toEqual(success({ ...project("P3"), fields, items }));
    expect(graphql.mock.calls[0]?.[1]).toEqual({
      projectId: "P3",
      first: 20,
      fieldsAfter: "f1",
      itemsAfter: "i1",
    });
  });

  it("retains the same issue in multiple Projects and org/user owner identity", async () => {
    for (const [id, owner] of [
      ["P1", { id: "org1", login: "acme", __typename: "Organization" }],
      ["P2", { id: "user1", login: "human", __typename: "User" }],
    ] as const) {
      const node = {
        ...project(id),
        owner,
        fields: page([]),
        items: page([
          {
            id: `${id}-item`,
            type: "ISSUE",
            isArchived: false,
            content: { __typename: "Issue", id: "shared-issue" },
          },
        ]),
      };
      graphql.mockResolvedValueOnce({ node });
      expect(await readIssueProjectWithProviderResult(octokit, id)).toEqual(
        success(node)
      );
    }
  });

  it("continues item values independently and preserves read-only values without node IDs", async () => {
    const values = [
      {
        __typename: "ProjectV2ItemFieldLabelValue",
        field: { id: "labels" },
        labels: page([{ id: "l1", name: "bug" }], "labels2"),
      },
      { __typename: "FutureValue", sourcePayload: { preserved: true } },
    ];
    graphql
      .mockResolvedValueOnce({
        node: { id: "item1", fieldValues: page(values, "values2") },
      })
      .mockResolvedValueOnce({ node: { id: "item1", fieldValues: page([]) } });
    expect(
      await readIssueProjectItemFieldValuesWithProviderResult(octokit, "item1")
    ).toEqual(success(page(values, "values2")));
    expect(
      await readIssueProjectItemFieldValuesWithProviderResult(
        octokit,
        "item1",
        { after: "values2" }
      )
    ).toEqual(success(page([])));
    expect(graphql.mock.calls[1]?.[1]).toEqual({
      itemId: "item1",
      first: 100,
      after: "values2",
    });
  });

  it("rejects false continuation and null Project nodes", async () => {
    graphql
      .mockResolvedValueOnce({
        repository: {
          projectsV2: {
            nodes: [],
            pageInfo: { hasNextPage: true, endCursor: null },
          },
        },
      })
      .mockResolvedValueOnce({ node: null });
    expect(
      await listRepositoryIssueProjectsWithProviderResult(
        octokit,
        "acme",
        "repo"
      )
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
    expect(
      await readIssueProjectWithProviderResult(octokit, "missing")
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
  });

  it("keeps permission and rate-limit failures distinct from empty data", async () => {
    graphql
      .mockRejectedValueOnce({ status: 403, response: { headers: {} } })
      .mockRejectedValueOnce({
        status: 429,
        response: { headers: { "retry-after": "17" } },
      });
    expect(await readIssueProjectWithProviderResult(octokit, "P1")).toEqual({
      status: GitHubProviderResultStatus.ProviderPermissionFiltered,
    });
    expect(
      await readIssueProjectItemFieldValuesWithProviderResult(octokit, "item1")
    ).toEqual({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 17,
    });
  });
});

describe("GitHub Project writes through caller's client", () => {
  it("creates and updates the supported Project metadata", async () => {
    graphql
      .mockResolvedValueOnce({ createProjectV2: { projectV2: project("P1") } })
      .mockResolvedValueOnce({ updateProjectV2: { projectV2: project("P1") } });
    const create = {
      ownerId: "org1",
      title: "Delivery",
      repositoryId: "repo1",
    };
    const update = {
      projectId: "P1",
      title: "New title",
      shortDescription: "Summary",
      readme: "Details",
      closed: true,
    };
    expect(await createIssueProjectWithProviderResult(octokit, create)).toEqual(
      success(project("P1"))
    );
    expect(await updateIssueProjectWithProviderResult(octokit, update)).toEqual(
      success(project("P1"))
    );
    expect(graphql.mock.calls.map((call) => call[1])).toEqual([
      { input: create },
      { input: update },
    ]);
  });

  it("adds and removes an issue membership by stable IDs", async () => {
    graphql
      .mockResolvedValueOnce({
        addProjectV2ItemById: { item: { id: "item1" } },
      })
      .mockResolvedValueOnce({
        deleteProjectV2Item: { deletedItemId: "item1" },
      });
    expect(
      await addIssueProjectItemWithProviderResult(octokit, {
        projectId: "P1",
        contentId: "issue1",
      })
    ).toEqual(success({ id: "item1" }));
    expect(
      await removeIssueProjectItemWithProviderResult(octokit, {
        projectId: "P1",
        itemId: "item1",
      })
    ).toEqual(success({ deletedItemId: "item1" }));
    expect(graphql.mock.calls[0]?.[1]).toEqual({
      input: { projectId: "P1", contentId: "issue1" },
    });
  });

  it.each([
    { text: "hello" },
    { number: 4.5 },
    { date: "2026-12-03" },
    { singleSelectOptionId: "option1" },
    { iterationId: "iteration1" },
    { multiSelectOptionIds: ["a", "b"] },
  ])("sets exactly one supported typed value %j", async (value) => {
    graphql.mockResolvedValue({
      updateProjectV2ItemFieldValue: { projectV2Item: { id: "item1" } },
    });
    const input = { projectId: "P1", itemId: "item1", fieldId: "f1", value };
    expect(
      await setIssueProjectFieldValueWithProviderResult(octokit, input)
    ).toEqual(success({ id: "item1" }));
    expect(graphql.mock.calls[0]?.[1]).toEqual({ input });
  });

  it("rejects malformed typed values before provider mutation", async () => {
    expect(
      await setIssueProjectFieldValueWithProviderResult(octokit, {
        projectId: "P1",
        itemId: "i1",
        fieldId: "f1",
        value: { number: Number.NaN },
      })
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
    expect(graphql).not.toHaveBeenCalled();
  });

  it("clears a value without serializing a null value", async () => {
    graphql.mockResolvedValue({
      clearProjectV2ItemFieldValue: { projectV2Item: { id: "item1" } },
    });
    const input = { projectId: "P1", itemId: "item1", fieldId: "f1" };
    expect(
      await clearIssueProjectFieldValueWithProviderResult(octokit, input)
    ).toEqual(success({ id: "item1" }));
    expect(graphql.mock.calls[0]?.[1]).toEqual({ input });
  });

  it("creates, updates and deletes field definitions with existing option IDs retained", async () => {
    const field = {
      __typename: "ProjectV2SingleSelectField",
      id: "field1",
      name: "Status",
      options: [{ id: "option1", name: "Done" }],
    };
    graphql
      .mockResolvedValueOnce({
        createProjectV2Field: { projectV2Field: field },
      })
      .mockResolvedValueOnce({
        updateProjectV2Field: { projectV2Field: field },
      })
      .mockResolvedValueOnce({
        deleteProjectV2Field: { projectV2Field: field },
      });
    const options = [
      { id: "option1", name: "Done", color: "GREEN", description: "Complete" },
    ] as const;
    expect(
      await createIssueProjectFieldWithProviderResult(octokit, {
        projectId: "P1",
        name: "Status",
        dataType: "SINGLE_SELECT",
        singleSelectOptions: [...options],
      })
    ).toEqual(success(field));
    const input = { fieldId: "field1", singleSelectOptions: [...options] };
    expect(
      await updateIssueProjectFieldWithProviderResult(octokit, input)
    ).toEqual(success(field));
    expect(
      await deleteIssueProjectFieldWithProviderResult(octokit, {
        fieldId: "field1",
      })
    ).toEqual(success(field));
    expect(graphql.mock.calls[1]?.[1]).toEqual({ input });
    expect(graphql.mock.calls[2]?.[0]).toContain("projectV2Field");
  });

  it("does not accept a null mutation receipt as a successful write", async () => {
    graphql.mockResolvedValue({ addProjectV2ItemById: { item: null } });
    expect(
      await addIssueProjectItemWithProviderResult(octokit, {
        projectId: "P1",
        contentId: "issue1",
      })
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
  });
});

function page<T>(nodes: T[], endCursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
}

function project(id: string) {
  return {
    __typename: "ProjectV2",
    id,
    title: "Delivery",
    number: 1,
    url: "https://github.com/orgs/acme/projects/1",
    closed: false,
    shortDescription: null,
    readme: null,
    updatedAt: "2026-12-03T00:00:00Z",
    owner: { id: "org1", login: "acme", __typename: "Organization" },
  };
}

function success<T>(value: T) {
  return { status: GitHubProviderResultStatus.Success, value };
}

describe("installation owner Project inventory", () => {
  it("reads owner Projects independently of repository association", async () => {
    graphql.mockResolvedValueOnce({
      repositoryOwner: {
        id: "O1",
        login: "closedloop-ai",
        projectsV2: {
          nodes: [],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
    const result = await listOwnerIssueProjectsWithProviderResult(
      octokit,
      "closedloop-ai",
      { after: "cursor" }
    );
    expect(result).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: { id: "O1", projectsV2: { nodes: [] } },
    });
    expect(graphql.mock.calls[0][0]).toContain("repositoryOwner");
    expect(graphql.mock.calls[0][0]).toContain("... on User");
    expect(graphql.mock.calls[0][1]).toMatchObject({
      login: "closedloop-ai",
      after: "cursor",
    });
  });
  it("retains pagination incompleteness instead of claiming an empty inventory", async () => {
    graphql.mockResolvedValueOnce({
      repositoryOwner: {
        id: "O1",
        login: "closedloop-ai",
        projectsV2: {
          nodes: [],
          pageInfo: { hasNextPage: true, endCursor: null },
        },
      },
    });
    expect(
      (await listOwnerIssueProjectsWithProviderResult(octokit, "closedloop-ai"))
        .status
    ).not.toBe(GitHubProviderResultStatus.Success);
  });
});
describe("GitHub Project webhook hints", () => {
  const envelope = {
    installation: { id: 123 },
    organization: { login: "closedloop-ai" },
  };
  it("uses Project node identity without requiring a repository", () => {
    expect(
      readGitHubProjectWebhook({ ...envelope, projects_v2: { node_id: "P1" } })
    ).toEqual({
      installationId: "123",
      accountLogin: "closedloop-ai",
      nodeId: "P1",
    });
  });
  it("retains item content identity for native ISS membership refresh", () => {
    expect(
      readGitHubProjectWebhook({
        ...envelope,
        projects_v2_item: { project_node_id: "P1", content_node_id: "I1" },
      })
    ).toMatchObject({ nodeId: "P1", contentNodeId: "I1" });
  });
  it.each([
    {},
    { ...envelope, installation: { id: -1 }, projects_v2: { node_id: "P1" } },
    { ...envelope, projects_v2: { node_id: "" } },
    { ...envelope, projects_v2_item: { project_node_id: 12 } },
  ])("rejects malformed trust-boundary hints", (raw) => {
    expect(readGitHubProjectWebhook(raw)).toBeNull();
  });
});

it("bounds the nested initial Project query below GitHub's 500000 node limit while retaining continuation readers", async () => {
  graphql.mockResolvedValueOnce({
    node: { ...project("P1"), fields: page([]), items: page([]) },
  });
  await readIssueProjectWithProviderResult(octokit, "P1", { pageSize: 100 });
  const query = String(graphql.mock.calls[0][0]);
  expect(query).toContain("items(first:$first");
  expect(query).toContain("fieldValues(first:10)");
  for (const connection of ["labels", "users", "pullRequests", "reviewers"]) {
    expect(query).toContain(`${connection}(first:10)`);
  }
  const upperBound = 100 * (1 + 10 * (1 + 4 * 10)) + 100 + 100;
  expect(upperBound).toBeLessThan(500_000);
  graphql.mockResolvedValueOnce({
    node: { id: "ITEM1", fieldValues: page([]) },
  });
  await readIssueProjectItemFieldValuesWithProviderResult(octokit, "ITEM1");
  expect(String(graphql.mock.calls[1][0])).toContain(
    "fieldValues(first:$first"
  );
  expect(graphql.mock.calls[1][1]).toMatchObject({ first: 100 });
});

describe("bounded Project command target reads", () => {
  it("reads only named item and field nodes with actual Project ownership", async () => {
    graphql.mockResolvedValueOnce({
      project: project("P1"),
      item: {
        id: "ITEM1",
        type: "ISSUE",
        isArchived: false,
        project: { id: "P1" },
        content: { __typename: "Issue", id: "I1" },
      },
      field: {
        __typename: "ProjectV2SingleSelectField",
        id: "F1",
        name: "Status",
        dataType: "SINGLE_SELECT",
        project: { id: "P1" },
        options: [{ id: "OPT", name: "Done", color: "GREEN", description: "" }],
      },
    });
    const result = await readIssueProjectCommandTargetsWithProviderResult(
      octokit,
      { projectId: "P1", itemId: "ITEM1", fieldId: "F1" }
    );
    expect(result).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: {
        item: { id: "ITEM1", project: { id: "P1" } },
        field: { id: "F1", project: { id: "P1" } },
      },
    });
    const query = String(graphql.mock.calls[0][0]);
    expect(query).not.toContain("items(first:");
    expect(query).not.toContain("fields(first:");
    expect(query).toContain("project{id}");
    expect(graphql.mock.calls[0][1]).toMatchObject({
      itemId: "ITEM1",
      fieldId: "F1",
      includeItem: true,
      includeField: true,
    });
  });
  it("retains a confirmed missing field for idempotent delete or native rebind", async () => {
    graphql.mockResolvedValueOnce({ project: project("P1"), field: null });
    expect(
      await readIssueProjectCommandTargetsWithProviderResult(octokit, {
        projectId: "P1",
        fieldId: "F1",
      })
    ).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: { field: null },
    });
  });
  it("does not convert a malformed ownership response into a missing field", async () => {
    graphql.mockResolvedValueOnce({
      project: project("P1"),
      field: { __typename: "ProjectV2Field", id: "F1" },
    });
    expect(
      (
        await readIssueProjectCommandTargetsWithProviderResult(octokit, {
          projectId: "P1",
          fieldId: "F1",
        })
      ).status
    ).not.toBe(GitHubProviderResultStatus.Success);
  });
});

it("recovers field creation by paging only definitions, without scanning unrelated Project items", async () => {
  graphql.mockResolvedValueOnce({
    node: { ...project("P1"), fields: page([]) },
  });
  expect(
    (
      await readIssueProjectFieldsWithProviderResult(octokit, "P1", {
        after: "fields-next",
      })
    ).status
  ).toBe(GitHubProviderResultStatus.Success);
  const query = String(graphql.mock.calls[0][0]);
  expect(query).toContain("fields(first:$first,after:$after)");
  expect(query).not.toContain("items(");
  expect(graphql.mock.calls[0][1]).toMatchObject({ after: "fields-next" });
});

describe("Project item field value readback", () => {
  it("unwraps a GitHub issue-field value so a published value is observed", () => {
    expect(
      projectItemFieldValueForPublication({
        __typename: "ProjectV2ItemIssueFieldValue",
        issueFieldValue: { number: 3 },
      })
    ).toEqual({ number: 3 });
  });
});
