
import type { ReactNode } from "react";

export type CheckboxTreeNode = {
  id: string;
  label: ReactNode;
  children?: readonly CheckboxTreeNode[];
} & CheckboxTreeNodeLock;

type CheckboxTreeNodeLock =
  | { disabled?: false; readOnly?: false; reason?: undefined }
  | {
      disabled: true;
      readOnly?: boolean;
      reason: ReactNode;
    }
  | {
      readOnly: true;
      disabled?: boolean;
      reason: ReactNode;
    };

export type CheckboxTreeCheckState = "checked" | "unchecked" | "mixed";

function hasChildren(node: CheckboxTreeNode): boolean {
  return (node.children?.length ?? 0) > 0;
}

function isLocked(node: CheckboxTreeNode): boolean {
  return node.disabled === true || node.readOnly === true;
}

export function normalizeCheckboxTree(
  nodes: readonly CheckboxTreeNode[],
  visited: Set<string> = new Set<string>()
): CheckboxTreeNode[] {
  const siblings = nodes.filter((node) => {
    if (visited.has(node.id)) {
      return false;
    }
    visited.add(node.id);
    return true;
  });
  return siblings.map((node) =>
    node.children
      ? { ...node, children: normalizeCheckboxTree(node.children, visited) }
      : node
  );
}

export function deriveCheckboxTreeStates(
  nodes: readonly CheckboxTreeNode[],
  checkedIds: ReadonlySet<string>
): Map<string, CheckboxTreeCheckState> {
  const tree = normalizeCheckboxTree(nodes);
  const states = new Map<string, CheckboxTreeCheckState>();
  const visit = (
    node: CheckboxTreeNode,
    inherited: boolean
  ): CheckboxTreeCheckState => {
    const selfOrAncestor = inherited || checkedIds.has(node.id);
    if (!hasChildren(node)) {
      const state = selfOrAncestor ? "checked" : "unchecked";
      states.set(node.id, state);
      return state;
    }
    let sawChecked = false;
    let sawUnchecked = false;
    for (const child of node.children ?? []) {
      const childState = visit(child, selfOrAncestor);
      if (childState === "mixed") {
        sawChecked = true;
        sawUnchecked = true;
      } else if (childState === "checked") {
        sawChecked = true;
      } else {
        sawUnchecked = true;
      }
    }
    const state = summarizeChildren(sawChecked, sawUnchecked);
    states.set(node.id, state);
    return state;
  };
  for (const node of tree) {
    visit(node, false);
  }
  return states;
}

function summarizeChildren(
  sawChecked: boolean,
  sawUnchecked: boolean
): CheckboxTreeCheckState {
  if (sawChecked && sawUnchecked) {
    return "mixed";
  }
  return sawChecked ? "checked" : "unchecked";
}

function collectToggleableLeaves(node: CheckboxTreeNode): CheckboxTreeNode[] {
  if (isLocked(node)) {
    return [];
  }
  if (!hasChildren(node)) {
    return [node];
  }
  return (node.children ?? []).flatMap(collectToggleableLeaves);
}

function resolveToggleTarget(
  state: CheckboxTreeCheckState | undefined,
  leaves: readonly CheckboxTreeNode[],
  states: ReadonlyMap<string, CheckboxTreeCheckState>
): boolean {
  if (state === "unchecked") {
    return true;
  }
  if (state === "mixed") {
    return !leaves.every((leaf) => states.get(leaf.id) === "checked");
  }
  return false;
}

function collectSubtreeIds(node: CheckboxTreeNode, out: string[] = []): string[] {
  out.push(node.id);
  for (const child of node.children ?? []) {
    collectSubtreeIds(child, out);
  }
  return out;
}

function findPath(
  nodes: readonly CheckboxTreeNode[],
  id: string
): CheckboxTreeNode[] | null {
  for (const node of nodes) {
    if (node.id === id) {
      return [node];
    }
    const below = findPath(node.children ?? [], id);
    if (below) {
      return [node, ...below];
    }
  }
  return null;
}

function checkSubtree(
  node: CheckboxTreeNode,
  locks: ReadonlyMap<string, CheckboxTreeLock>,
  states: ReadonlyMap<string, CheckboxTreeCheckState>,
  out: Set<string>
): void {
  if (locks.has(node.id)) {
    return;
  }
  const blocked = collectLeaves(node).some(
    (leaf) => locks.has(leaf.id) && states.get(leaf.id) !== "checked"
  );
  if (!blocked) {
    for (const id of collectSubtreeIds(node)) {
      out.delete(id);
    }
    out.add(node.id);
    return;
  }
  for (const child of node.children ?? []) {
    checkSubtree(child, locks, states, out);
  }
}

function uncheckSubtree(
  node: CheckboxTreeNode,
  locks: ReadonlyMap<string, CheckboxTreeLock>,
  states: ReadonlyMap<string, CheckboxTreeCheckState>,
  out: Set<string>
): void {
  if (locks.has(node.id)) {
    if (states.get(node.id) === "checked") {
      out.add(node.id);
    }
    return;
  }
  out.delete(node.id);
  for (const child of node.children ?? []) {
    uncheckSubtree(child, locks, states, out);
  }
}

function collectLeaves(node: CheckboxTreeNode): CheckboxTreeNode[] {
  if (!hasChildren(node)) {
    return [node];
  }
  return (node.children ?? []).flatMap(collectLeaves);
}

export function toggleCheckboxTreeNode(
  nodes: readonly CheckboxTreeNode[],
  checkedIds: ReadonlySet<string>,
  id: string
): string[] {
  const tree = normalizeCheckboxTree(nodes);
  const locks = deriveCheckboxTreeLocks(tree);
  const path = findPath(tree, id);
  const target = path?.at(-1);
  if (!(path && target) || locks.has(id)) {
    return [...checkedIds];
  }
  const states = deriveCheckboxTreeStates(tree, checkedIds);
  const next = resolveToggleTarget(
    states.get(id),
    collectToggleableLeaves(target),
    states
  );
  const out = new Set(checkedIds);
  if (next) {
    checkSubtree(target, locks, states, out);
    return [...out];
  }
  for (const ancestor of path.slice(0, -1)) {
    if (out.delete(ancestor.id)) {
      for (const child of ancestor.children ?? []) {
        out.add(child.id);
      }
    }
  }
  uncheckSubtree(target, locks, states, out);
  return [...out];
}

export type CheckboxTreeLock = {
  kind: "disabled" | "readOnly" | "descendants";
  sourceId: string;
};

export function deriveCheckboxTreeLocks(
  nodes: readonly CheckboxTreeNode[]
): Map<string, CheckboxTreeLock> {
  const locks = new Map<string, CheckboxTreeLock>();
  const visit = (node: CheckboxTreeNode, inherited: CheckboxTreeLock | null) => {
    let lock = inherited;
    if (node.disabled) {
      lock = { kind: "disabled", sourceId: node.id };
    } else if (inherited?.kind !== "disabled" && node.readOnly) {
      lock = { kind: "readOnly", sourceId: node.id };
    }
    if (lock) {
      locks.set(node.id, lock);
    }
    for (const child of node.children ?? []) {
      visit(child, lock);
    }
    if (!lock && hasChildren(node) && collectToggleableLeaves(node).length === 0) {
      locks.set(node.id, { kind: "descendants", sourceId: node.id });
    }
  };
  for (const node of normalizeCheckboxTree(nodes)) {
    visit(node, null);
  }
  return locks;
}
