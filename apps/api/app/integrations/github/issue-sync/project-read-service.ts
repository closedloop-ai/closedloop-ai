import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import {
  GitHubProjectSourceKind,
  gitHubIssueProjectDetailSchema,
  gitHubProjectSourcePageSchema,
  readIssueProjectFieldSourcesWithProviderResult,
  readIssueProjectItemFieldValuesWithProviderResult,
  readIssueProjectWithProviderResult,
} from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { z } from "zod";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import {
  checkpointClaim,
  claimGenerationFence,
  holdClaim,
} from "./claim-fence";
import { githubProjectImportService } from "./project-import-service";
import { retryProviderFailure } from "./provider-failure-retry";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const ProjectReadStage = {
  Project: "project",
  Values: "values",
  Sources: "sources",
  Import: "import",
} as const;
const sourceSchema =
  gitHubIssueProjectDetailSchema.shape.fields.shape.nodes.element;
const sourceTaskSchema = z.object({
  itemIndex: z.number().int().nonnegative(),
  valueIndex: z.number().int().nonnegative(),
  itemId: z.string().min(1),
  fieldId: z.string().min(1),
  fieldName: z.string().min(1),
  kind: z.enum(GitHubProjectSourceKind),
  after: z.string().optional(),
});
const projectReadSchema = z.object({
  historical: z.boolean().optional(),
  repositoryId: z.uuid().optional(),
  installationId: z.uuid().optional(),
  projectId: z.string().min(1),
  stage: z.enum(ProjectReadStage).default(ProjectReadStage.Project),
  fieldsAfter: z.string().optional(),
  itemsAfter: z.string().optional(),
  repositoriesAfter: z.string().optional(),
  snapshot: gitHubIssueProjectDetailSchema.optional(),
  values: z.array(z.array(sourceSchema)).default([]),
  valuesItemIndex: z.number().int().nonnegative().default(0),
  valuesAfter: z.string().optional(),
  sources: z.array(sourceTaskSchema).default([]),
});
type ProjectRead = z.infer<typeof projectReadSchema>;

export const githubProjectReadService = {
  async execute(claim: GitHubSyncRequest) {
    const parsed = projectReadSchema.safeParse(claim.payload);
    if (!parsed.success) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.InvalidProjectReadPayload,
        300
      );
      return;
    }
    const input = parsed.data;
    const repository = input.repositoryId
      ? await withDb((db) =>
          db.gitHubInstallationRepository.findFirst({
            where: {
              id: input.repositoryId,
              removedAt: null,
              installation: {
                organizationId: claim.organizationId,
                status: GitHubInstallationStatus.ACTIVE,
              },
            },
            include: { installation: true },
          })
        )
      : null;
    const installation =
      repository?.installation ??
      (input.installationId
        ? await withDb((db) =>
            db.gitHubInstallation.findFirst({
              where: {
                id: input.installationId,
                organizationId: claim.organizationId,
                status: GitHubInstallationStatus.ACTIVE,
              },
            })
          )
        : null);
    if (!installation) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.RepositoryUnavailable,
        300
      );
      return;
    }
    if (input.stage === ProjectReadStage.Import) {
      await importSnapshot(claim, input);
      return;
    }
    const client = await acquireInstallationClient(installation.installationId);
    if (client.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(claim, client.status);
      return;
    }
    if (input.stage === ProjectReadStage.Project) {
      await readProjectPage(claim, input, client.value);
    } else if (input.stage === ProjectReadStage.Values) {
      await readValuesPage(claim, input, client.value);
    } else {
      await readSourcePage(claim, input, client.value);
    }
  },
};

type InstallationClient = Extract<
  Awaited<ReturnType<typeof acquireInstallationClient>>,
  { status: typeof GitHubProviderResultStatus.Success }
>["value"];

