import {
  GitHubIssueHierarchyLane,
  gitHubIssueHierarchySchema,
} from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  type Prisma,
  withDb,
} from "@repo/database";
import { readIssueHierarchyPage } from "@repo/github/issue-hierarchy";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { z } from "zod";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { jsonObjectSchema, parseJsonObject } from "@/lib/json-schema";
import { checkpointClaim, claimLeaseFence, holdClaim } from "./claim-fence";
import { githubIssueHierarchyProjection } from "./issue-hierarchy-projection";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const requestSchema = z.object({
  historical: z.boolean().optional(),
  artifactId: z.uuid(),
  lane: z.enum(GitHubIssueHierarchyLane),
  after: z.string().optional(),
  observedAt: z.iso.datetime().optional(),
  nodes: z.array(jsonObjectSchema).default([]),
  sourceComplete: z.boolean().default(false),
  projectionAfter: z.number().int().nonnegative().default(0),
  retractionAfter: z.uuid().optional(),
});

export const githubIssueHierarchyService = {
  read(organizationId: string, artifactId: string) {
    return withDb(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: {
          organizationId,
          artifactId,
          AND: [sourceVisibleIssueMirrorWhere(organizationId)],
        },
        select: { relations: true, state: true },
      });
      if (!mirror) {
        return null;
      }
      const hierarchy = gitHubIssueHierarchySchema.parse(
        parseJsonObject(mirror.relations)?.hierarchy ?? {}
      );
      const nodeIds = new Set<string>();
      for (const lane of Object.values(GitHubIssueHierarchyLane)) {
        for (const node of hierarchy[lane]?.nodes ?? []) {
          if (typeof node.id === "string") {
            nodeIds.add(node.id);
          }
        }
      }
      const nativeIds: Record<string, string> = {};
      const ids = [...nodeIds];
      for (let offset = 0; offset < ids.length; offset += 500) {
        const rows = await db.gitHubIssueMirror.findMany({
          where: {
            organizationId,
            nodeId: { in: ids.slice(offset, offset + 500) },
            AND: [sourceVisibleIssueMirrorWhere(organizationId)],
          },
          select: { nodeId: true, artifactId: true },
        });
        for (const row of rows) {
          nativeIds[row.nodeId] = row.artifactId;
        }
      }
      return gitHubIssueHierarchySchema.parse({
        ...hierarchy,
        nativeIds,
        state: mirror.state,
      });
    });
  },
  async execute(claim: GitHubSyncRequest) {
    const parsed = requestSchema.safeParse(claim.payload);
    if (!parsed.success) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.InvalidHierarchyRequest,
        300
      );
      return;
    }
    const input = parsed.data;
    const mirror = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          organization: { githubIssueSyncConfig: { enabled: true } },
          repository: {
            removedAt: null,
            installation: {
              organizationId: claim.organizationId,
              status: GitHubInstallationStatus.ACTIVE,
            },
          },
        },
        include: { repository: { include: { installation: true } } },
      })
    );
    if (!mirror) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.IssueUnavailable,
        300
      );
      return;
    }
    if (
      input.observedAt &&
      input.observedAt !== mirror.observedAt.toISOString()
    ) {
      await checkpoint(claim, {
        ...(input.historical ? { historical: true } : {}),
        artifactId: input.artifactId,
        lane: input.lane,
        observedAt: mirror.observedAt.toISOString(),
        nodes: [],
        sourceComplete: false,
        projectionAfter: 0,
      });
      return;
    }
    input.observedAt = mirror.observedAt.toISOString();
    if (!input.sourceComplete) {
      await readSourcePage(
        claim,
        input,
        mirror.nodeId,
        mirror.repository.installation.installationId
      );
      return;
    }
    const owned = await withDb((db) =>
      db.gitHubSyncRequest.findFirst({
        where: claimLeaseFence(claim),
      })
    );
    if (!owned) {
      return;
    }
    const projection = await githubIssueHierarchyProjection.project(
      claim.organizationId,
      mirror,
      input.lane,
      input.nodes,
      {
        offset: input.projectionAfter,
        limit: 25,
        retractAfter: input.retractionAfter,
        claim,
      }
    );
    if (projection.nextOffset !== undefined) {
      input.projectionAfter = projection.nextOffset;
      input.retractionAfter = projection.nextRetractionAfter;
      await checkpoint(claim, input);
      return;
    }
    await saveLane(claim, input.artifactId, input.lane, {
      nodes: input.nodes,
      complete: true,
      projected: projection.projected,
      unresolvedNodeIds: projection.unresolvedNodeIds,
    });
    if (!projection.projected) {
      await enqueueMissingIssues(
        claim,
        input.nodes,
        projection.unresolvedNodeIds
      );
      await githubSyncRequestQueue.reschedule(
        claim,
        projection.reason ?? GitHubSyncRequestReason.NativeHierarchyPending,
        30
      );
      return;
    }
    await githubSyncRequestQueue.settle(claim);
  },
};

