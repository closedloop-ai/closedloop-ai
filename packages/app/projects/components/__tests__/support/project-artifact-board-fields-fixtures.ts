import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import type { ArtifactCollaboratorEntry } from "@repo/api/src/types/artifact-collaborators";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import type {
  DetailedArtifact,
  DetailedTreeChild,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import type { RelatedSessionsBatchResponse } from "@repo/api/src/types/related-session";
import { documentRowFromArtifact } from "@repo/app/documents/lib/artifact-row-adapter";
import type { ProjectBoardFieldContext } from "@repo/app/projects/components/project-artifact-board-fields";
import {
  ArtifactBoardFieldSlot,
  type ArtifactBoardItem,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import {
  QueryClient,
  QueryObserver,
  type QueryObserverResult,
} from "@tanstack/react-query";

export const TIMESTAMP = new Date("2026-10-19T00:00:00.000Z");
export const ASSIGNEE = {
  avatarUrl: null,
  email: "ada@example.test",
  firstName: "Ada",
  id: "user-ada",
  lastName: "Lovelace",
};

export function artifact(
  overrides: Partial<DetailedArtifact>
): DetailedArtifact {
  return {
    assignee: null,
    assigneeId: null,
    createdAt: TIMESTAMP,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id: "artifact-1",
    name: "Artifact",
    organizationId: "org-1",
    priority: Priority.High,
    projectId: "project-1",
    slug: "ISS-1",
    sortOrder: 1,
    status: IssueStatus.InProgress,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

export function child(overrides: Partial<DetailedArtifact>): DetailedTreeChild {
  return {
    ...artifact(overrides),
    depth: 1,
    linkType: LinkType.Produces,
    parentId: "artifact-1",
  };
}

export function treeOf(
  roots: DetailedArtifact[],
  children: DetailedTreeChild[] = []
): ProjectTreeDetailsResponse {
  return {
    externalParents: [],
    nodes: roots.map((root, index) => ({
      children: index === 0 ? children : [],
      root,
    })),
  };
}

export function item(
  id: string,
  fieldValues: ArtifactBoardItem["fieldValues"] = {}
) {
  return {
    fieldValues,
    id,
    laneId: "lane",
    parentId: null,
    rootId: id,
    slug: "ISS-1",
    title: "Item",
    typeLabel: "Issue",
  } satisfies ArtifactBoardItem;
}

export function field(id: string) {
  return { id, label: id, slot: ArtifactBoardFieldSlot.Start } as const;
}

export type MetadataOverrides = {
  branchLoading?: boolean;
  documentLoading?: boolean;
  people?: Map<string, ArtifactCollaboratorEntry>;
  relatedLoading?: boolean;
  relatedResults?: RelatedSessionsBatchResponse["results"];
};

function queryResult<T>(
  data: T | undefined,
  loading: boolean
): QueryObserverResult<T, Error> {
  const client = new QueryClient();
  const observer = new QueryObserver<T, Error, T, T, string[]>(
    client,
    client.defaultQueryOptions({
      enabled: loading,
      gcTime: 0,
      initialData: loading ? undefined : data,
      queryFn: () => new Promise<T>(() => undefined),
      queryKey: ["project-board-fields-fixture"],
    })
  );
  const unsubscribe = observer.subscribe(() => undefined);
  const result = observer.getCurrentResult();
  unsubscribe();
  return result;
}

export function metadataOf(
  overrides: MetadataOverrides = {}
): ProjectBoardFieldContext["metadata"] {
  const noPeople = new Map<string, ArtifactCollaboratorEntry>();
  return {
    peopleByArtifactId: overrides.people ?? noPeople,
    peopleReads: {
      branches: queryResult(noPeople, overrides.branchLoading ?? false),
      deployments: queryResult(noPeople, false),
      documents: queryResult(noPeople, overrides.documentLoading ?? false),
      sessions: queryResult(noPeople, false),
    },
    relatedSessions: queryResult<RelatedSessionsBatchResponse>(
      { results: overrides.relatedResults ?? {} },
      overrides.relatedLoading ?? false
    ),
  };
}

export function contextOf(
  tree: ProjectTreeDetailsResponse,
  editHandlers: ProjectBoardFieldContext["editHandlers"] = {},
  metadataOverrides: MetadataOverrides = {}
): ProjectBoardFieldContext {
  const documentById = new Map(
    [...tree.nodes.flatMap((node) => [node.root, ...node.children])].flatMap(
      (candidate) => {
        const row = documentRowFromArtifact(candidate, null);
        return row ? [[candidate.id, row] as const] : [];
      }
    )
  );
  return {
    documentById,
    editHandlers,
    metadata: metadataOf(metadataOverrides),
    treeData: tree,
  };
}