async function readProjectPage(
  claim: GitHubSyncRequest,
  input: ProjectRead,
  client: InstallationClient
) {
  const result = await readIssueProjectWithProviderResult(
    client,
    input.projectId,
    input
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryProviderFailure(claim, result);
    return;
  }
  if (input.snapshot && input.snapshot.updatedAt !== result.value.updatedAt) {
    await checkpoint(claim, {
      ...projectReadSchema.parse({
        repositoryId: input.repositoryId,
        projectId: input.projectId,
        installationId: input.installationId,
        ...(input.historical ? { historical: true } : {}),
      }),
    });
    return;
  }
  const fields = result.value.fields;
  const items = result.value.items;
  input.snapshot = {
    ...result.value,
    repositories: result.value.repositories
      ? {
          ...result.value.repositories,
          nodes: mergeSourceRows(
            input.snapshot?.repositories?.nodes ?? [],
            result.value.repositories.nodes
          ),
        }
      : undefined,
    fields: {
      ...fields,
      nodes: mergeSourceRows(input.snapshot?.fields.nodes ?? [], fields.nodes),
    },
    items: {
      ...items,
      nodes: mergeSourceRows(input.snapshot?.items.nodes ?? [], items.nodes),
    },
  };
  input.fieldsAfter = fields.pageInfo.endCursor ?? input.fieldsAfter;
  input.itemsAfter = items.pageInfo.endCursor ?? input.itemsAfter;
  input.repositoriesAfter =
    result.value.repositories?.pageInfo.endCursor ?? input.repositoriesAfter;
  if (
    !(
      fields.pageInfo.hasNextPage ||
      items.pageInfo.hasNextPage ||
      result.value.repositories?.pageInfo.hasNextPage
    )
  ) {
    input.stage =
      items.nodes.length || input.snapshot.items.nodes.length
        ? ProjectReadStage.Values
        : ProjectReadStage.Import;
  }
  await checkpoint(claim, input);
}

async function readValuesPage(
  claim: GitHubSyncRequest,
  input: ProjectRead,
  client: InstallationClient
) {
  if (!input.valuesAfter && consumeInitialValuePages(input)) {
    await checkpoint(claim, input);
    return;
  }
  const item = input.snapshot?.items.nodes[input.valuesItemIndex];
  if (!item) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.InvalidProjectItemCursor,
      300
    );
    return;
  }
  const result = await readIssueProjectItemFieldValuesWithProviderResult(
    client,
    item.id,
    { after: input.valuesAfter }
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryProviderFailure(claim, result);
    return;
  }
  input.values[input.valuesItemIndex] = mergeSourceRows(
    input.values[input.valuesItemIndex] ?? [],
    result.value.nodes
  );
  if (result.value.pageInfo.hasNextPage) {
    input.valuesAfter = result.value.pageInfo.endCursor ?? undefined;
  } else {
    const tasks = sourceTasks(input, item.id);
    if (!tasks) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.InvalidProjectSourceValue,
        300
      );
      return;
    }
    input.sources.push(...tasks);
    input.valuesItemIndex += 1;
    input.valuesAfter = undefined;
    if (input.valuesItemIndex === input.snapshot?.items.nodes.length) {
      input.stage = input.sources.length
        ? ProjectReadStage.Sources
        : ProjectReadStage.Import;
    }
  }
  await checkpoint(claim, input);
}

async function readSourcePage(
  claim: GitHubSyncRequest,
  input: ProjectRead,
  client: InstallationClient
) {
  const task = input.sources[0];
  if (!task) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.InvalidProjectSourceCursor,
      300
    );
    return;
  }
  const result = await readIssueProjectFieldSourcesWithProviderResult(
    client,
    task,
    { after: task.after }
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryProviderFailure(claim, result);
    return;
  }
  const value = input.values[task.itemIndex]?.[task.valueIndex];
  const connection = z
    .object({
      nodes: z.array(z.object({ id: z.string().optional() }).passthrough()),
    })
    .passthrough()
    .safeParse(value?.[task.kind]);
  if (!(value && connection.success)) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.InvalidProjectSourceValue,
      300
    );
    return;
  }
  value[task.kind] = {
    nodes: mergeSourceRows(connection.data.nodes, result.value.nodes),
    pageInfo: result.value.pageInfo,
  };
  if (result.value.pageInfo.hasNextPage) {
    task.after = result.value.pageInfo.endCursor ?? undefined;
  } else {
    input.sources.shift();
    if (!input.sources.length) {
      input.stage = ProjectReadStage.Import;
    }
  }
  await checkpoint(claim, input);
}

