import "server-only";
import type { Octokit } from "@octokit/rest";
import {
  type GitHubProjectCustomFieldType,
  type GitHubProjectFieldConfiguration,
  type GitHubProjectFieldValue,
  gitHubProjectFieldValueSchema,
} from "@repo/api/src/types/github-issue-sync";
import { z } from "zod";
import { toGitHubProviderFailure } from "./provider-error-classification";
import {
  type GitHubProviderResult,
  GitHubProviderResultStatus,
} from "./provider-result";

export function listRepositoryIssueProjectsWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  options: GitHubProjectPageOptions = {}
): Promise<GitHubProviderResult<GitHubProjectPage<GitHubIssueProject>>> {
  return queryProject(
    octokit,
    `query($owner:String!,$repo:String!,$first:Int!,$after:String){
    repository(owner:$owner,name:$repo){ projectsV2(first:$first,after:$after){
      nodes { ${projectSelection} } ${pageSelection}
    }}
  }`,
    () => ({ owner, repo, ...pageVariables(options) }),
    (data) =>
      z
        .object({ repository: z.object({ projectsV2: projectPageSchema }) })
        .parse(data).repository.projectsV2
  );
}

export function readIssueProjectWithProviderResult(
  octokit: Octokit,
  projectId: string,
  options: GitHubProjectReadOptions = {}
): Promise<GitHubProviderResult<GitHubIssueProjectDetail>> {
  return queryProject(
    octokit,
    `query($projectId:ID!,$first:Int!,$fieldsAfter:String,$itemsAfter:String,$repositoriesAfter:String){
    node(id:$projectId){ ... on ProjectV2 {
      ${projectSelection}
      repositories(first:$first,after:$repositoriesAfter){ nodes{id nameWithOwner} ${pageSelection} }
      fields(first:$first,after:$fieldsAfter){ nodes { ${fieldSelection} } ${pageSelection} }
      items(first:$first,after:$itemsAfter){ nodes {
        id type isArchived createdAt updatedAt
        fieldValues(first:10){nodes{${initialValueSelection}} ${pageSelection}}
        content { __typename
          ... on Issue { id number title url state repository { id nameWithOwner } }
          ... on PullRequest { id number title url state repository { id nameWithOwner } }
          ... on DraftIssue { id title body }
        }
      } ${pageSelection} }
    }}
  }`,
    () => ({
      projectId,
      first: pageSize(options.pageSize),
      fieldsAfter: options.fieldsAfter,
      itemsAfter: options.itemsAfter,
      repositoriesAfter: options.repositoriesAfter,
    }),
    (data) =>
      z.object({ node: gitHubIssueProjectDetailSchema }).parse(data).node
  );
}

export function readIssueProjectItemFieldValuesWithProviderResult(
  octokit: Octokit,
  itemId: string,
  options: GitHubProjectPageOptions = {}
): Promise<GitHubProviderResult<GitHubProjectPage<GitHubProjectSourceRecord>>> {
  return queryProject(
    octokit,
    `query($itemId:ID!,$first:Int!,$after:String){
    node(id:$itemId){ ... on ProjectV2Item {
      id fieldValues(first:$first,after:$after){ nodes { ${valueSelection} } ${pageSelection} }
    }}
  }`,
    () => ({ itemId, ...pageVariables(options) }),
    (data) =>
      z
        .object({
          node: z.object({
            id: z.string().min(1),
            fieldValues: sourcePageSchema,
          }),
        })
        .parse(data).node.fieldValues
  );
}

export function createIssueProjectWithProviderResult(
  octokit: Octokit,
  input: {
    ownerId: string;
    title: string;
    clientMutationId?: string;
    repositoryId?: string;
    teamId?: string;
  }
): Promise<GitHubProviderResult<GitHubIssueProject>> {
  return mutateProject(
    octokit,
    "createProjectV2",
    "CreateProjectV2Input",
    input,
    "projectV2",
    projectSelection,
    projectSchema
  );
}

