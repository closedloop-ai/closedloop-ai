import { ArtifactType } from "@repo/api/src/types/artifact";
import type {
  ProjectTreeResponse,
  TreeChild,
  TreeNode,
} from "@repo/api/src/types/project-tree";

export function pruneBranchSubtrees<T extends ProjectTreeResponse | null>(
  tree: T
): T | ProjectTreeResponse {
  if (!tree) {
    return tree;
  }

  const keptNodes: TreeNode[] = [];
  let changed = false;
  for (const node of tree.nodes) {
    if (node.root.type === ArtifactType.Branch) {
      changed = true;
      continue;
    }
    const children = pruneBranchChildren(node.children);
    if (children === node.children) {
      keptNodes.push(node);
      continue;
    }
    changed = true;
    keptNodes.push({ root: node.root, children });
  }

  const externalParents = tree.externalParents.filter(
    (link) => link.parent.type !== ArtifactType.Branch
  );
  if (externalParents.length !== tree.externalParents.length) {
    changed = true;
  }
  if (!changed) {
    return tree;
  }
  return { ...tree, externalParents, nodes: keptNodes };
}

function pruneBranchChildren(children: TreeChild[]): TreeChild[] {
  const removedIds = new Set<string>();
  const kept: TreeChild[] = [];
  for (const child of children) {
    if (child.type === ArtifactType.Branch || removedIds.has(child.parentId)) {
      removedIds.add(child.id);
      continue;
    }
    kept.push(child);
  }
  return removedIds.size === 0 ? children : kept;
}
