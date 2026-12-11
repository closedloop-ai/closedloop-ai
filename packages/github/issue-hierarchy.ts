import "server-only";
import type { Octokit } from "@octokit/rest";
import {
  GitHubIssueHierarchyLane,
  GitHubIssueMetadataCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import { z } from "zod";
import { toGitHubProviderFailure } from "./provider-error-classification";
import { GitHubProviderResultStatus } from "./provider-result";

const issueSelection =
  "__typename id databaseId number title url repository{id nameWithOwner}";
const duplicateSelection = `__typename ... on Issue{${issueSelection}} ... on PullRequest{id number title url repository{id nameWithOwner}}`;
const pageSelection = "pageInfo{hasNextPage endCursor}";
const selections = {
  [GitHubIssueHierarchyLane.DuplicateOf]: `duplicateOf{${issueSelection}}`,
  [GitHubIssueHierarchyLane.Parent]: `parent{${issueSelection}}`,
  [GitHubIssueHierarchyLane.SubIssues]: `subIssues(first:100,after:$after){nodes{${issueSelection}} ${pageSelection}}`,
  [GitHubIssueHierarchyLane.BlockedBy]: `blockedBy(first:100,after:$after){nodes{${issueSelection}} ${pageSelection}}`,
  [GitHubIssueHierarchyLane.Blocking]: `blocking(first:100,after:$after){nodes{${issueSelection}} ${pageSelection}}`,
  [GitHubIssueHierarchyLane.Related]: `relatesTo(first:100,after:$after){nodes{${issueSelection}} ${pageSelection}}`,
  [GitHubIssueHierarchyLane.Timeline]: `timelineItems(first:100,after:$after,itemTypes:[MARKED_AS_DUPLICATE_EVENT,UNMARKED_AS_DUPLICATE_EVENT]){nodes{__typename ... on MarkedAsDuplicateEvent{id createdAt canonical{${duplicateSelection}} duplicate{${duplicateSelection}}} ... on UnmarkedAsDuplicateEvent{id createdAt canonical{${duplicateSelection}} duplicate{${duplicateSelection}}}} ${pageSelection}}`,
};
const connections = {
  [GitHubIssueHierarchyLane.SubIssues]: "subIssues",
  [GitHubIssueHierarchyLane.BlockedBy]: "blockedBy",
  [GitHubIssueHierarchyLane.Blocking]: "blocking",
  [GitHubIssueHierarchyLane.Related]: "relatesTo",
  [GitHubIssueHierarchyLane.Timeline]: "timelineItems",
};
const identitySchema = z.object({ id: z.string().min(1) }).passthrough();
const pageSchema = z.object({
  nodes: z.array(identitySchema),
  pageInfo: z
    .object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() })
    .refine((page) => !page.hasNextPage || Boolean(page.endCursor)),
});