export function updateIssueProjectWithProviderResult(
  octokit: Octokit,
  input: {
    projectId: string;
    title?: string;
    shortDescription?: string;
    readme?: string;
    closed?: boolean;
  }
): Promise<GitHubProviderResult<GitHubIssueProject>> {
  return mutateProject(
    octokit,
    "updateProjectV2",
    "UpdateProjectV2Input",
    input,
    "projectV2",
    projectSelection,
    projectSchema
  );
}

export function addIssueProjectItemWithProviderResult(
  octokit: Octokit,
  input: { projectId: string; contentId: string }
): Promise<GitHubProviderResult<{ id: string }>> {
  return mutateProject(
    octokit,
    "addProjectV2ItemById",
    "AddProjectV2ItemByIdInput",
    input,
    "item",
    "id",
    identitySchema
  );
}

export function removeIssueProjectItemWithProviderResult(
  octokit: Octokit,
  input: { projectId: string; itemId: string }
): Promise<GitHubProviderResult<{ deletedItemId: string }>> {
  return mutateProject(
    octokit,
    "deleteProjectV2Item",
    "DeleteProjectV2ItemInput",
    input,
    undefined,
    "deletedItemId",
    z.object({ deletedItemId: z.string().min(1) })
  );
}

export function setIssueProjectFieldValueWithProviderResult(
  octokit: Octokit,
  input: GitHubProjectItemFieldInput & { value: GitHubProjectFieldValue }
): Promise<GitHubProviderResult<{ id: string }>> {
  const parsed = gitHubProjectFieldValueSchema.safeParse(input.value);
  if (!parsed.success) {
    return Promise.resolve({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });
  }
  return mutateProject(
    octokit,
    "updateProjectV2ItemFieldValue",
    "UpdateProjectV2ItemFieldValueInput",
    { ...input, value: parsed.data },
    "projectV2Item",
    "id",
    identitySchema
  );
}

export function clearIssueProjectFieldValueWithProviderResult(
  octokit: Octokit,
  input: GitHubProjectItemFieldInput
): Promise<GitHubProviderResult<{ id: string }>> {
  return mutateProject(
    octokit,
    "clearProjectV2ItemFieldValue",
    "ClearProjectV2ItemFieldValueInput",
    input,
    "projectV2Item",
    "id",
    identitySchema
  );
}

export function createIssueProjectFieldWithProviderResult(
  octokit: Octokit,
  input: GitHubProjectFieldConfiguration & {
    projectId: string;
    name: string;
    dataType: GitHubProjectCustomFieldType;
  }
): Promise<GitHubProviderResult<GitHubProjectSourceRecord>> {
  return mutateProject(
    octokit,
    "createProjectV2Field",
    "CreateProjectV2FieldInput",
    input,
    "projectV2Field",
    fieldSelection,
    sourceSchema
  );
}

export function updateIssueProjectFieldWithProviderResult(
  octokit: Octokit,
  input: GitHubProjectFieldConfiguration & { fieldId: string; name?: string }
): Promise<GitHubProviderResult<GitHubProjectSourceRecord>> {
  return mutateProject(
    octokit,
    "updateProjectV2Field",
    "UpdateProjectV2FieldInput",
    input,
    "projectV2Field",
    fieldSelection,
    sourceSchema
  );
}

export function deleteIssueProjectFieldWithProviderResult(
  octokit: Octokit,
  input: { fieldId: string }
): Promise<GitHubProviderResult<GitHubProjectSourceRecord>> {
  return mutateProject(
    octokit,
    "deleteProjectV2Field",
    "DeleteProjectV2FieldInput",
    input,
    "projectV2Field",
    fieldSelection,
    sourceSchema
  );
}

