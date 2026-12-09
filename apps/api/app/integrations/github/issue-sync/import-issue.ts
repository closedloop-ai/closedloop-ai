import { isDeepStrictEqual } from "node:util";
import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
  buildStatusChangeSnapshots,
} from "@repo/api/src/types/artifact-activity";
import {
  type ArtifactStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { githubIssueStatusTransition } from "@repo/api/src/types/github-issue-status";
import {
  GitHubIssueHierarchyLane,
  GitHubIssueRelationLane,
  GitHubIssueSyncState,
} from "@repo/api/src/types/github-issue-sync";
import { NotificationType } from "@repo/api/src/types/notification";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import {
  GitHubInstallationStatus,
  type GitHubIssueMirror,
  Prisma,
  withDb,
} from "@repo/database";
import {
  issuePublicationMarker,
  stripIssuePublicationFooter,
} from "@repo/github/issue-publication-body";
import { readGitHubIssueSourceIdentity } from "@repo/github/issue-source-identity";
import { gitHubIssuePayloadSchema } from "@repo/github/issues";
import { z } from "zod";
import { artifactActivityService } from "@/app/documents/artifact-activity-service";
import { blockedDependentUnblockService } from "@/app/documents/blocked-dependent-unblock-service";
import {
  createDocumentRecord,
  indexDocumentProjection,
} from "@/app/documents/document-service";
import {
  type ArtifactWithDocumentDetail,
  documentIncludeWithUser,
  toDocument,
} from "@/app/documents/document-utils";
import { documentVersionService } from "@/app/documents/document-version-service";
import { resetDocumentRoom } from "@/app/documents/room-utils";
import { githubSyncNotificationService } from "@/app/notifications/service/github-sync-events";
import { searchIndexService } from "@/app/search/search-index-service";
import { parseJsonObject } from "@/lib/json-schema";
import { resolveSourceIssueAssignee } from "./assignee-mapping";
import { importIssueTags } from "./issue-tag-import";
import { mergeGitHubFields } from "./merge";
import { adoptPendingIssuePublication } from "./pending-publication-adoption";
import { githubSyncRequestQueue } from "./request-queue";
import { githubIssueStatusMappingService } from "./status-mapping-service";
import { GitHubSyncWorkKind } from "./work-kind";

export async function importGitHubIssue(
  organizationId: string,
  repositoryId: string,
  raw: unknown,
  effects?: {
    defer: (effect: () => Promise<void>) => void;
    historical?: boolean;
    publishedFromNative?: boolean;
  }
) {
  const source = gitHubIssuePayloadSchema.parse(raw);
  const identity = readGitHubIssueSourceIdentity(source);
  if (!identity) {
    throw new Error("Invalid GitHub issue source identity");
  }
  let statusChanged = false;
  let contentChanged = false;
  const result = await withDb.tx(async (db) => {
    const configuration = await readImportConfiguration(
      db,
      organizationId,
      repositoryId
    );
    if (!configuration) {
      return null;
    }
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-issue:${organizationId}:${source.node_id}`}, 0::bigint))`;
    const repository = await db.gitHubInstallationRepository.findFirst({
      where: {
        owner: { equals: identity.owner, mode: "insensitive" },
        name: { equals: identity.repo, mode: "insensitive" },
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      include: { installation: true },
    });
    if (!repository) {
      await restrictTransferredSource(db, organizationId, source);
      return null;
    }
    await adoptPendingIssuePublication(
      db,
      organizationId,
      repository.id,
      source
    );
    let existing = await db.gitHubIssueMirror.findUnique({
      where: {
        organizationId_host_nodeId: {
          organizationId,
          host: identity.host,
          nodeId: source.node_id,
        },
      },
    });
    if (existing) {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-conflict:${organizationId}:issue:${existing.artifactId}`},0::bigint))`;
      existing = await db.gitHubIssueMirror.findUnique({
        where: {
          organizationId_host_nodeId: {
            organizationId,
            host: identity.host,
            nodeId: source.node_id,
          },
        },
      });
    }
    if (skipIssueObservation(existing, source, repository.id)) {
      return null;
    }
    const imported = await importNativeIssueSnapshot(
      db,
      organizationId,
      repository,
      configuration,
      existing,
      source,
      effects?.historical ?? false,
      effects?.publishedFromNative ?? false
    );
    statusChanged = imported.statusChanged;
    contentChanged = imported.contentChanged;
    return imported.document;
  });
  if (result) {
    const committed = async () => {
      if (contentChanged) {
        await resetDocumentRoom(result);
      }
      indexDocumentProjection(result, undefined);
      if (statusChanged) {
        await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
          organizationId,
          changedArtifactIds: [result.id],
        });
      }
    };
    if (effects) {
      effects.defer(committed);
    } else {
      await committed();
    }
  }
  return result;
}

