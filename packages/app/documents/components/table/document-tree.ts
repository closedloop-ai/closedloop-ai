import { type Artifact, ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import type {
  ArtifactHierarchyState,
  TreeChild,
  TreeNode,
} from "@repo/api/src/types/project-tree";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";

export function toRowItem(doc: DocumentRowData): DocumentRowItem {
  return { kind: "document", data: doc };
}

export function isFeatureDoc(doc: DocumentRowData): boolean {
  return doc.type === DocumentType.Feature;
}

export function isDocumentArtifact(artifact: Artifact): boolean {
  return artifact.type === ArtifactType.Document;
}

export function getItemTitle(item: DocumentRowItem): string {
  if (item.kind === "document") {
    return item.data.title;
  }
  return item.data.name;
}

export type DisplayGroup = {
  groupKey: string;
  root: DocumentRowItem;
  children: DocumentRowItem[];
};

function treeEntityToRowItem(
  entity: Artifact,
  documentMap: Map<string, DocumentRowData>,
  hierarchy?: ArtifactHierarchyState
): DocumentRowItem | null {
  switch (entity.type) {
    case ArtifactType.Document: {
      const doc = documentMap.get(entity.id);
      return doc ? { ...toRowItem(doc), hierarchy } : null;
    }
    case ArtifactType.Branch:
      return { data: entity, hierarchy, kind: "branch" };
    case ArtifactType.Session:
      return { data: entity, hierarchy, kind: "session" };

    case ArtifactType.Deployment:
      return null;

    case ArtifactType.StorybookStory:
      return null;
    default: {
      const unhandled: never = entity.type;
      return unhandled;
    }
  }
}

function buildNestedChildrenFromDFS(
  rootId: string,
  treeChildren: TreeChild[],
  documentMap: Map<string, DocumentRowData>,
  seenIds: Set<string>
): DocumentRowItem[] {
  const itemsById = new Map<string, DocumentRowItem>();
  for (const child of treeChildren) {
    if (itemsById.has(child.id)) {
      continue;
    }
    const childItem = treeEntityToRowItem(child, documentMap, child.hierarchy);
    if (childItem) {
      childItem.children = [];
      itemsById.set(child.id, childItem);
      seenIds.add(child.id);
    }
  }

  const directChildren: DocumentRowItem[] = [];
  for (const child of treeChildren) {
    const item = itemsById.get(child.id);
    if (!item) {
      continue;
    }
    const parent =
      child.parentId === rootId ? null : itemsById.get(child.parentId);
    if (parent) {
      if (!parent.children) {
        parent.children = [];
      }
      parent.children.push(item);
    } else {
      directChildren.push(item);
    }
  }

  pruneEmptyChildren(directChildren);
  return directChildren;
}

function pruneEmptyChildren(items: DocumentRowItem[]): void {
  for (const item of items) {
    if (!item.children) {
      continue;
    }
    if (item.children.length === 0) {
      item.children = undefined;
    } else {
      pruneEmptyChildren(item.children);
    }
  }
}

export function groupByProjectTree(
  nodes: TreeNode[],
  documents: DocumentRowData[]
): DisplayGroup[] {
  const documentMap = new Map(documents.map((d) => [d.id, d]));
  const seenIds = new Set<string>();
  const groups: DisplayGroup[] = [];

  for (const node of nodes) {
    const root = treeEntityToRowItem(node.root, documentMap, node.hierarchy);
    if (!root) {
      continue;
    }
    seenIds.add(node.root.id);

    const children = buildNestedChildrenFromDFS(
      node.root.id,
      node.children,
      documentMap,
      seenIds
    );
    groups.push({ groupKey: node.root.id, root, children });
  }

  for (const doc of documents) {
    if (!seenIds.has(doc.id)) {
      groups.push({
        groupKey: doc.id,
        root: toRowItem(doc),
        children: [],
      });
    }
  }

  return groups;
}

export type FilteredDisplayGroups = {
  groups: DisplayGroup[];

  contextExpandedIds: Set<string>;
};

function filterTreeItems(
  items: DocumentRowItem[],
  matches: (item: DocumentRowItem) => boolean,
  contextExpandedIds: Set<string>
): DocumentRowItem[] {
  const result: DocumentRowItem[] = [];
  for (const item of items) {
    if (matches(item)) {
      result.push(item);
      continue;
    }
    const filteredChildren = item.children
      ? filterTreeItems(item.children, matches, contextExpandedIds)
      : [];
    if (filteredChildren.length > 0) {
      contextExpandedIds.add(item.data.id);
      result.push({ ...item, children: filteredChildren });
    }
  }
  return result;
}

export function filterDisplayGroups(
  groups: DisplayGroup[],
  matches: (item: DocumentRowItem) => boolean
): FilteredDisplayGroups {
  const result: DisplayGroup[] = [];
  const contextExpandedIds = new Set<string>();
  for (const group of groups) {
    if (matches(group.root)) {
      result.push(group);
      continue;
    }
    const filteredChildren = filterTreeItems(
      group.children,
      matches,
      contextExpandedIds
    );
    if (filteredChildren.length > 0) {
      contextExpandedIds.add(group.groupKey);
      result.push({ ...group, children: filteredChildren });
    }
  }
  return { groups: result, contextExpandedIds };
}

export function collectArtifactRowItems(
  nodes: TreeNode[],

  type: typeof ArtifactType.Branch | typeof ArtifactType.Session
): DocumentRowItem[] {
  const seen = new Set<string>();
  const items: DocumentRowItem[] = [];
  for (const node of nodes) {
    for (const entity of [node.root, ...node.children]) {
      if (entity.type !== type || seen.has(entity.id)) {
        continue;
      }
      seen.add(entity.id);

      const item = treeEntityToRowItem(entity, new Map());
      if (item) {
        items.push(item);
      }
    }
  }
  return items;
}