function sourceTasks(input: ProjectRead, itemId: string) {
  const tasks: z.infer<typeof sourceTaskSchema>[] = [];
  for (const [valueIndex, value] of (
    input.values[input.valuesItemIndex] ?? []
  ).entries()) {
    for (const kind of Object.values(GitHubProjectSourceKind)) {
      if (value[kind] === undefined) {
        continue;
      }
      const connection = z
        .object({
          nodes: z.array(z.object({ id: z.string().optional() }).passthrough()),
          pageInfo: z.object({
            hasNextPage: z.boolean(),
            endCursor: z.string().nullable(),
          }),
        })
        .safeParse(value[kind]);
      if (!connection.success) {
        return null;
      }
      if (!connection.data.pageInfo.hasNextPage) {
        continue;
      }
      const field = z
        .object({ id: z.string().min(1), name: z.string().min(1) })
        .safeParse(value.field);
      const after = connection.data.pageInfo.endCursor;
      if (!(field.success && after)) {
        return null;
      }
      tasks.push({
        itemIndex: input.valuesItemIndex,
        valueIndex,
        itemId,
        fieldId: field.data.id,
        fieldName: field.data.name,
        kind,
        after,
      });
    }
  }
  return tasks;
}

async function importSnapshot(claim: GitHubSyncRequest, input: ProjectRead) {
  if (
    !input.snapshot ||
    input.snapshot.fields.pageInfo.hasNextPage ||
    input.snapshot.items.pageInfo.hasNextPage ||
    input.snapshot.repositories?.pageInfo.hasNextPage ||
    input.snapshot.id !== input.projectId ||
    input.values.length !== input.snapshot.items.nodes.length ||
    input.sources.length > 0
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.IncompleteProjectSnapshot,
      300
    );
    return;
  }
  const snapshot = {
    ...input.snapshot,
    items: {
      ...input.snapshot.items,
      nodes: input.snapshot.items.nodes.map((item, index) => ({
        ...item,
        fieldValues: {
          nodes: input.values[index] ?? [],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      })),
    },
  };
  await withDb.tx(async (db) => {
    if (!(await holdClaim(db, claim, claimGenerationFence))) {
      return;
    }
    const mirror = await githubProjectImportService.import(
      claim.organizationId,
      input.repositoryId,
      snapshot,
      ...(input.installationId ? [input.installationId] : [])
    );
    if (!mirror) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.ProjectTeamMappingRequired,
        300
      );
      return;
    }
    await githubSyncRequestQueue.enqueueLatest(claim.organizationId, {
      subjectKey: `project:${mirror.projectId}`,
      operationKey: `project-fields:${mirror.id}`,
      kind: GitHubSyncWorkKind.ProjectFields,
      payload: {
        projectMirrorId: mirror.id,
        ...(input.historical ? { historical: true } : {}),
      },
    });
    await githubSyncRequestQueue.settle(claim);
  });
}

async function checkpoint(claim: GitHubSyncRequest, input: ProjectRead) {
  await withDb((db) => checkpointClaim(db, claim, claimGenerationFence, input));
}

function mergeSourceRows<T extends { id?: string }>(prior: T[], incoming: T[]) {
  const rows = new Map(prior.map((row) => [sourceKey(row), row]));
  for (const row of incoming) {
    rows.set(sourceKey(row), row);
  }
  return [...rows.values()];
}

function sourceKey(value: { id?: string }) {
  if (value.id) {
    return value.id;
  }
  const field = z
    .object({ field: z.object({ id: z.string() }) })
    .safeParse(value);
  return field.success ? field.data.field.id : JSON.stringify(value);
}

function consumeInitialValuePages(input: ProjectRead) {
  let advanced = false;
  while (input.valuesItemIndex < (input.snapshot?.items.nodes.length ?? 0)) {
    const item = input.snapshot?.items.nodes[input.valuesItemIndex];
    if (!item) {
      break;
    }
    const page = gitHubProjectSourcePageSchema.safeParse(item.fieldValues);
    if (!page.success || page.data.pageInfo.hasNextPage) {
      break;
    }
    input.values[input.valuesItemIndex] = page.data.nodes;
    const tasks = sourceTasks(input, item.id);
    if (!tasks) {
      break;
    }
    input.sources.push(...tasks);
    input.valuesItemIndex += 1;
    advanced = true;
  }
  if (
    advanced &&
    input.valuesItemIndex === input.snapshot?.items.nodes.length
  ) {
    input.stage = input.sources.length
      ? ProjectReadStage.Sources
      : ProjectReadStage.Import;
  }
  return advanced;
}
