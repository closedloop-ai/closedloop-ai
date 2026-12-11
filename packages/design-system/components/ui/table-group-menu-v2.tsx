"use client";


import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { Popover } from "@closedloop-ai/design-system/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@closedloop-ai/design-system/components/ui/select";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  GripVerticalIcon,
  GroupIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import {
  countActiveGroupingLevels,
  EMPTY_TABLE_GROUPING,
  removePrimaryGroupingLevel,
  setPrimaryGroupingField,
  swapGroupingLevels,
  type TableFieldOption,
  TableGroupOrder,
  type TableGroupingLevel,
  type TableGroupingState,
} from "./table-toolbar-model";
import {
  TableToolbarPopoverContent,
  TableToolbarPopoverTrigger,
} from "./table-toolbar-popover";

const GROUP_LEVEL_DRAG_DATA_TYPE = "text/table-group-level";

const GroupingLevelName = {
  Primary: "primary",
  Secondary: "secondary",
} as const;
type GroupingLevelName =
  (typeof GroupingLevelName)[keyof typeof GroupingLevelName];

export function TableGroupMenu({
  align = "end",
  allowEmptyGroups = true,
  grouping,
  groupOrderable = true,
  maxGroupLevels = 2,
  onGroupingChange,
  options,
}: {
  align?: "start" | "center" | "end";
  allowEmptyGroups?: boolean;
  grouping: TableGroupingState;
  groupOrderable?: boolean;
  maxGroupLevels?: 1 | 2;
  onGroupingChange: (next: TableGroupingState) => void;
  options: readonly TableFieldOption[];
}) {
  const activeLevels = countActiveGroupingLevels(grouping);
  const isGrouped = grouping.primary.fieldId !== null;
  const clearAll = () => onGroupingChange(EMPTY_TABLE_GROUPING);
  const updateLevel = (
    level: GroupingLevelName,
    changes: Partial<TableGroupingLevel>
  ) =>
    onGroupingChange({
      ...grouping,
      [level]: { ...grouping[level], ...changes },
    });

  const secondaryLevel =
    grouping.secondary.fieldId === null ? (
      <GroupFieldPicker
        label="Add subgroup"
        onSelect={(fieldId) =>
          updateLevel(GroupingLevelName.Secondary, { fieldId })
        }
        options={options.filter(
          (option) => option.id !== grouping.primary.fieldId
        )}
      />
    ) : (
      <GroupingEditorRow
        allowEmptyGroups={allowEmptyGroups}
        excludedFieldId={grouping.primary.fieldId}
        groupOrderable={groupOrderable}
        level={GroupingLevelName.Secondary}
        reorderable
        onFieldChange={(fieldId) =>
          updateLevel(GroupingLevelName.Secondary, { fieldId })
        }
        onOrderChange={(order) =>
          updateLevel(GroupingLevelName.Secondary, { order })
        }
        onRemove={() =>
          updateLevel(GroupingLevelName.Secondary, { fieldId: null })
        }
        onShowEmptyGroupsChange={(showEmptyGroups) =>
          updateLevel(GroupingLevelName.Secondary, { showEmptyGroups })
        }
        onSwap={() => onGroupingChange(swapGroupingLevels(grouping))}
        options={options}
        value={grouping.secondary}
      />
    );

  return (
    <Popover>
      <TableToolbarPopoverTrigger
        active={isGrouped}
        aria-label={activeLevels > 0 ? `Groups: ${activeLevels}` : undefined}
        clearLabel="Clear groups"
        count={activeLevels}
        icon={<GroupIcon />}
        onClear={clearAll}
      >
        Group
      </TableToolbarPopoverTrigger>
      <TableToolbarPopoverContent
        align={align}
        onClear={activeLevels > 0 ? clearAll : undefined}
        title="Groups"
      >
        {isGrouped ? (
          <div className="space-y-3">
            <GroupingEditorRow
              allowEmptyGroups={allowEmptyGroups}
              excludedFieldId={grouping.secondary.fieldId}
              groupOrderable={groupOrderable}
              level={GroupingLevelName.Primary}
              reorderable={maxGroupLevels > 1}
              onFieldChange={(fieldId) =>
                onGroupingChange(setPrimaryGroupingField(grouping, fieldId))
              }
              onOrderChange={(order) =>
                updateLevel(GroupingLevelName.Primary, { order })
              }
              onRemove={() =>
                onGroupingChange(removePrimaryGroupingLevel(grouping))
              }
              onShowEmptyGroupsChange={(showEmptyGroups) =>
                updateLevel(GroupingLevelName.Primary, { showEmptyGroups })
              }
              onSwap={() => onGroupingChange(swapGroupingLevels(grouping))}
              options={options}
              value={grouping.primary}
            />
            {maxGroupLevels > 1 ? secondaryLevel : null}
          </div>
        ) : (
          <EmptyGroupingEditorRow
            groupOrderable={groupOrderable}
            onSelect={(fieldId) =>
              onGroupingChange(setPrimaryGroupingField(grouping, fieldId))
            }
            options={options}
          />
        )}
      </TableToolbarPopoverContent>
    </Popover>
  );
}

