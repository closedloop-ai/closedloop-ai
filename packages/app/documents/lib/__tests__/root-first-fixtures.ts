import { ArtifactType } from "@repo/api/src/types/artifact";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import type { ProjectStatus } from "@repo/api/src/types/project";
import type { SessionStatus } from "@repo/api/src/types/session-status";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  createMockDocument,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";

export function documentRow(
  id: string,
  status: string,
  type: DocumentType = DocumentType.Prd
): DocumentRowItem {
  return {
    kind: "document",
    data: {
      ...createMockDocument({ id, title: id, slug: id, type }),
      status,
    } as DocumentWithProject,
  };
}

export function issueRow(id: string, status: string): DocumentRowItem {
  return documentRow(id, status, DocumentType.Feature);
}

export function projectRow(id: string, status: ProjectStatus): DocumentRowItem {
  return {
    kind: "project",
    data: makeProject({ id, name: id, status }),
  };
}

export function branchRow(id: string, status: string): DocumentRowItem {
  return {
    kind: "branch",
    data: makeRawArtifact(ArtifactType.Branch, { id, name: id, status }),
  };
}

export function sessionRow(
  id: string,
  status: string,
  displayedSessionStatus?: string
): DocumentRowItem {
  return {
    kind: "session",
    data: makeRawArtifact(ArtifactType.Session, {
      id,
      name: id,
      status,
      ...(displayedSessionStatus !== undefined && {
        displayedSessionStatus: displayedSessionStatus as SessionStatus,
      }),
    }),
  };
}
