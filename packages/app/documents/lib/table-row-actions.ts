import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { toRowItem } from "@repo/app/documents/components/table/document-tree";
import { isDocumentRowItem } from "@repo/app/documents/components/table/row-type-registry";
import type { DeleteRowCall } from "@repo/app/documents/hooks/use-delete-row-item";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { deleteSelectedRows } from "@repo/app/shared/bulk-actions/delete-selected-rows";

export type MovableEntity = { id: string; projectId?: string | null };

export type MoveResolution =
  | { kind: "bulk"; entities: MovableEntity[] }
  | { kind: "single"; entity: MovableEntity }
  | { kind: "none" };

export function computeMoveEntities(
  item: DocumentRowItem,
  treeData: ProjectTreeResponse | null | undefined
): MoveResolution {
  if (!isDocumentRowItem(item)) {
    return { kind: "none" };
  }
  const descendantIds = collectDescendantIds(item.data.id, treeData ?? null);
  if (descendantIds.length > 0) {
    const entities: MovableEntity[] = [
      { id: item.data.id, projectId: item.data.projectId },
      ...descendantIds.map((id) => ({ id })),
    ];
    return { kind: "bulk", entities };
  }
  return {
    kind: "single",
    entity: { id: item.data.id, projectId: item.data.projectId },
  };
}

function collectDescendantIds(
  rootId: string,
  treeData: ProjectTreeResponse | null
): string[] {
  if (!treeData) {
    return [];
  }
  const node = treeData.nodes.find(
    (n) => n.root.id === rootId || n.children.some((c) => c.id === rootId)
  );
  if (!node) {
    return [];
  }
  const descendants: string[] = [];
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const parentId = queue.shift();
    for (const child of node.children) {
      if (child.parentId === parentId) {
        descendants.push(child.id);
        queue.push(child.id);
      }
    }
  }
  return descendants;
}

export function collectBulkMoveEntities(
  selectedIds: Set<string>,
  documents: DocumentRowData[]
): MovableEntity[] {
  const entities: MovableEntity[] = [];
  for (const id of selectedIds) {
    const doc = documents.find((d) => d.id === id);
    if (doc) {
      entities.push({ id: doc.id, projectId: doc.projectId });
    }
  }
  return entities;
}

export function runBulkDelete(
  pendingIds: Set<string>,
  documents: DocumentRowData[],
  performDelete: RowDelete
) {
  const byId = new Map(documents.map((document) => [document.id, document]));
  return deleteSelectedRows([...pendingIds], (id) => {
    const document = byId.get(id);
    return document
      ? performDelete(toRowItem(document), { silent: true })
      : Promise.resolve(false);
  });
}

export type RowDelete = (
  item: DocumentRowItem,
  call?: DeleteRowCall
) => Promise<boolean>;

export function findMergeCandidates(
  selectedIds: Set<string>,
  documents: DocumentRowData[]
): [DocumentRowData, DocumentRowData] | null {
  if (selectedIds.size !== 2) {
    return null;
  }
  const ids = Array.from(selectedIds);
  const d1 = documents.find((d) => d.id === ids[0]);
  const d2 = documents.find((d) => d.id === ids[1]);
  if (d1 && d2) {
    return [d1, d2];
  }
  return null;
}