function EmptyGroupingEditorRow({
  groupOrderable,
  onSelect,
  options,
}: {
  groupOrderable: boolean;
  onSelect: (fieldId: string) => void;
  options: readonly TableFieldOption[];
}) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-2">
      <GripVerticalIcon className="size-4 text-muted-foreground/50" />
      <Select onValueChange={onSelect}>
        <SelectTrigger aria-label="Primary grouping field" className="w-full">
          <SelectValue placeholder="Select group" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {groupOrderable ? (
        <Select disabled value={TableGroupOrder.Ascending}>
          <SelectTrigger aria-label="Primary group order" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TableGroupOrder.Ascending}>Ascending</SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <span aria-hidden />
      )}
      <Button
        aria-label="Primary group options"
        disabled
        size="icon-sm"
        variant="ghost"
      >
        <EllipsisIcon />
      </Button>
      <Button
        aria-label="Remove primary group"
        disabled
        size="icon-sm"
        variant="ghost"
      >
        <XIcon />
      </Button>
    </div>
  );
}

function GroupFieldPicker({
  label,
  onSelect,
  options,
}: {
  label: string;
  onSelect: (fieldId: string) => void;
  options: readonly TableFieldOption[];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="justify-start" size="sm" variant="ghost">
          <PlusIcon /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.id}
            onSelect={() => onSelect(option.id)}
          >
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function GroupingEditorRow({
  allowEmptyGroups,
  excludedFieldId,
  groupOrderable,
  level,
  onFieldChange,
  onOrderChange,
  onRemove,
  onShowEmptyGroupsChange,
  onSwap,
  options,
  reorderable,
  value,
}: {
  allowEmptyGroups: boolean;
  excludedFieldId: string | null;
  groupOrderable: boolean;
  level: GroupingLevelName;
  reorderable: boolean;
  onFieldChange: (fieldId: string) => void;
  onOrderChange: (order: TableGroupOrder) => void;
  onRemove: () => void;
  onShowEmptyGroupsChange: (showEmptyGroups: boolean) => void;
  onSwap: () => void;
  options: readonly TableFieldOption[];
  value: TableGroupingLevel;
}) {
  const levelLabel = groupingLevelLabel[level];
  return (
    <div
      className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-2"
      draggable={reorderable}
      onDragOver={(event) => event.preventDefault()}
      onDragStart={(event) => {
        event.dataTransfer.setData(GROUP_LEVEL_DRAG_DATA_TYPE, level);
        event.dataTransfer.effectAllowed = "move";
      }}
      onDrop={(event) => {
        event.preventDefault();
        if (event.dataTransfer.getData(GROUP_LEVEL_DRAG_DATA_TYPE) !== level) {
          onSwap();
        }
      }}
    >
      {reorderable ? (
        <GripVerticalIcon className="size-4 cursor-grab text-muted-foreground" />
      ) : (
        <span aria-hidden className="size-4" />
      )}
      <Select onValueChange={onFieldChange} value={value.fieldId ?? undefined}>
        <SelectTrigger
          aria-label={`${levelLabel} grouping field`}
          className="w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options
            .filter((option) => option.id !== excludedFieldId)
            .map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      {groupOrderable ? (
        <Select
          onValueChange={(next) => onOrderChange(next as TableGroupOrder)}
          value={value.order}
        >
          <SelectTrigger
            aria-label={`${levelLabel} group order`}
            className="w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TableGroupOrder.Custom}>
              Custom order
            </SelectItem>
            <SelectItem value={TableGroupOrder.Ascending}>
              <span className="flex items-center gap-2">
                <ArrowUpIcon className="size-4" />
                Ascending
              </span>
            </SelectItem>
            <SelectItem value={TableGroupOrder.Descending}>
              <span className="flex items-center gap-2">
                <ArrowDownIcon className="size-4" />
                Descending
              </span>
            </SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <span aria-hidden />
      )}
      {allowEmptyGroups ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={`${levelLabel} group options`}
              size="icon-sm"
              variant="ghost"
            >
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem
              onSelect={() => onShowEmptyGroupsChange(!value.showEmptyGroups)}
            >
              {value.showEmptyGroups ? <EyeOffIcon /> : <EyeIcon />}
              {value.showEmptyGroups ? "Hide empty groups" : "Show empty groups"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span aria-hidden />
      )}
      <Button
        aria-label={`Remove ${levelLabel.toLowerCase()} group`}
        onClick={onRemove}
        size="icon-sm"
        variant="ghost"
      >
        <XIcon />
      </Button>
    </div>
  );
}

const groupingLevelLabel = {
  [GroupingLevelName.Primary]: "Primary",
  [GroupingLevelName.Secondary]: "Secondary",
} as const;