export async function readIssueHierarchyPage(
  octokit: Octokit,
  issueId: string,
  lane: GitHubIssueHierarchyLane,
  after?: string
) {
  try {
    const variables =
      lane === GitHubIssueHierarchyLane.Parent
        ? { issueId }
        : { issueId, after };
    const cursor =
      lane === GitHubIssueHierarchyLane.Parent ||
      lane === GitHubIssueHierarchyLane.DuplicateOf
        ? ""
        : ",$after:String";
    const raw = await octokit.graphql(
      `query($issueId:ID!${cursor}){node(id:$issueId){... on Issue{${selections[lane]}}}}`,
      variables
    );
    const node = z
      .object({ node: z.record(z.string(), z.unknown()) })
      .parse(raw).node;
    if (
      lane === GitHubIssueHierarchyLane.Parent ||
      lane === GitHubIssueHierarchyLane.DuplicateOf
    ) {
      const parent = identitySchema
        .nullable()
        .parse(
          lane === GitHubIssueHierarchyLane.Parent
            ? node.parent
            : node.duplicateOf
        );
      return {
        status: GitHubProviderResultStatus.Success,
        value: {
          nodes: parent ? [parent] : [],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      } as const;
    }
    return {
      status: GitHubProviderResultStatus.Success,
      value: pageSchema.parse(node[connections[lane]]),
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function setIssueHierarchyRelationship(
  octokit: Octokit,
  input: {
    kind:
      | typeof GitHubIssueMetadataCommandKind.Parent
      | typeof GitHubIssueMetadataCommandKind.BlockedBy
      | typeof GitHubIssueMetadataCommandKind.Related
      | typeof GitHubIssueMetadataCommandKind.Duplicate;
    issueId: string;
    relatedIssueId: string;
    present: boolean;
    operationKey: string;
  }
) {
  try {
    const mutation = relationshipMutation(input);
    const raw = await octokit.graphql(
      `mutation($input:${mutation.inputType}!){${mutation.name}(input:$input){${mutation.selection} clientMutationId}}`,
      { input: { ...mutation.input, clientMutationId: input.operationKey } }
    );
    const body = z.record(z.string(), z.unknown()).parse(raw)[mutation.name];
    const parsed = z
      .object({ clientMutationId: z.string().nullable().optional() })
      .passthrough()
      .parse(body);
    if (
      parsed.clientMutationId &&
      parsed.clientMutationId !== input.operationKey
    ) {
      throw new Error(
        "GitHub relationship mutation returned another operation identity"
      );
    }
    verifyRelationshipResponse(input, parsed);
    return {
      status: GitHubProviderResultStatus.Success,
      value: parsed,
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

function relationshipMutation(
  input: Parameters<typeof setIssueHierarchyRelationship>[1]
) {
  if (input.kind === GitHubIssueMetadataCommandKind.Parent) {
    return {
      name: input.present ? "addSubIssue" : "removeSubIssue",
      inputType: input.present ? "AddSubIssueInput" : "RemoveSubIssueInput",
      input: {
        issueId: input.relatedIssueId,
        subIssueId: input.issueId,
        ...(input.present ? { replaceParent: true } : {}),
      },
      selection: "issue{id} subIssue{id}",
    };
  }
  if (input.kind === GitHubIssueMetadataCommandKind.BlockedBy) {
    return {
      name: input.present ? "addBlockedBy" : "removeBlockedBy",
      inputType: input.present ? "AddBlockedByInput" : "RemoveBlockedByInput",
      input: { issueId: input.issueId, blockingIssueId: input.relatedIssueId },
      selection: "issue{id} blockingIssue{id}",
    };
  }
  if (input.kind === GitHubIssueMetadataCommandKind.Related) {
    return {
      name: input.present ? "addRelatesTo" : "removeRelatesTo",
      inputType: input.present ? "AddRelatesToInput" : "RemoveRelatesToInput",
      input: { issueId: input.issueId, relatedIssueId: input.relatedIssueId },
      selection: "issue{id} relatedIssue{id}",
    };
  }
  if (input.present) {
    throw new Error(
      "Duplicate creation uses the supported REST issue-state update"
    );
  }
  return {
    name: "unmarkIssueAsDuplicate",
    inputType: "UnmarkIssueAsDuplicateInput",
    input: { canonicalId: input.relatedIssueId, duplicateId: input.issueId },
    selection: "duplicate{... on Issue{id}}",
  };
}

export function issueHierarchyRelationships(
  issueId: string,
  lane: GitHubIssueHierarchyLane,
  nodes: readonly Record<string, unknown>[]
) {
  const edges = new Map<
    string,
    {
      sourceNodeId: string;
      targetNodeId: string;
      kind:
        | typeof GitHubIssueMetadataCommandKind.Parent
        | typeof GitHubIssueMetadataCommandKind.BlockedBy
        | typeof GitHubIssueMetadataCommandKind.Duplicate
        | typeof GitHubIssueMetadataCommandKind.Related;
    }
  >();
  if (lane === GitHubIssueHierarchyLane.Timeline) {
    return [];
  }

  for (const node of nodes) {
    const related = identitySchema.parse(node);
    if (related.id === issueId) {
      throw new Error("GitHub hierarchy contains a self relationship");
    }
    const edge = hierarchyEdge(issueId, related.id, lane);
    edges.set(`${edge.sourceNodeId}:${edge.targetNodeId}:${edge.kind}`, edge);
  }
  return [...edges.values()];
}

function hierarchyEdge(
  issueId: string,
  relatedId: string,
  lane: Exclude<
    GitHubIssueHierarchyLane,
    typeof GitHubIssueHierarchyLane.Timeline
  >
) {
  if (lane === GitHubIssueHierarchyLane.Parent) {
    return {
      sourceNodeId: relatedId,
      targetNodeId: issueId,
      kind: GitHubIssueMetadataCommandKind.Parent,
    };
  }
  if (lane === GitHubIssueHierarchyLane.SubIssues) {
    return {
      sourceNodeId: issueId,
      targetNodeId: relatedId,
      kind: GitHubIssueMetadataCommandKind.Parent,
    };
  }
  if (lane === GitHubIssueHierarchyLane.BlockedBy) {
    return {
      sourceNodeId: relatedId,
      targetNodeId: issueId,
      kind: GitHubIssueMetadataCommandKind.BlockedBy,
    };
  }
  if (lane === GitHubIssueHierarchyLane.Blocking) {
    return {
      sourceNodeId: issueId,
      targetNodeId: relatedId,
      kind: GitHubIssueMetadataCommandKind.BlockedBy,
    };
  }
  if (lane === GitHubIssueHierarchyLane.DuplicateOf) {
    return {
      sourceNodeId: issueId,
      targetNodeId: relatedId,
      kind: GitHubIssueMetadataCommandKind.Duplicate,
    };
  }
  const [sourceNodeId, targetNodeId] = [issueId, relatedId].sort();
  return {
    sourceNodeId,
    targetNodeId,
    kind: GitHubIssueMetadataCommandKind.Related,
  };
}

function verifyRelationshipResponse(
  input: Parameters<typeof setIssueHierarchyRelationship>[1],
  parsed: Record<string, unknown>
) {
  if (input.kind === GitHubIssueMetadataCommandKind.Parent) {
    if (
      identitySchema.parse(parsed.issue).id !== input.relatedIssueId ||
      identitySchema.parse(parsed.subIssue).id !== input.issueId
    ) {
      throw new Error("GitHub sub-issue mutation returned different endpoints");
    }
  } else if (input.kind === GitHubIssueMetadataCommandKind.Duplicate) {
    if (identitySchema.parse(parsed.duplicate).id !== input.issueId) {
      throw new Error("GitHub duplicate mutation returned another issue");
    }
  } else {
    const key =
      input.kind === GitHubIssueMetadataCommandKind.BlockedBy
        ? "blockingIssue"
        : "relatedIssue";
    if (
      identitySchema.parse(parsed.issue).id !== input.issueId ||
      identitySchema.parse(parsed[key]).id !== input.relatedIssueId
    ) {
      throw new Error(
        "GitHub issue relationship mutation returned different endpoints"
      );
    }
  }
}
