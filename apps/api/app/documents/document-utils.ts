import {
  ArtifactType,
  normalizeArtifactSubtype,
} from "@repo/api/src/types/artifact";
import {
  type ArtifactRepositorySnapshot,
  type Document,
  type DocumentStatus,
  type DocumentType,
  type DocumentWithProject,
  SnapshotSource,
  type SourceLinkedPlanPolicy,
} from "@repo/api/src/types/document";
import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { gitHubIssueSourceSchema } from "@repo/api/src/types/github-issue-sync";
import type { BasicUser } from "@repo/api/src/types/user";
import type {
  GitHubIssueMirror,
  Prisma,
  Artifact as PrismaArtifact,
  DocumentDetail as PrismaDocumentDetail,
  Priority as PrismaPriority,
} from "@repo/database";
import { nanoid } from "nanoid";
import {
  mapTagRelations,
  TAG_RELATION_INCLUDE,
} from "@/app/tags/tag-projection-select";
import { basicUserSelect } from "@/lib/db-utils";
import { sourceVisibleProjectWhere } from "@/lib/github/source-access";
import { buildDocumentStatusMutation } from "./document-status-mutation-capability";
import { parseStoredSnapshot } from "./repository-snapshot-helpers";

const EMPTY_REPOSITORY_SNAPSHOT: ArtifactRepositorySnapshot = {
  repositories: [],
  source: SnapshotSource.None,
};

export function generateSlug(): string {
  return nanoid(14);
}

export type ArtifactWithDocumentDetail = PrismaArtifact & {
  assignee: BasicUser | null;
  createdBy: BasicUser | null;
  document: (PrismaDocumentDetail & { approver: BasicUser | null }) | null;
  githubIssueMirror?:
    | (Omit<
        GitHubIssueMirror,
        "source" | "relations" | "confirmed" | "conflict"
      > &
        Partial<
          Pick<
            GitHubIssueMirror,
            "source" | "relations" | "confirmed" | "conflict"
          >
        > & {
          repository: { fullName: string };
          projects: {
            projectId: string;
            project: { name: string; teams: { teamId: string }[] };
          }[];
        })
    | null;
};

export function toDocument(artifact: ArtifactWithDocumentDetail): Document {
  const detail = artifact.document;
  const repositorySnapshot =
    parseStoredSnapshot(detail?.repositorySnapshot) ??
    EMPTY_REPOSITORY_SNAPSHOT;
  return {
    ...sourceMetadata(artifact),
    id: artifact.id,
    organizationId: artifact.organizationId,
    projectId: artifact.projectId,
    type: normalizeArtifactSubtype(artifact.subtype!),
    title: artifact.name,
    slug: artifact.slug!,
    fileName: detail?.fileName ?? null,
    status: artifact.status as DocumentStatus,
    priority: artifact.priority,
    latestVersion: detail?.latestVersion ?? 1,
    createdById: artifact.createdById ?? "",
    createdBy: artifact.createdBy ?? null,
    assigneeId: artifact.assigneeId,
    assignee: artifact.assignee,
    dueDate: artifact.dueDate,
    approverId: detail?.approverId ?? null,
    approver: detail?.approver ?? null,
    repositorySnapshot,
    templateForType: detail?.templateForType
      ? normalizeArtifactSubtype(detail.templateForType)
      : null,
    sortOrder: artifact.sortOrder,
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
  };
}

export type DocumentPayloadInput = {
  type?: DocumentType;
  title?: string;
  slug?: string;
  status?: string;
  projectId?: string | null;
  priority?: PrismaPriority | null;
  assigneeId?: string | null;
  dueDate?: Date | null;
  sortOrder?: number | null;
  sourceLinkedPlanPolicy?: SourceLinkedPlanPolicy;
  fileName?: string | null;
  approverId?: string | null;
  templateForType?: DocumentType | null;
  latestVersion?: number;
  repositorySnapshot?: ArtifactRepositorySnapshot;
};

export type SplitDocumentPayload = {
  artifact: Prisma.ArtifactUncheckedUpdateInput;
  detail: Prisma.DocumentDetailUncheckedUpdateInput;
};

