"use client";

import { Checkbox } from "@closedloop-ai/design-system/components/ui/checkbox";
import { buildTreeIndentStyle } from "@closedloop-ai/design-system/components/ui/grid-table-v2-tree-lead";
import {
  type CheckboxTreeCheckState,
  type CheckboxTreeLock,
  type CheckboxTreeNode,
  deriveCheckboxTreeLocks,
  deriveCheckboxTreeStates,
  normalizeCheckboxTree,
  toggleCheckboxTreeNode,
} from "@closedloop-ai/design-system/lib/checkbox-tree";
import {
  flattenRenderRows,
  type GridTreeRowMeta,
  treeRowAriaProps,
} from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { ChevronDownIcon, ChevronRightIcon, LockIcon } from "lucide-react";
import {
  type KeyboardEvent,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

export type {
  CheckboxTreeCheckState,
  CheckboxTreeNode,
} from "@closedloop-ai/design-system/lib/checkbox-tree";

type CheckboxTreeName =
  | { "aria-label": string; "aria-labelledby"?: never }
  | { "aria-labelledby": string; "aria-label"?: never };

export type CheckboxTreeProps = CheckboxTreeName & {
  nodes: readonly CheckboxTreeNode[];
  checkedIds?: readonly string[];
  defaultCheckedIds?: readonly string[];
  onCheckedChange?: (checkedIds: string[]) => void;
  expandedIds?: readonly string[];
  defaultExpandedIds?: readonly string[];
  onExpandedChange?: (expandedIds: string[]) => void;
  className?: string;
};

function useControlledIds(
  controlled: readonly string[] | undefined,
  initial: readonly string[] | undefined,
  onChange: ((ids: string[]) => void) | undefined
): [ReadonlySet<string>, (ids: string[]) => void] {
  const [uncontrolled, setUncontrolled] = useState<readonly string[]>(
    initial ?? []
  );
  const ids = controlled ?? uncontrolled;
  const set = useMemo(() => new Set(ids), [ids]);
  const update = useCallback(
    (next: string[]) => {
      if (controlled === undefined) {
        setUncontrolled(next);
      }
      onChange?.(next);
    },
    [controlled, onChange]
  );
  return [set, update];
}

export function CheckboxTree({
  nodes: callerNodes,
  checkedIds,
  defaultCheckedIds,
  onCheckedChange,
  expandedIds,
  defaultExpandedIds,
  onExpandedChange,
  className,
  ...name
}: CheckboxTreeProps) {
  const [checked, setChecked] = useControlledIds(
    checkedIds,
    defaultCheckedIds,
    onCheckedChange
  );
  const [expanded, setExpanded] = useControlledIds(
    expandedIds,
    defaultExpandedIds,
    onExpandedChange
  );
  const nodes = useMemo(() => normalizeCheckboxTree(callerNodes), [callerNodes]);
  const states = useMemo(
    () => deriveCheckboxTreeStates(nodes, checked),
    [nodes, checked]
  );
  const locks = useMemo(() => deriveCheckboxTreeLocks(nodes), [nodes]);
  const rows = useMemo(() => buildRows(nodes, expanded), [nodes, expanded]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const activeId = rows.some((row) => row.id === focusedId)
    ? focusedId
    : (rows[0]?.id ?? null);
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const reasonIdPrefix = useId();
  const reasonIdAt = (index: number) => `${reasonIdPrefix}-reason-${index}`;
  const reservesDisclosure = rows.some((row) => row.tree.hasChildren);

  const focusRow = (id: string) => {
    setFocusedId(id);
    itemRefs.current.get(id)?.focus();
  };

  const toggleChecked = (id: string) => {
    if (locks.has(id)) {
      return;
    }
    setChecked(toggleCheckboxTreeNode(nodes, checked, id));
  };

  const setRowExpanded = (id: string, open: boolean) => {
    const next = new Set(expanded);
    if (open) {
      next.add(id);
    } else {
      next.delete(id);
    }
    setExpanded([...next]);
  };

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const row = rows[index];
    const target = row ? resolveKeyTarget(event.key, row, index, rows) : null;
    if (!(row && target)) {
      return;
    }
    event.preventDefault();
    if (target.kind === "focus") {
      focusRow(target.id);
    } else if (target.kind === "expand") {
      setRowExpanded(row.id, target.open);
    } else {
      toggleChecked(row.id);
    }
  };

  return (
    <div
      {...name}
      className={cn("flex flex-col", className)}
      data-slot="checkbox-tree"
      aria-multiselectable="true"
      role="tree"
    >
      {rows.map((row, index) => {
        const lock = locks.get(row.id);
        return (
          <CheckboxTreeItem
            describedById={lock ? describedBy(lock, rows, reasonIdAt) : undefined}
            isActive={row.id === activeId}
            key={row.id}
            lock={lock}
            onFocus={() => setFocusedId(row.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            onToggleChecked={() => {
              focusRow(row.id);
              toggleChecked(row.id);
            }}
            onToggleExpanded={() => {
              focusRow(row.id);
              setRowExpanded(row.id, !row.tree.isExpanded);
            }}
            reasonId={reasonIdAt(index)}
            reservesDisclosure={reservesDisclosure}
            registerRef={(element) => {
              if (element) {
                itemRefs.current.set(row.id, element);
              } else {
                itemRefs.current.delete(row.id);
              }
            }}
            row={row}
            state={states.get(row.id) ?? "unchecked"}
          />
        );
      })}
    </div>
  );
}

type TreeRow = { id: string; node: CheckboxTreeNode; tree: GridTreeRowMeta };

function buildRows(
  nodes: readonly CheckboxTreeNode[],
  expanded: ReadonlySet<string>
): TreeRow[] {
  return flattenRenderRows({
    expandedRowIds: expanded,
    getChildren: (node) => node.children,
    getRowId: (node) => node.id,
    items: nodes,
  }).flatMap(({ item, rowId, tree }) =>
    tree ? [{ id: rowId, node: item, tree }] : []
  );
}

function describedBy(
  lock: CheckboxTreeLock,
  rows: readonly TreeRow[],
  reasonIdAt: (index: number) => string
): string | undefined {
  const index = rows.findIndex((row) => row.id === lock.sourceId);
  const reason = rows[index]?.node.reason;
  if (reason === undefined || reason === null) {
    return;
  }
  return reasonIdAt(index);
}

type KeyTarget =
  | { kind: "focus"; id: string }
  | { kind: "expand"; open: boolean }
  | { kind: "toggle" };

function resolveKeyTarget(
  key: string,
  row: TreeRow,
  index: number,
  rows: readonly TreeRow[]
): KeyTarget | null {
  const at = (i: number): KeyTarget | null => {
    const id = rows[i]?.id;
    return id === undefined ? null : { kind: "focus", id };
  };
  const { tree } = row;
  switch (key) {
    case "ArrowDown":
      return at(index + 1);
    case "ArrowUp":
      return at(index - 1);
    case "Home":
      return at(0);
    case "End":
      return at(rows.length - 1);
    case "ArrowRight":
      if (!tree.hasChildren) {
        return null;
      }
      return tree.isExpanded ? at(index + 1) : { kind: "expand", open: true };
    case "ArrowLeft":
      if (tree.isExpanded) {
        return { kind: "expand", open: false };
      }
      return at(findParentIndex(rows, index, tree.level));
    case " ":
      return { kind: "toggle" };
    default:
      return null;
  }
}

function findParentIndex(
  rows: readonly TreeRow[],
  index: number,
  level: number
): number {
  for (let i = index - 1; i >= 0; i--) {
    if (rows[i]?.tree.level === level - 1) {
      return i;
    }
  }
  return -1;
}

function toCheckboxValue(state: CheckboxTreeCheckState) {
  if (state === "mixed") {
    return "indeterminate";
  }
  return state === "checked";
}

function CheckboxTreeItem({
  describedById,
  isActive,
  lock,
  onFocus,
  onKeyDown,
  onToggleChecked,
  onToggleExpanded,
  reasonId,
  registerRef,
  reservesDisclosure,
  row,
  state,
}: {
  describedById: string | undefined;
  isActive: boolean;
  lock: CheckboxTreeLock | undefined;
  onFocus: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onToggleChecked: () => void;
  onToggleExpanded: () => void;
  reasonId: string;
  registerRef: (element: HTMLDivElement | null) => void;
  reservesDisclosure: boolean;
  row: TreeRow;
  state: CheckboxTreeCheckState;
}) {
  const { node, tree } = row;
  const labelId = useId();
  const disabled = lock?.kind === "disabled";
  const ariaDisabled = disabled || lock?.kind === "descendants";
  const hasReason = node.reason !== undefined && node.reason !== null;
  let ariaChecked: boolean | "mixed" = state === "checked";
  if (state === "mixed") {
    ariaChecked = "mixed";
  }
  return (
    <div
      {...treeRowAriaProps(tree)}
      aria-checked={ariaChecked}
      aria-describedby={describedById}
      aria-disabled={ariaDisabled ? true : undefined}
      aria-labelledby={labelId}
      className={cn(
        "rounded-sm px-1 py-0.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        lock ? "cursor-default" : "cursor-pointer hover:bg-muted",
        disabled && "text-muted-foreground"
      )}
      data-readonly={lock?.kind === "readOnly" ? "" : undefined}
      data-slot="checkbox-tree-item"
      onClick={onToggleChecked}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      ref={registerRef}
      role="treeitem"
      tabIndex={isActive ? 0 : -1}
    >
      <div
        className="flex min-w-0 items-start gap-density-cozy"
        style={buildTreeIndentStyle(tree.level)}
      >
        {reservesDisclosure ? (
          <TreeDisclosure onToggle={onToggleExpanded} tree={tree} />
        ) : null}
        <span
          className="flex h-icon-lg shrink-0 items-center"
          data-slot="checkbox-tree-check"
          onClick={(event) => {
            if (event.target !== event.currentTarget) {
              event.stopPropagation();
            }
          }}
        >
          <Checkbox
            aria-hidden="true"
            checked={toCheckboxValue(state)}
            className="pointer-events-none"
            disabled={disabled}
            tabIndex={-1}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center py-0.5">
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate" id={labelId}>
              {node.label}
            </span>
            {lock?.kind === "readOnly" ? (
              <LockIcon
                aria-hidden="true"
                className="size-icon-sm shrink-0 text-muted-foreground"
                data-slot="checkbox-tree-lock"
              />
            ) : null}
          </span>
          {hasReason ? (
            <span
              className={cn(
                "text-xs",
                disabled ? "text-muted-foreground/70" : "text-muted-foreground"
              )}
              id={reasonId}
            >
              {node.reason}
            </span>
          ) : null}
        </span>
      </div>
    </div>
  );
}

function TreeDisclosure({
  onToggle,
  tree,
}: {
  onToggle: () => void;
  tree: GridTreeRowMeta;
}) {
  if (!tree.hasChildren) {
    return (
      <span
        aria-hidden="true"
        className="size-icon-lg shrink-0 touch:size-tap-min"
        data-slot="checkbox-tree-disclosure-spacer"
      />
    );
  }
  const Icon = tree.isExpanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <span
      aria-hidden="true"
      className="flex size-icon-lg shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground touch:size-tap-min"
      data-slot="checkbox-tree-disclosure"
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <Icon className="size-icon-sm" />
    </span>
  );
}