export function readIssueProjectFieldSourcesWithProviderResult(
  octokit: Octokit,
  input: {
    itemId: string;
    fieldId: string;
    fieldName: string;
    kind: GitHubProjectSourceKind;
  },
  options: GitHubProjectPageOptions = {}
): Promise<GitHubProviderResult<GitHubProjectPage<GitHubProjectSourceRecord>>> {
  return queryProject(
    octokit,
    `query($itemId:ID!,$fieldName:String!,$first:Int!,$after:String){
    node(id:$itemId){ ... on ProjectV2Item { fieldValueByName(name:$fieldName){
      ${sourceConnectionSelection(input.kind)}
    } } }
  }`,
    () => ({
      itemId: input.itemId,
      fieldName: input.fieldName,
      ...pageVariables(options),
    }),
    (data) => {
      const value = z
        .object({
          node: z.object({
            fieldValueByName: z.object({
              field: z.object({ id: z.literal(input.fieldId) }),
              sources: sourcePageSchema,
            }),
          }),
        })
        .parse(data).node.fieldValueByName;
      return value.sources;
    }
  );
}

export type GitHubProjectPageOptions = { after?: string; pageSize?: number };
export const GitHubProjectSourceKind = {
  Labels: "labels",
  Users: "users",
  PullRequests: "pullRequests",
  Reviewers: "reviewers",
} as const;
export type GitHubProjectSourceKind =
  (typeof GitHubProjectSourceKind)[keyof typeof GitHubProjectSourceKind];
export type GitHubProjectReadOptions = {
  fieldsAfter?: string;
  itemsAfter?: string;
  repositoriesAfter?: string;
  pageSize?: number;
};
export type GitHubProjectPage<T> = {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};
export type GitHubProjectSourceRecord = z.infer<typeof sourceSchema>;
export type GitHubIssueProject = z.infer<typeof projectSchema>;
export type GitHubIssueProjectDetail = z.infer<
  typeof gitHubIssueProjectDetailSchema
>;
export type GitHubProjectItemFieldInput = {
  projectId: string;
  itemId: string;
  fieldId: string;
};
export type {
  GitHubProjectCustomFieldType,
  GitHubProjectFieldConfiguration,
  GitHubProjectFieldValue,
} from "@repo/api/src/types/github-issue-sync";

const sourceMetadataSchema = z
  .object({
    url: z.url().optional(),
    createdAt: z.iso.datetime().optional(),
    updatedAt: z.iso.datetime().optional(),
  })
  .passthrough();
const identitySchema = sourceMetadataSchema.extend({ id: z.string().min(1) });
const sourceSchema = sourceMetadataSchema.extend({
  __typename: z.string().min(1),
  id: z.string().min(1).optional(),
  repository: sourceMetadataSchema.nullable().optional(),
  milestone: sourceMetadataSchema.nullable().optional(),
  pullRequests: z
    .object({ nodes: z.array(sourceMetadataSchema) })
    .passthrough()
    .nullable()
    .optional(),
});
const pageInfoSchema = z
  .object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() })
  .refine((value) => !value.hasNextPage || Boolean(value.endCursor));
const sourcePageSchema = z.object({
  nodes: z.array(sourceSchema),
  pageInfo: pageInfoSchema,
});
const projectSchema = identitySchema.extend({
  __typename: z.literal("ProjectV2"),
  title: z.string(),
  number: z.number().int().positive(),
  url: z.url(),
  closed: z.boolean(),
  shortDescription: z.string().nullable(),
  readme: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  owner: z
    .object({ id: z.string().min(1), login: z.string().optional() })
    .passthrough(),
});
const projectPageSchema = z.object({
  nodes: z.array(projectSchema),
  pageInfo: pageInfoSchema,
});
export const gitHubIssueProjectDetailSchema = projectSchema.extend({
  repositories: z
    .object({
      nodes: z.array(
        z.object({ id: z.string().min(1), nameWithOwner: z.string().min(1) })
      ),
      pageInfo: pageInfoSchema,
    })
    .optional(),
  fields: sourcePageSchema,
  items: z.object({
    nodes: z.array(
      identitySchema.extend({
        type: z.string(),
        isArchived: z.boolean(),
        content: sourceSchema.nullable(),
      })
    ),
    pageInfo: pageInfoSchema,
  }),
});
const pageSelection = "pageInfo { hasNextPage endCursor }";
const projectSelection = `__typename id title number url closed shortDescription readme updatedAt
  owner { __typename id ... on Organization { login } ... on User { login } }`;