export function splitDocumentPayload(
  data: DocumentPayloadInput
): SplitDocumentPayload {
  const {
    title,
    type,
    fileName,
    approverId,
    templateForType,
    latestVersion,
    repositorySnapshot,
    sourceLinkedPlanPolicy: _sourceLinkedPlanPolicy,
    ...artifactRest
  } = data;
  const artifact: Prisma.ArtifactUncheckedUpdateInput = { ...artifactRest };
  if (title !== undefined) {
    artifact.name = title;
  }
  if (type !== undefined) {
    artifact.subtype = type;
    artifact.type = ArtifactType.Document;
  }
  const detail: Prisma.DocumentDetailUncheckedUpdateInput = {};
  if (fileName !== undefined) {
    detail.fileName = fileName;
  }
  if (approverId !== undefined) {
    detail.approverId = approverId;
  }
  if (templateForType !== undefined) {
    detail.templateForType = templateForType;
  }
  if (latestVersion !== undefined) {
    detail.latestVersion = latestVersion;
  }
  if (repositorySnapshot !== undefined) {
    detail.repositorySnapshot = repositorySnapshot;
  }
  return { artifact, detail };
}

export const documentIncludeWithUser = {
  githubIssueMirror: {
    include: {
      repository: { select: { fullName: true } },
      projects: {
        where: { installation: { status: GitHubInstallationStatus.Active } },
        select: {
          projectId: true,
          project: {
            select: {
              name: true,
              teams: { select: { teamId: true }, take: 1 },
            },
          },
        },
      },
    },
  },
  assignee: basicUserSelect,
  createdBy: basicUserSelect,
  document: {
    include: {
      approver: basicUserSelect,
    },
  },
} as const;

export const documentIncludeWithContext = {
  project: {
    where: sourceVisibleProjectWhere(),
    select: {
      id: true,
      organizationId: true,
      name: true,
      teams: {
        select: {
          team: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        take: 1,
      },
    },
  },
  tagArtifacts: {
    include: TAG_RELATION_INCLUDE,
  },
  ...documentIncludeWithUser,
} as const;

export const documentListIncludeWithContext = {
  ...documentIncludeWithContext,
  githubIssueMirror: {
    ...documentIncludeWithUser.githubIssueMirror,
    omit: { source: true, relations: true, confirmed: true, conflict: true },
  },
} as const;

export type RawDocumentWithContext = PrismaArtifact & {
  assignee: BasicUser | null;
  createdBy: BasicUser | null;
  document:
    | (PrismaDocumentDetail & {
        approver: BasicUser | null;
        versions?: { content: string | null }[];
      })
    | null;
  project: {
    id: string;
    organizationId: string;
    name: string;
    teams: { team: { id: string; name: string } }[];
  } | null;
  tagArtifacts?: Array<{ tag: { id: string; name: string; color: string } }>;
};

export function toDocumentWithProject(
  artifact: RawDocumentWithContext
): DocumentWithProject {
  const base = toDocument(artifact);

  return {
    ...base,
    statusMutation: buildDocumentStatusMutation(base.type),
    project: artifact.project
      ? {
          id: artifact.project.id,
          name: artifact.project.name,
          teams: artifact.project.teams.map(
            (pt: { team: { id: string; name: string } }) => pt.team
          ),
        }
      : null,
    tags: mapTagRelations(artifact.tagArtifacts ?? []),
  };
}

function sourceMetadata(artifact: ArtifactWithDocumentDetail) {
  const mirror = artifact.githubIssueMirror;
  if (!mirror) {
    return {};
  }
  return {
    githubSource: gitHubIssueSourceSchema.parse({
      host: mirror.host,
      nodeId: mirror.nodeId,
      repositoryId: mirror.repositoryId,
      repositoryFullName: mirror.repository.fullName,
      number: mirror.number,
      providerMetadata: mirror.source,
      providerRelations: mirror.relations,
      ...sourceIssueState(mirror.source),
      url: mirror.url,
      projectIds: mirror.projects.map((project) => project.projectId),
      projects: mirror.projects.map((project) => ({
        id: project.projectId,
        name: project.project.name,
        ...(project.project.teams[0]
          ? { teamId: project.project.teams[0].teamId }
          : {}),
      })),
      projectsComplete: mirror.projectsComplete,
      state: mirror.state,
    }),
  };
}

function sourceIssueState(source: Prisma.JsonValue | undefined) {
  if (!(source && typeof source === "object" && !Array.isArray(source))) {
    return {};
  }
  return {
    ...(typeof source.state === "string" ? { issueState: source.state } : {}),
    ...(source.state_reason === null || typeof source.state_reason === "string"
      ? { stateReason: source.state_reason }
      : {}),
  };
}
