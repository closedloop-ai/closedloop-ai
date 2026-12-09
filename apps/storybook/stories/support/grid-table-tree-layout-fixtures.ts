export type GridTableTreeLayoutRow = {
  id: string;
  name: string;
  status: string;
  children?: GridTableTreeLayoutRow[];
};

export const TREE_LAYOUT_GRANDCHILD: GridTableTreeLayoutRow = {
  id: "tree-grandchild",
  name: "Grandchild delivery artifact with a title readable on a phone",
  status: "Active",
};
export const TREE_LAYOUT_CHILD: GridTableTreeLayoutRow = {
  id: "tree-child",
  name: "Child delivery artifact",
  status: "Active",
  children: [TREE_LAYOUT_GRANDCHILD],
};
export const TREE_LAYOUT_PARENT: GridTableTreeLayoutRow = {
  id: "tree-parent",
  name: "Parent planning artifact",
  status: "Active",
  children: [TREE_LAYOUT_CHILD],
};
export const TREE_LAYOUT_LEAF: GridTableTreeLayoutRow = {
  id: "tree-leaf",
  name: "Leaf planning artifact",
  status: "Draft",
};
export const TREE_LAYOUT_ROOTS = [TREE_LAYOUT_PARENT, TREE_LAYOUT_LEAF];