const fieldSelection = `__typename
  ... on ProjectV2FieldCommon { id name dataType }
  ... on ProjectV2Field { isIssueField issueField { __typename ... on IssueFieldCommon { id name description dataType } } }
  ... on ProjectV2SingleSelectField { options { id name color description } }
  ... on ProjectV2MultiSelectField { options { id name color description } }
  ... on ProjectV2IterationField { configuration { duration startDay
    iterations { id title startDate duration } completedIterations { id title startDate duration }
  } }`;
const valueSelection = `__typename
  ... on ProjectV2ItemFieldValueCommon { id field { ${fieldSelection} } }
  ... on ProjectV2ItemFieldTextValue { text }
  ... on ProjectV2ItemFieldNumberValue { number }
  ... on ProjectV2ItemFieldDateValue { date }
  ... on ProjectV2ItemFieldSingleSelectValue { optionId name color description }
  ... on ProjectV2ItemFieldIterationValue { iterationId title startDate duration }
  ... on ProjectV2ItemFieldMultiSelectValue { options { id name color description } }
  ... on ProjectV2ItemFieldRepositoryValue { field { ${fieldSelection} } repository { id nameWithOwner url } }
  ... on ProjectV2ItemFieldMilestoneValue { field { ${fieldSelection} } milestone { id title number url } }
  ... on ProjectV2ItemFieldLabelValue { field { ${fieldSelection} } labels(first:100) { nodes { id name color } ${pageSelection} } }
  ... on ProjectV2ItemFieldUserValue { field { ${fieldSelection} } users(first:100) { nodes { id login } ${pageSelection} } }
  ... on ProjectV2ItemFieldPullRequestValue { field { ${fieldSelection} } pullRequests(first:100) { nodes { id number url } ${pageSelection} } }
  ... on ProjectV2ItemFieldReviewerValue { field { ${fieldSelection} } reviewers(first:100) {
    nodes { __typename ... on User { id login } ... on Team { id name slug } } ${pageSelection}
  } }
  ... on ProjectV2ItemIssueFieldValue { field { ${fieldSelection} } issueFieldValue { __typename
    ... on IssueFieldTextValue { id text:value }
    ... on IssueFieldNumberValue { id number:value }
    ... on IssueFieldDateValue { id date:value }
    ... on IssueFieldSingleSelectValue { id optionId name color description }
    ... on IssueFieldMultiSelectValue { id options { id name color description } }
  } }
`;

function pageSize(value = 100): number {
  return Math.max(1, Math.min(100, z.number().int().parse(value)));
}

function pageVariables(options: GitHubProjectPageOptions) {
  return { first: pageSize(options.pageSize), after: options.after };
}