function confirmedFields(
  incoming: Prisma.JsonObject,
  base: Prisma.JsonValue | undefined,
  conflicts: Prisma.JsonObject
) {
  const confirmed = { ...incoming };
  if (base && typeof base === "object" && !Array.isArray(base)) {
    for (const field of Object.keys(conflicts)) {
      if (field in base) {
        confirmed[field] = base[field];
      }
    }
  }
  return confirmed;
}

async function writeNativeIssue(
  db: Prisma.TransactionClient,
  organizationId: string,
  actorId: string,
  local: ArtifactWithDocumentDetail | null,
  previousContent: string,
  repositoryFullName: string,
  source: z.infer<typeof gitHubIssuePayloadSchema>,
  merged: Prisma.JsonObject,
  status: ArtifactStatus
) {
  if (local) {
    await db.artifact.update({
      select: { id: true },
      where: { id: local.id, organizationId },
      data: {
        name: String(merged.title),
        status: String(merged.status),
        externalUrl: source.html_url,
        assigneeId:
          typeof merged.assigneeId === "string" ? merged.assigneeId : null,
      },
    });
    if (merged.body !== previousContent) {
      await documentVersionService.createVersion(
        local.id,
        organizationId,
        actorId,
        String(merged.body),
        undefined,
        { sourceIssueImport: true, publishLatest: true }
      );
    }
    return local.id;
  }
  const created = await createDocumentRecord(
    db,
    organizationId,
    actorId,
    {
      type: DocumentType.Feature,
      assigneeId:
        typeof merged.assigneeId === "string" ? merged.assigneeId : null,
      title: source.title,
      content: source.body ?? "",
      status,
      repositorySelection: { primary: { fullName: repositoryFullName } },
    },
    {
      allowMissingProject: true,
      defaultAssigneeToCreator: false,
      publishToGitHub: false,
    }
  );
  if (!created) {
    throw new Error("GitHub issue creation failed");
  }
  await db.artifact.updateMany({
    where: { id: created.id, organizationId },
    data: { externalUrl: source.html_url },
  });
  return created.id;
}

function normalizedIssueFields(
  source: z.infer<typeof gitHubIssuePayloadSchema>,
  status: ArtifactStatus,
  organizationId: string,
  artifactId?: string
) {
  const body = artifactId
    ? stripIssuePublicationFooter(
        source.body,
        issuePublicationMarker(organizationId, artifactId)
      )
    : (source.body ?? "");
  return { title: source.title, body, status };
}

function latestVersion(local: ArtifactWithDocumentDetail | null) {
  if (!local?.document) {
    return Promise.resolve(null);
  }
  return withDb((db) =>
    db.documentVersion.findFirst({
      where: {
        documentId: local.id,
        version: local.document!.latestVersion,
        documentDetail: { artifact: { organizationId: local.organizationId } },
      },
      select: { content: true },
    })
  );
}

function issueCoreBase(base: Prisma.JsonObject) {
  return {
    title: base.title,
    body: base.body,
    status: base.status,
    assigneeId: base.assigneeId,
  };
}

async function enqueueIssueEnrichment(
  organizationId: string,
  repositoryId: string,
  artifactId: string,
  updatedAt: string,
  historical: boolean
) {
  for (const lane of Object.values(GitHubIssueHierarchyLane)) {
    await githubSyncRequestQueue.enqueueLatest(organizationId, {
      subjectKey: repositoryId,
      operationKey: `issue-hierarchy:${artifactId}:${lane}`,
      kind: GitHubSyncWorkKind.IssueHierarchy,
      payload: {
        artifactId,
        lane,
        nodes: [],
        ...(historical ? { historical: true } : {}),
      },
    });
  }
  for (const lane of Object.values(GitHubIssueRelationLane)) {
    await githubSyncRequestQueue.enqueue(organizationId, {
      subjectKey: repositoryId,
      operationKey: `issue-relations:${artifactId}:${updatedAt}:${lane}`,
      kind: GitHubSyncWorkKind.IssueRelations,
      payload: {
        artifactId,
        lane,
        nodes: [],
        ...(historical ? { historical: true } : {}),
      },
    });
  }
  await githubSyncRequestQueue.enqueue(organizationId, {
    subjectKey: repositoryId,
    operationKey: `issue-projects:${artifactId}:${updatedAt}`,
    kind: GitHubSyncWorkKind.IssueProjectMembership,
    payload: {
      artifactId,
      projectMirrorIds: [],
      ...(historical ? { historical: true } : {}),
    },
  });
  await githubSyncRequestQueue.enqueue(organizationId, {
    subjectKey: repositoryId,
    operationKey: `issue-comments:${artifactId}:${updatedAt}`,
    kind: GitHubSyncWorkKind.CommentInventory,
    payload: { artifactId, page: 1, historical: true },
  });
}

