import type { Octokit } from "@octokit/rest";
import {
  GitHubIssueHierarchyLane,
  GitHubIssueMetadataCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import { describe, expect, it, vi } from "vitest";
import {
  issueHierarchyRelationships,
  readIssueHierarchyPage,
  setIssueHierarchyRelationship,
} from "../issue-hierarchy";
import { GitHubProviderResultStatus } from "../provider-result";

function client(graphql = vi.fn()) {
  return { graphql } as unknown as Octokit;
}
const done = { hasNextPage: false, endCursor: null };

describe("bounded GitHub issue hierarchy reads", () => {
  it.each([
    [GitHubIssueHierarchyLane.Parent, "parent"],
    [GitHubIssueHierarchyLane.DuplicateOf, "duplicateOf"],
  ])(
    "reads singleton %s without an unused GraphQL cursor declaration",
    async (lane, field) => {
      const graphql = vi.fn().mockResolvedValue({
        node: {
          [field]: {
            id: "I2",
            number: 2,
            repository: { nameWithOwner: "closedloop-ai/closedloop-ai" },
          },
        },
      });
      const result = await readIssueHierarchyPage(client(graphql), "I1", lane);
      expect(result).toMatchObject({
        status: GitHubProviderResultStatus.Success,
        value: { nodes: [{ id: "I2" }], pageInfo: done },
      });
      expect(graphql.mock.calls[0][0]).not.toContain("$after");
    }
  );
  it("does not invent a duplicate target for real repository issue #94", async () => {
    const actual = {
      id: "I_kwDOQ4gDpM7l2dpI",
      number: 94,
      state: "CLOSED",
      stateReason: "DUPLICATE",
      duplicateOf: null,
    };
    const result = await readIssueHierarchyPage(
      client(vi.fn().mockResolvedValue({ node: actual })),
      actual.id,
      GitHubIssueHierarchyLane.DuplicateOf
    );
    expect(result).toEqual({
      status: GitHubProviderResultStatus.Success,
      value: { nodes: [], pageInfo: done },
    });
    if (result.status === GitHubProviderResultStatus.Success) {
      expect(
        issueHierarchyRelationships(
          actual.id,
          GitHubIssueHierarchyLane.DuplicateOf,
          result.value.nodes
        )
      ).toEqual([]);
    }
  });
  it("preserves a genuinely absent parent as an empty completed lane", async () => {
    expect(
      await readIssueHierarchyPage(
        client(vi.fn().mockResolvedValue({ node: { parent: null } })),
        "I1",
        GitHubIssueHierarchyLane.Parent
      )
    ).toEqual({
      status: GitHubProviderResultStatus.Success,
      value: { nodes: [], pageInfo: done },
    });
  });
  it.each([
    [GitHubIssueHierarchyLane.SubIssues, "subIssues"],
    [GitHubIssueHierarchyLane.BlockedBy, "blockedBy"],
    [GitHubIssueHierarchyLane.Blocking, "blocking"],
    [GitHubIssueHierarchyLane.Related, "relatesTo"],
    [GitHubIssueHierarchyLane.Timeline, "timelineItems"],
  ])("retains cursor and source metadata for %s", async (lane, field) => {
    const graphql = vi.fn().mockResolvedValue({
      node: {
        [field]: {
          nodes: [{ id: "I2", futureMetadata: { ordering: 0 } }],
          pageInfo: { hasNextPage: true, endCursor: "next" },
        },
      },
    });
    const result = await readIssueHierarchyPage(
      client(graphql),
      "I1",
      lane,
      "prior"
    );
    expect(result).toMatchObject({
      value: {
        nodes: [{ futureMetadata: { ordering: 0 } }],
        pageInfo: { endCursor: "next" },
      },
    });
    expect(graphql.mock.calls[0][1]).toEqual({ issueId: "I1", after: "prior" });
  });
  it("does not turn a malformed continuation into a completed lane", async () => {
    const graphql = vi.fn().mockResolvedValue({
      node: {
        blockedBy: {
          nodes: [],
          pageInfo: { hasNextPage: true, endCursor: null },
        },
      },
    });
    expect(
      await readIssueHierarchyPage(
        client(graphql),
        "I1",
        GitHubIssueHierarchyLane.BlockedBy
      )
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
  });
  it("reports provider permission filtering instead of fabricating an empty hierarchy", async () => {
    const graphql = vi.fn().mockRejectedValue({ status: 403 });
    expect(
      await readIssueHierarchyPage(
        client(graphql),
        "I1",
        GitHubIssueHierarchyLane.Related
      )
    ).toEqual({
      status: GitHubProviderResultStatus.ProviderPermissionFiltered,
    });
  });
});

describe("native relationship directions and current-state semantics", () => {
  it.each([
    [
      GitHubIssueHierarchyLane.Parent,
      "I2",
      "I1",
      GitHubIssueMetadataCommandKind.Parent,
    ],
    [
      GitHubIssueHierarchyLane.SubIssues,
      "I1",
      "I2",
      GitHubIssueMetadataCommandKind.Parent,
    ],
    [
      GitHubIssueHierarchyLane.BlockedBy,
      "I2",
      "I1",
      GitHubIssueMetadataCommandKind.BlockedBy,
    ],
    [
      GitHubIssueHierarchyLane.Blocking,
      "I1",
      "I2",
      GitHubIssueMetadataCommandKind.BlockedBy,
    ],
    [
      GitHubIssueHierarchyLane.DuplicateOf,
      "I1",
      "I2",
      GitHubIssueMetadataCommandKind.Duplicate,
    ],
    [
      GitHubIssueHierarchyLane.Related,
      "I1",
      "I2",
      GitHubIssueMetadataCommandKind.Related,
    ],
  ])(
    "maps %s without reversing causality",
    (lane, sourceNodeId, targetNodeId, kind) => {
      expect(issueHierarchyRelationships("I1", lane, [{ id: "I2" }])).toEqual([
        { sourceNodeId, targetNodeId, kind },
      ]);
    }
  );
  it("uses one stable orientation for a symmetric related-issue edge", () => {
    expect(
      issueHierarchyRelationships("I2", GitHubIssueHierarchyLane.Related, [
        { id: "I1" },
      ])
    ).toEqual(
      issueHierarchyRelationships("I1", GitHubIssueHierarchyLane.Related, [
        { id: "I2" },
      ])
    );
  });
  it("retains historical duplicate activity without asserting a current duplicate", () => {
    expect(
      issueHierarchyRelationships("I1", GitHubIssueHierarchyLane.Timeline, [
        {
          id: "old-mark",
          __typename: "MarkedAsDuplicateEvent",
          duplicate: { id: "I1" },
          canonical: { id: "I2" },
        },
      ])
    ).toEqual([]);
  });
  it("rejects impossible self relationships at the source boundary", () => {
    expect(() =>
      issueHierarchyRelationships("I1", GitHubIssueHierarchyLane.Parent, [
        { id: "I1" },
      ])
    ).toThrow("self relationship");
  });
});

describe("original-client hierarchy mutations", () => {
  it.each([
    [
      GitHubIssueMetadataCommandKind.Parent,
      true,
      "addSubIssue",
      { issueId: "I2", subIssueId: "I1", replaceParent: true },
      { issue: { id: "I2" }, subIssue: { id: "I1" } },
    ],
    [
      GitHubIssueMetadataCommandKind.Parent,
      false,
      "removeSubIssue",
      { issueId: "I2", subIssueId: "I1" },
      { issue: { id: "I2" }, subIssue: { id: "I1" } },
    ],
    [
      GitHubIssueMetadataCommandKind.BlockedBy,
      true,
      "addBlockedBy",
      { issueId: "I1", blockingIssueId: "I2" },
      { issue: { id: "I1" }, blockingIssue: { id: "I2" } },
    ],
    [
      GitHubIssueMetadataCommandKind.BlockedBy,
      false,
      "removeBlockedBy",
      { issueId: "I1", blockingIssueId: "I2" },
      { issue: { id: "I1" }, blockingIssue: { id: "I2" } },
    ],
    [
      GitHubIssueMetadataCommandKind.Related,
      true,
      "addRelatesTo",
      { issueId: "I1", relatedIssueId: "I2" },
      { issue: { id: "I1" }, relatedIssue: { id: "I2" } },
    ],
    [
      GitHubIssueMetadataCommandKind.Related,
      false,
      "removeRelatesTo",
      { issueId: "I1", relatedIssueId: "I2" },
      { issue: { id: "I1" }, relatedIssue: { id: "I2" } },
    ],
    [
      GitHubIssueMetadataCommandKind.Duplicate,
      false,
      "unmarkIssueAsDuplicate",
      { canonicalId: "I2", duplicateId: "I1" },
      { duplicate: { id: "I1" } },
    ],
  ] as const)(
    "publishes %s present=%s through its actual provider operation",
    async (kind, present, operation, input, response) => {
      const graphql = vi.fn().mockResolvedValue({
        [operation]: { ...response, clientMutationId: "op" },
      });
      const result = await setIssueHierarchyRelationship(client(graphql), {
        kind,
        present,
        issueId: "I1",
        relatedIssueId: "I2",
        operationKey: "op",
      });
      expect(result.status).toBe(GitHubProviderResultStatus.Success);
      expect(graphql.mock.calls[0][1]).toEqual({
        input: { ...input, clientMutationId: "op" },
      });
    }
  );
  it("does not accept a mutation response naming different endpoints", async () => {
    const graphql = vi.fn().mockResolvedValue({
      addRelatesTo: {
        issue: { id: "OTHER" },
        relatedIssue: { id: "I2" },
        clientMutationId: "op",
      },
    });
    expect(
      await setIssueHierarchyRelationship(client(graphql), {
        kind: GitHubIssueMetadataCommandKind.Related,
        present: true,
        issueId: "I1",
        relatedIssueId: "I2",
        operationKey: "op",
      })
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
  });
});
