import "server-only";
import type { Octokit } from "@octokit/rest";
import { GitHubIssueMetadataOptionsLane } from "@repo/api/src/types/github-issue-sync";
import { pullRequestLabelSpecValidator } from "@repo/api/src/types/pull-request-label";
import { z } from "zod";
import { toGitHubProviderFailure } from "./provider-error-classification";
import { GitHubProviderResultStatus } from "./provider-result";

export const gitHubRepositoryLabelSchema = pullRequestLabelSpecValidator
  .extend({
    id: z.number().int().positive().safe(),
    node_id: z.string().min(1),
    description: z.string().nullable(),
  })
  .passthrough();
const optionSchema = z
  .object({ id: z.number().int().positive().safe() })
  .passthrough();

export async function readIssueMetadataOptionsPage(
  octokit: Octokit,
  target: { owner: string; repo: string },
  lane: GitHubIssueMetadataOptionsLane,
  page = 1
) {
  try {
    z.number().int().positive().safe().parse(page);
    let response: { data: unknown; headers: { link?: string } };
    if (lane === GitHubIssueMetadataOptionsLane.Milestones) {
      response = await octokit.issues.listMilestones({
        ...target,
        state: "all",
        per_page: 100,
        page,
      });
    } else if (lane === GitHubIssueMetadataOptionsLane.Labels) {
      response = await octokit.issues.listLabelsForRepo({
        ...target,
        per_page: 100,
        page,
      });
    } else {
      response = await octokit.request("GET /orgs/{org}/issue-types", {
        org: target.owner,
        per_page: 100,
        page,
      });
    }
    const nodes =
      lane === GitHubIssueMetadataOptionsLane.Labels
        ? z.array(gitHubRepositoryLabelSchema).parse(response.data)
        : z.array(optionSchema).parse(response.data);
    const nextPage = response.headers.link?.includes('rel="next"')
      ? page + 1
      : undefined;
    return {
      status: GitHubProviderResultStatus.Success,
      value: { nodes, nextPage },
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function updateRepositoryIssueLabel(
  octokit: Octokit,
  target: { owner: string; repo: string },
  currentName: string,
  raw: z.input<typeof pullRequestLabelSpecValidator>
) {
  try {
    const definition = pullRequestLabelSpecValidator.parse(raw);
    const result = await octokit.issues.updateLabel({
      ...target,
      name: currentName,
      new_name: definition.name,
      color: definition.color,
      description: definition.description,
    });
    return {
      status: GitHubProviderResultStatus.Success,
      value: gitHubRepositoryLabelSchema.parse(result.data),
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function readIssueMetadataCapabilities(
  octokit: Octokit,
  issueId: string
) {
  try {
    const raw = await octokit.graphql(
      `query($issueId:ID!){node(id:$issueId){... on Issue{viewerCanUpdateMetadata repository{viewerPermission}}} mutationType:__type(name:"Mutation"){fields{name}} duplicateReason:__type(name:"IssueClosedStateReason"){enumValues{name}}}`,
      { issueId }
    );
    const capability = z
      .object({
        node: z.object({
          viewerCanUpdateMetadata: z.boolean().nullable(),
          repository: z.object({ viewerPermission: z.string().nullable() }),
        }),
        mutationType: z.object({
          fields: z.array(z.object({ name: z.string() })),
        }),
        duplicateReason: z
          .object({ enumValues: z.array(z.object({ name: z.string() })) })
          .nullable(),
      })
      .parse(raw);
    return {
      status: GitHubProviderResultStatus.Success,
      value: {
        canManageMetadata: ["ADMIN", "MAINTAIN", "WRITE"].includes(
          capability.node.repository.viewerPermission ?? ""
        ),
        canManageRelationships:
          capability.node.viewerCanUpdateMetadata === true ||
          ["ADMIN", "MAINTAIN", "WRITE", "TRIAGE"].includes(
            capability.node.repository.viewerPermission ?? ""
          ),
        mutations: capability.mutationType.fields.map((field) => field.name),
        supportsDuplicateReason:
          capability.duplicateReason?.enumValues.some(
            (value) => value.name === "DUPLICATE"
          ) ?? false,
      },
    } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}