function skipIssueObservation(
  existing: GitHubIssueMirror | null,
  source: z.infer<typeof gitHubIssuePayloadSchema>,
  repositoryId: string
) {
  if (!existing) {
    return false;
  }
  const observedAt = new Date(source.updated_at);
  if (existing.observedAt > observedAt) {
    return true;
  }
  if (
    existing.sourceAccessLostAt &&
    existing.url !== source.html_url &&
    existing.observedAt >= observedAt
  ) {
    return true;
  }
  return (
    !existing.sourceAccessLostAt &&
    existing.repositoryId === repositoryId &&
    existing.number === source.number &&
    existing.url === source.html_url &&
    isDeepStrictEqual(existing.source, source)
  );
}

async function restrictTransferredSource(
  db: Prisma.TransactionClient,
  organizationId: string,
  source: z.infer<typeof gitHubIssuePayloadSchema>
) {
  const existing = await db.gitHubIssueMirror.findFirst({
    where: {
      organizationId,
      host: "github.com",
      nodeId: source.node_id,
      observedAt: { lte: new Date(source.updated_at) },
    },
    select: { id: true, artifactId: true },
  });
  if (!existing) {
    return null;
  }
  await db.gitHubIssueMirror.updateMany({
    where: {
      id: existing.id,
      organizationId,
      observedAt: { lte: new Date(source.updated_at) },
    },
    data: {
      sourceAccessLostAt: new Date(),
      url: source.html_url,
      number: source.number,
      observedAt: new Date(source.updated_at),
    },
  });
  await searchIndexService.remove({
    organizationId,
    entityType: SearchEntityType.Document,
    entityId: existing.artifactId,
  });
}

function preserveNonCoreConflicts(
  existing: Prisma.JsonValue | undefined,
  core: Prisma.JsonObject
) {
  const conflicts: Prisma.JsonObject = {
    ...(parseJsonObject(existing) ?? {}),
    ...core,
  };
  for (const key of ["title", "body", "status", "assigneeId"]) {
    if (!Object.hasOwn(core, key)) {
      Reflect.deleteProperty(conflicts, key);
    }
  }
  return conflicts;
}

function reconcileCoreFields(
  local: ArtifactWithDocumentDetail | null,
  base: Prisma.JsonValue | undefined,
  incoming: Prisma.JsonObject,
  content: string
) {
  if (local && base && typeof base === "object" && !Array.isArray(base)) {
    return mergeGitHubFields(
      issueCoreBase(base),
      {
        title: local.name,
        body: content,
        status: local.status,
        assigneeId: local.assigneeId,
      },
      incoming
    );
  }
  return { merged: incoming, conflicts: {} };
}

async function readImportConfiguration(
  db: Prisma.TransactionClient,
  organizationId: string,
  repositoryId: string
) {
  const configuration = await db.gitHubIssueSyncConfig.findUnique({
    where: { organizationId },
  });
  if (!configuration?.enabled) {
    return null;
  }
  const origin = await db.gitHubInstallationRepository.findFirst({
    where: { id: repositoryId, installation: { organizationId } },
    select: { id: true },
  });
  return origin ? configuration : null;
}

function sourceStatusResolution(
  source: z.infer<typeof gitHubIssuePayloadSchema>,
  prior: unknown,
  repositoryId: string,
  mappings: unknown,
  existing: GitHubIssueMirror | null
) {
  const native = z.enum(IssueStatus).safeParse(prior);
  const previous = parseJsonObject(existing?.source);
  return githubIssueStatusMappingService.determineSource({
    source: {
      state: source.state,
      stateReason: source.state_reason,
      status: source.status,
    },
    ...(previous && typeof previous.state === "string"
      ? { previous: { state: previous.state, status: previous.status } }
      : {}),
    ...(native.success ? { prior: native.data } : {}),
    repositoryId,
    mappings: mappings ?? [],
    baseline: existing?.statusMappingBase,
  });
}

async function recordSourceStatusChange(
  db: Prisma.TransactionClient,
  organizationId: string,
  artifactId: string,
  before: string | undefined,
  after: string
) {
  if (before === undefined || before === after) {
    return false;
  }
  await artifactActivityService.recordActivityEvent(
    {
      organizationId,
      artifactId,
      actorType: ArtifactActivityActorType.System,
      actorId: null,
      action: ArtifactActivityAction.StatusChange,
      ...buildStatusChangeSnapshots({ before, after }),
    },
    db
  );
  return true;
}

