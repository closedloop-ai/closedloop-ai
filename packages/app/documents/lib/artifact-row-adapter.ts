import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  type ArtifactStatus,
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import type {
  DetailedArtifact,
  DetailedTreeChild,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { z } from "zod";

export type DocumentRowData = Pick<
  DocumentWithProject,
  | "id"
  | "slug"
  | "title"
  | "type"
  | "status"
  | "priority"
  | "assigneeId"
  | "assignee"
  | "dueDate"
  | "createdAt"
  | "updatedAt"
  | "projectId"
  | "sortOrder"
  | "statusMutation"
  | "tags"
  | "project"
> & {
  rawStatus?: string | null;
};

const SUBTYPE_TO_DOCUMENT_TYPE: Record<ArtifactSubtype, DocumentType> = {
  [ArtifactSubtype.Prd]: DocumentType.Prd,
  [ArtifactSubtype.ImplementationPlan]: DocumentType.ImplementationPlan,
  [ArtifactSubtype.Feature]: DocumentType.Feature,
  [ArtifactSubtype.Template]: DocumentType.Template,
  [ArtifactSubtype.Doc]: DocumentType.Doc,
};

export function documentTypeFromSubtype(
  subtype: ArtifactSubtype
): DocumentType {
  return SUBTYPE_TO_DOCUMENT_TYPE[subtype];
}

const documentStatusSchema = z.enum(DocumentStatus);
const issueStatusSchema = z.enum(IssueStatus);

function parseStatusForSubtype(
  subtype: ArtifactSubtype,
  rawStatus: string
): ArtifactStatus {
  if (subtype === ArtifactSubtype.Feature) {
    const parsed = issueStatusSchema.safeParse(rawStatus);
    return parsed.success ? parsed.data : IssueStatus.Backlog;
  }
  const parsed = documentStatusSchema.safeParse(rawStatus);
  return parsed.success ? parsed.data : DocumentStatus.Draft;
}

export function documentRowFromArtifact(
  artifact: DetailedArtifact | DetailedTreeChild,
  project: DocumentRowData["project"]
): DocumentRowData | null {
  if (artifact.type !== ArtifactType.Document || !artifact.subtype) {
    return null;
  }
  return {
    id: artifact.id,
    slug: artifact.slug ?? "",
    title: artifact.name,
    type: documentTypeFromSubtype(artifact.subtype),
    status: parseStatusForSubtype(artifact.subtype, artifact.status),
    rawStatus: artifact.status,
    priority: artifact.priority,
    assigneeId: artifact.assigneeId,
    assignee: artifact.assignee,
    dueDate: artifact.dueDate,
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
    projectId: artifact.projectId,
    sortOrder: artifact.sortOrder,
    ...(artifact.statusMutation && { statusMutation: artifact.statusMutation }),
    ...(artifact.tags && { tags: artifact.tags }),
    project,
  };
}

export function documentRowStatusEvidence(
  row: Pick<DocumentRowData, "rawStatus" | "status">
): string | null {
  return row.rawStatus === undefined ? row.status : row.rawStatus;
}

export function collectDocumentRowsFromTree(
  tree: ProjectTreeDetailsResponse | undefined,
  project: DocumentRowData["project"]
): DocumentRowData[] {
  if (!tree) {
    return [];
  }
  const seen = new Set<string>();
  const rows: DocumentRowData[] = [];
  for (const node of tree.nodes) {
    for (const artifact of [node.root, ...node.children]) {
      if (seen.has(artifact.id)) {
        continue;
      }
      seen.add(artifact.id);
      const row = documentRowFromArtifact(artifact, project);
      if (row) {
        rows.push(row);
      }
    }
  }
  rows.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  return rows;
}
