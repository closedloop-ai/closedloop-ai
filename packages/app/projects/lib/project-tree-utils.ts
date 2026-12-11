import type { Artifact } from "@repo/api/src/types/artifact";
import type { TreeNode } from "@repo/api/src/types/project-tree";
import {
  getArtifactRoute,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";

export type ParentEntry = { title: string; href: string | null };

export function addNodeParentEntries(
  node: TreeNode,
  map: Map<string, ParentEntry>,
  orgSlug: string
): void {
  const rootEntry: ParentEntry = {
    title: node.root.name,
    href: withOrgSlug(orgSlug, getArtifactRoute(node.root)),
  };

  const childrenById = new Map<string, Artifact>(
    node.children.map((c) => [c.id, c])
  );
  for (const child of node.children) {
    if (child.parentId === node.root.id) {
      map.set(child.id, rootEntry);
    } else {
      const parent = childrenById.get(child.parentId);
      if (parent) {
        map.set(child.id, {
          title: parent.name,
          href: withOrgSlug(orgSlug, getArtifactRoute(parent)),
        });
      }
    }
  }
}