async function importNativeIssueSnapshot(
  db: Prisma.TransactionClient,
  organizationId: string,
  repository: { id: string; fullName: string },
  configuration: NonNullable<
    Awaited<ReturnType<typeof readImportConfiguration>>
  >,
  existing: GitHubIssueMirror | null,
  source: z.infer<typeof gitHubIssuePayloadSchema>,
  historical: boolean,
  publishedFromNative: boolean
) {
  const actorId = configuration.configuredById;
  const local = existing
    ? await db.artifact.findFirst({
        where: { id: existing.artifactId, organizationId },
        include: documentIncludeWithUser,
      })
    : null;
  const priorVersion = await latestVersion(local);
  const statusResolution = sourceStatusResolution(
    source,
    local?.status,
    repository.id,
    configuration.statusMappings,
    existing
  );
  const status = statusResolution.status;
  const incoming = {
    ...normalizedIssueFields(
      source,
      status,
      organizationId,
      existing?.artifactId
    ),
    assigneeId: await resolveSourceIssueAssignee(
      db,
      organizationId,
      source.assignees ?? []
    ),
  };

  const base = publishedFromNative
    ? withUnpublishedFieldsFromSource(existing?.confirmed, incoming)
    : existing?.confirmed;
  const reconciliation = reconcileCoreFields(
    local,
    base,
    incoming,
    priorVersion?.content ?? ""
  );
  const artifactId = await writeNativeIssue(
    db,
    organizationId,
    actorId,
    local,
    priorVersion?.content ?? "",
    repository.fullName,
    source,
    reconciliation.merged,
    status
  );
  const statusChanged = await recordSourceStatusChange(
    db,
    organizationId,
    artifactId,
    local?.status,
    String(reconciliation.merged.status)
  );
  const confirmed = confirmedFields(incoming, base, reconciliation.conflicts);
  confirmed.labels = await importIssueTags(
    db,
    organizationId,
    artifactId,
    actorId,
    source.labels,
    base
  );
  const mirrorState = Object.keys(reconciliation.conflicts).length
    ? GitHubIssueSyncState.Conflict
    : GitHubIssueSyncState.Pending;
  const conflicts = preserveNonCoreConflicts(
    existing?.conflict,
    reconciliation.conflicts
  );
  const data = {
    repositoryId: repository.id,
    sourceAccessLostAt: null,
    number: source.number,
    url: source.html_url,
    source: JSON.parse(JSON.stringify(source)) as Prisma.InputJsonObject,
    confirmed,
    ...(statusResolution.baseline
      ? { statusMappingBase: statusResolution.baseline }
      : {}),
    state: sourceMirrorState(
      conflicts,
      Boolean(statusResolution.unavailable),
      mirrorState
    ),
    conflict: Object.keys(conflicts).length ? conflicts : Prisma.DbNull,
    observedAt: new Date(source.updated_at),
  };
  await db.gitHubIssueMirror.upsert({
    select: { id: true },
    where: {
      organizationId_host_nodeId: {
        organizationId,
        host: "github.com",
        nodeId: source.node_id,
      },
    },
    create: {
      ...data,
      organizationId,
      artifactId,
      host: "github.com",
      nodeId: source.node_id,
    },
    update: data,
  });
  await githubSyncNotificationService.activity(db, {
    organizationId,
    artifactId,
    eventKey: `github-issue-status:${source.node_id}:${source.updated_at}:${String(reconciliation.merged.status)}`,
    type: NotificationType.ArtifactStatusChange,
    occurredAt: new Date(source.updated_at),
    isInitialImport: !existing,
    isEcho:
      statusResolution.mappingOnlyChange === true ||
      reconciliation.merged.status === local?.status,
    payload: {
      snippet: githubIssueStatusTransition(
        local?.status ?? "",
        String(reconciliation.merged.status)
      ),
      previousStatus: local?.status ?? null,
      status: reconciliation.merged.status,
      sourceUrl: source.html_url,
    },
  });
  await enqueueIssueEnrichment(
    organizationId,
    repository.id,
    artifactId,
    source.updated_at,
    historical
  );
  const artifact = await db.artifact.findFirst({
    where: { id: artifactId, organizationId },
    include: documentIncludeWithUser,
  });
  return {
    document: artifact ? toDocument(artifact) : null,
    statusChanged,
    contentChanged:
      Boolean(local) &&
      reconciliation.merged.body !== (priorVersion?.content ?? ""),
  };
}
function sourceMirrorState(
  conflicts: Prisma.JsonObject,
  unavailable: boolean,
  fallback: GitHubIssueSyncState
) {
  if (Object.keys(conflicts).length) {
    return GitHubIssueSyncState.Conflict;
  }
  return unavailable ? GitHubIssueSyncState.Unavailable : fallback;
}

function withUnpublishedFieldsFromSource(
  base: Prisma.JsonValue | undefined,
  incoming: Prisma.JsonObject
): Prisma.JsonValue | undefined {
  const confirmed = parseJsonObject(base);
  return confirmed
    ? {
        ...confirmed,
        status: incoming.status ?? null,
        assigneeId: incoming.assigneeId ?? null,
      }
    : base;
}