async function queryProject<T>(
  octokit: Octokit,
  query: string,
  variables: () => Record<string, unknown>,
  parse: (data: unknown) => T
): Promise<GitHubProviderResult<T>> {
  try {
    const data: unknown = await octokit.graphql(query, variables());
    return { status: GitHubProviderResultStatus.Success, value: parse(data) };
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

function mutateProject<T>(
  octokit: Octokit,
  operation: string,
  inputType: string,
  input: object,
  resultKey: string | undefined,
  selection: string,
  schema: z.ZodType<T>
): Promise<GitHubProviderResult<T>> {
  const resultSelection = resultKey
    ? `${resultKey} { ${selection} }`
    : selection;
  return queryProject(
    octokit,
    `mutation($input:${inputType}!){
    ${operation}(input:$input){ ${resultSelection} }
  }`,
    () => ({ input }),
    (data) => {
      const body = z.record(z.string(), z.unknown()).parse(data)[operation];
      if (resultKey) {
        return schema.parse(
          z.record(z.string(), z.unknown()).parse(body)[resultKey]
        );
      }
      return schema.parse(body);
    }
  );
}

function sourceConnectionSelection(kind: GitHubProjectSourceKind): string {
  const selection = "field { ... on ProjectV2FieldCommon { id } }";
  switch (kind) {
    case GitHubProjectSourceKind.Labels:
      return `... on ProjectV2ItemFieldLabelValue { ${selection} sources:labels(first:$first,after:$after) {
        nodes { __typename id name color } ${pageSelection} } }`;
    case GitHubProjectSourceKind.Users:
      return `... on ProjectV2ItemFieldUserValue { ${selection} sources:users(first:$first,after:$after) {
        nodes { __typename id login } ${pageSelection} } }`;
    case GitHubProjectSourceKind.PullRequests:
      return `... on ProjectV2ItemFieldPullRequestValue { ${selection} sources:pullRequests(first:$first,after:$after) {
        nodes { __typename id number url } ${pageSelection} } }`;
    case GitHubProjectSourceKind.Reviewers:
      return `... on ProjectV2ItemFieldReviewerValue { ${selection} sources:reviewers(first:$first,after:$after) {
        nodes { __typename ... on User { id login } ... on Team { id name slug } } ${pageSelection} } }`;
    default:
      return "__typename";
  }
}

export function readRepositoryProjectOwnerWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string
) {
  return queryProject(
    octokit,
    "query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){id owner{id}}}",
    () => ({ owner, repo }),
    (data) =>
      z
        .object({
          repository: z.object({
            id: z.string().min(1),
            owner: z.object({ id: z.string().min(1) }),
          }),
        })
        .parse(data).repository
  );
}

export function listOwnerIssueProjectsWithProviderResult(
  octokit: Octokit,
  login: string,
  options: GitHubProjectPageOptions = {}
) {
  return queryProject(
    octokit,
    `query($login:String!,$first:Int!,$after:String){
    repositoryOwner(login:$login){id login
      ... on Organization {projectsV2(first:$first,after:$after){nodes{${projectSelection}} ${pageSelection}}}
      ... on User {projectsV2(first:$first,after:$after){nodes{${projectSelection}} ${pageSelection}}}
    }} `,
    () => ({ login, ...pageVariables(options) }),
    (data) =>
      z
        .object({
          repositoryOwner: z.object({
            id: z.string().min(1),
            login: z.string().min(1),
            projectsV2: projectPageSchema,
          }),
        })
        .parse(data).repositoryOwner
  );
}

export const gitHubProjectSourcePageSchema = sourcePageSchema;

const projectWebhookSchema = z.object({
  installation: z.object({ id: z.number().int().positive().safe() }),
  organization: z.object({ login: z.string().min(1) }),
  projects_v2: z.object({ node_id: z.string().min(1) }).optional(),
  projects_v2_item: z
    .object({
      project_node_id: z.string().min(1),
      content_node_id: z.string().nullable().optional(),
    })
    .optional(),
});
export function readGitHubProjectWebhook(raw: unknown) {
  const parsed = projectWebhookSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const value = parsed.data;
  const nodeId =
    value.projects_v2?.node_id ?? value.projects_v2_item?.project_node_id;
  if (!nodeId) {
    return null;
  }
  return {
    installationId: String(value.installation.id),
    accountLogin: value.organization.login,
    nodeId,
    ...(value.projects_v2_item?.content_node_id
      ? { contentNodeId: value.projects_v2_item.content_node_id }
      : {}),
  };
}

const initialValueSelection = valueSelection.replaceAll(
  "(first:100)",
  "(first:10)"
);

export function readIssueProjectCommandTargetsWithProviderResult(
  octokit: Octokit,
  input: { projectId: string; itemId?: string; fieldId?: string }
): Promise<GitHubProviderResult<GitHubProjectCommandTargets>> {
  return queryProject(
    octokit,
    `query($projectId:ID!,$itemId:ID!,$fieldId:ID!,$includeItem:Boolean!,$includeField:Boolean!){
    project:node(id:$projectId){... on ProjectV2{${projectSelection}}}
    item:node(id:$itemId) @include(if:$includeItem){... on ProjectV2Item{
      id type isArchived project{id} content{__typename ... on Issue{id} ... on PullRequest{id} ... on DraftIssue{id}}
    }}
    field:node(id:$fieldId) @include(if:$includeField){${fieldSelection} ... on ProjectV2FieldCommon{project{id}}}
  }`,
    () => ({
      projectId: input.projectId,
      itemId: input.itemId ?? input.projectId,
      fieldId: input.fieldId ?? input.projectId,
      includeItem: Boolean(input.itemId),
      includeField: Boolean(input.fieldId),
    }),
    (data) => projectCommandTargetsSchema.parse(data)
  );
}

const projectCommandTargetsSchema = z.object({
  project: projectSchema.nullable(),
  item: gitHubIssueProjectDetailSchema.shape.items.shape.nodes.element
    .extend({ project: identitySchema })
    .nullable()
    .optional(),
  field: sourceSchema
    .extend({ id: z.string().min(1), project: identitySchema })
    .nullable()
    .optional(),
});
export type GitHubProjectCommandTargets = z.infer<
  typeof projectCommandTargetsSchema
>;

export const gitHubProjectFieldInventorySchema =
  gitHubIssueProjectDetailSchema.omit({ items: true, repositories: true });
export type GitHubProjectFieldInventory = z.infer<
  typeof gitHubProjectFieldInventorySchema
>;

export function readIssueProjectFieldsWithProviderResult(
  octokit: Octokit,
  projectId: string,
  options: GitHubProjectPageOptions = {}
): Promise<GitHubProviderResult<GitHubProjectFieldInventory>> {
  return queryProject(
    octokit,
    `query($projectId:ID!,$first:Int!,$after:String){node(id:$projectId){... on ProjectV2{
  ${projectSelection} fields(first:$first,after:$after){nodes{${fieldSelection}} ${pageSelection}}
 }}}`,
    () => ({ projectId, ...pageVariables(options) }),
    (data) =>
      z.object({ node: gitHubProjectFieldInventorySchema }).parse(data).node
  );
}

export function projectItemFieldValueForPublication(
  raw: unknown
): GitHubProjectFieldValue | null {
  const outer = sourceSchema.nullish().parse(raw);
  if (!outer) {
    return null;
  }
  const parsed: Record<string, unknown> | null | undefined =
    outer.__typename === "ProjectV2ItemIssueFieldValue"
      ? issueFieldValueSchema.nullish().parse(outer.issueFieldValue)
      : outer;
  if (!parsed) {
    return null;
  }
  for (const key of ["text", "number", "date"]) {
    if (Object.hasOwn(parsed, key)) {
      return gitHubProjectFieldValueSchema.parse({ [key]: parsed[key] });
    }
  }
  if (typeof parsed.optionId === "string") {
    return gitHubProjectFieldValueSchema.parse({
      singleSelectOptionId: parsed.optionId,
    });
  }
  if (typeof parsed.iterationId === "string") {
    return gitHubProjectFieldValueSchema.parse({
      iterationId: parsed.iterationId,
    });
  }
  const options = z
    .array(z.object({ id: z.string().min(1) }))
    .safeParse(parsed.options);
  return options.success && options.data.length
    ? gitHubProjectFieldValueSchema.parse({
        multiSelectOptionIds: options.data.map((row) => row.id),
      })
    : null;
}

const issueFieldValueSchema = z.record(z.string(), z.unknown());