function checkpoint(
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>
) {
  return withDb((db) => checkpointClaim(db, claim, claimLeaseFence, input));
}

function saveLane(
  claim: GitHubSyncRequest,
  artifactId: string,
  lane: GitHubIssueHierarchyLane,
  update: Prisma.JsonObject
) {
  return withDb.tx(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-issue-relations:${claim.organizationId}:${artifactId}`}, 0::bigint))`;
    if (!(await holdClaim(db, claim, claimLeaseFence))) {
      return;
    }
    await db.$executeRaw`SELECT id FROM github_issue_mirrors WHERE artifact_id=${artifactId}::uuid AND organization_id=${claim.organizationId}::uuid FOR UPDATE`;
    const mirror = await db.gitHubIssueMirror.findFirst({
      where: { organizationId: claim.organizationId, artifactId },
      select: { id: true, relations: true },
    });
    if (!mirror) {
      return;
    }
    const relations = parseJsonObject(mirror.relations) ?? {};
    const hierarchy = parseJsonObject(relations.hierarchy) ?? {};
    const previous = parseJsonObject(hierarchy[lane]) ?? { nodes: [] };
    const retained = Object.fromEntries(
      Object.entries(previous).filter(([key]) => key !== "unavailableReason")
    );
    const value = { ...retained, ...update };
    await db.gitHubIssueMirror.updateMany({
      where: { id: mirror.id, organizationId: claim.organizationId },
      data: {
        relations: { ...relations, hierarchy: { ...hierarchy, [lane]: value } },
      },
    });
  });
}

async function enqueueMissingIssues(
  claim: GitHubSyncRequest,
  nodes: Prisma.JsonObject[],
  missing: string[]
) {
  const facts = nodes
    .flatMap((row) => [
      row,
      parseJsonObject(row.canonical),
      parseJsonObject(row.duplicate),
    ])
    .filter((row): row is Prisma.JsonObject =>
      Boolean(row && typeof row.id === "string" && missing.includes(row.id))
    );
  for (const fact of facts) {
    if (fact.__typename && fact.__typename !== "Issue") {
      continue;
    }
    const repository = parseJsonObject(fact.repository);
    if (
      !(
        typeof repository?.nameWithOwner === "string" &&
        typeof fact.number === "number" &&
        Number.isSafeInteger(fact.number) &&
        fact.number > 0
      )
    ) {
      continue;
    }
    const fullName = repository.nameWithOwner;
    const scoped = await withDb((db) =>
      db.gitHubInstallationRepository.findFirst({
        where: {
          fullName: { equals: fullName, mode: "insensitive" },
          removedAt: null,
          installation: {
            organizationId: claim.organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
        select: { id: true },
      })
    );
    if (!scoped) {
      continue;
    }
    await githubSyncRequestQueue.enqueue(claim.organizationId, {
      subjectKey: scoped.id,
      operationKey: `hierarchy-target:${String(fact.id)}`,
      kind: GitHubSyncWorkKind.Issue,
      payload: { repositoryId: scoped.id, issueNumber: fact.number },
    });
  }
}

async function readSourcePage(
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>,
  nodeId: string,
  installationId: string
) {
  const client = await acquireInstallationClient(installationId);
  if (client.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(claim, client.status);
    return;
  }
  const result = await readIssueHierarchyPage(
    client.value,
    nodeId,
    input.lane,
    input.after
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await saveLane(claim, input.artifactId, input.lane, {
      complete: false,
      unavailableReason: result.status,
    });
    await githubSyncRequestQueue.reschedule(
      claim,
      result.status,
      "retryAfterSeconds" in result
        ? (result.retryAfterSeconds ?? undefined)
        : undefined
    );
    return;
  }
  const rows = new Map(input.nodes.map((row) => [String(row.id), row]));
  for (const row of result.value.nodes) {
    rows.set(row.id, jsonObjectSchema.parse(row));
  }
  input.nodes = [...rows.values()];
  input.sourceComplete = !result.value.pageInfo.hasNextPage;
  input.after = result.value.pageInfo.endCursor ?? undefined;
  await checkpoint(claim, input);
  return;
}
