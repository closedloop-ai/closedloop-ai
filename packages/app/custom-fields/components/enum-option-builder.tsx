"use client";

import type { DragEndEvent } from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type {
  CreateEnumOptionInput,
  CustomFieldEnumOption,
} from "@repo/api/src/types/custom-field";
import {
  useCreateEnumOption,
  useCustomFieldEnumOptions,
  useReorderEnumOptions,
  useUpdateEnumOption,
} from "@repo/app/custom-fields/hooks/use-custom-fields";
import {
  CustomFieldOptionColor,
  resolveCustomFieldOptionColor,
} from "@repo/app/custom-fields/lib/option-colors";
import { DndProvider } from "@repo/app/shared/components/dnd-provider";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { Input } from "@repo/design-system/components/ui/input";
import { GripVertical, MoreHorizontal, Plus } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import type { ColorName } from "./color-picker";
import { ColorPicker } from "./color-picker";

type LocalEnumOption = {
  id: string;
  name: string;
  color: ColorName | null;
  enabled: boolean;
};

type EnumOptionRowProps = {
  id: string;
  name: string;
  color: ColorName | null;
  enabled: boolean;
  onRename: (name: string) => void;
  onColorChange: (color: ColorName | null) => void;
  onDisable: () => void;
  onDelete: () => void;
};

function EnumOptionRow({
  id,
  name,
  color,
  enabled,
  onRename,
  onColorChange,
  onDisable,
  onDelete,
}: Readonly<EnumOptionRowProps>) {
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const isCommitting = useRef(false);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : undefined,
  };

  const handleRenameCommit = () => {
    if (isCommitting.current) {
      return;
    }
    isCommitting.current = true;

    const trimmed = draftName.trim();
    if (trimmed && trimmed !== name) {
      onRename(trimmed);
    } else {
      setDraftName(name);
    }
    setIsRenaming(false);
    isCommitting.current = false;
  };

  const handleRenameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      handleRenameCommit();
    }
    if (e.key === "Escape") {
      setDraftName(name);
      setIsRenaming(false);
    }
  };

  return (
    <div
      className="flex items-center gap-2 rounded-md py-1"
      ref={setNodeRef}
      style={style}
    >
      <Button
        className="shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing"
        size="icon-sm"
        type="button"
        variant="ghost"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" />
        <span className="sr-only">Drag to reorder</span>
      </Button>

      <ColorPicker onChange={onColorChange} value={color} />

      {isRenaming ? (
        <Input
          autoFocus
          className="h-8 flex-1 text-sm"
          onBlur={handleRenameCommit}
          onChange={(e) => setDraftName(e.target.value)}
          onKeyDown={handleRenameKeyDown}
          value={draftName}
        />
      ) : (
        <span
          className={
            enabled
              ? "flex-1 truncate text-sm"
              : "flex-1 truncate text-muted-foreground text-sm line-through"
          }
        >
          {name}
        </span>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            className="shrink-0 text-muted-foreground"
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <MoreHorizontal className="h-4 w-4" />
            <span className="sr-only">Option actions</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setDraftName(name);
              setIsRenaming(true);
            }}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onDisable}>
            {enabled ? "Disable" : "Enable"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDelete} variant="destructive">
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

type CreateModeProps = {
  value: CreateEnumOptionInput[];
  onChange: (options: CreateEnumOptionInput[]) => void;
};

function CreateModeBuilder({ value, onChange }: Readonly<CreateModeProps>) {
  const [localOptions, setLocalOptions] = useState<LocalEnumOption[]>(() =>
    value.map((opt, i) => ({
      id: `local-${i}-${Date.now()}`,
      name: opt.name,
      color: (opt.color as ColorName | null) ?? null,
      enabled: opt.enabled ?? true,
    }))
  );

  const idPrefix = useId();

  const syncToParent = (updated: LocalEnumOption[]) => {
    onChange(
      updated.map((opt) => ({
        name: opt.name,
        color: opt.color ?? undefined,
        enabled: opt.enabled,
        sortOrder: undefined,
      }))
    );
  };

  const updateOption = (id: string, patch: Partial<LocalEnumOption>) => {
    const updated = localOptions.map((opt) =>
      opt.id === id ? { ...opt, ...patch } : opt
    );
    setLocalOptions(updated);
    syncToParent(updated);
  };

  const deleteOption = (id: string) => {
    const updated = localOptions.filter((opt) => opt.id !== id);
    setLocalOptions(updated);
    syncToParent(updated);
  };

  const addOption = () => {
    const newOption: LocalEnumOption = {
      id: `${idPrefix}-${Date.now()}`,
      name: "New Option",
      color: null,
      enabled: true,
    };
    const updated = [...localOptions, newOption];
    setLocalOptions(updated);
    syncToParent(updated);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }
    const oldIndex = localOptions.findIndex((o) => o.id === active.id);
    const newIndex = localOptions.findIndex((o) => o.id === over.id);
    if (oldIndex === -1 || newIndex === -1) {
      return;
    }
    const reordered = arrayMove(localOptions, oldIndex, newIndex);
    setLocalOptions(reordered);
    syncToParent(reordered);
  };

  const optionIds = useMemo(
    () => localOptions.map((o) => o.id),
    [localOptions]
  );

  return (
    <div className="space-y-1">
      <DndProvider onDragEnd={handleDragEnd}>
        <SortableContext
          items={optionIds}
          strategy={verticalListSortingStrategy}
        >
          {localOptions.map((opt) => (
            <EnumOptionRow
              color={opt.color}
              enabled={opt.enabled}
              id={opt.id}
              key={opt.id}
              name={opt.name}
              onColorChange={(color) => updateOption(opt.id, { color })}
              onDelete={() => deleteOption(opt.id)}
              onDisable={() => updateOption(opt.id, { enabled: !opt.enabled })}
              onRename={(name) => updateOption(opt.id, { name })}
            />
          ))}
        </SortableContext>
      </DndProvider>

      <Button
        className="mt-2 w-full"
        onClick={addOption}
        size="sm"
        type="button"
        variant="outline"
      >
        <Plus className="h-4 w-4" />
        Add option
      </Button>
    </div>
  );
}

type EditModeProps = {
  fieldId: string;
};

function EditModeBuilder({ fieldId }: Readonly<EditModeProps>) {
  const { data: options = [] } = useCustomFieldEnumOptions(fieldId);
  const updateOption = useUpdateEnumOption(fieldId);
  const createOption = useCreateEnumOption(fieldId);
  const reorderOptions = useReorderEnumOptions(fieldId);

  const [orderedIds, setOrderedIds] = useState<string[] | null>(null);

  const displayOptions = useMemo(() => {
    const serverOrder = [...options].sort((a, b) => a.sortOrder - b.sortOrder);
    if (orderedIds === null) {
      return serverOrder;
    }
    const map = new Map(options.map((o) => [o.id, o]));
    const reordered = orderedIds
      .map((id) => map.get(id))
      .filter((o): o is CustomFieldEnumOption => Boolean(o));
    const placed = new Set(reordered.map((o) => o.id));
    return [...reordered, ...serverOrder.filter((o) => !placed.has(o.id))];
  }, [options, orderedIds]);

  const sortedIds = useMemo(
    () => displayOptions.map((o) => o.id),
    [displayOptions]
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }
    const oldIndex = displayOptions.findIndex((o) => o.id === active.id);
    const newIndex = displayOptions.findIndex((o) => o.id === over.id);
    if (oldIndex === -1 || newIndex === -1) {
      return;
    }
    const reordered = arrayMove(displayOptions, oldIndex, newIndex);
    const newIds = reordered.map((o) => o.id);
    setOrderedIds(newIds);
    reorderOptions.mutate(newIds);
  };

  const handleAddOption = () => {
    createOption.mutate({
      name: "New Option",
      enabled: true,
      sortOrder: displayOptions.length,
    });
  };

  return (
    <div className="space-y-1">
      <DndProvider onDragEnd={handleDragEnd}>
        <SortableContext
          items={sortedIds}
          strategy={verticalListSortingStrategy}
        >
          {displayOptions.map((opt) => (
            <EnumOptionRow
              color={storedOptionColor(opt.color, true)}
              enabled={opt.enabled}
              id={opt.id}
              key={opt.id}
              name={opt.name}
              onColorChange={(color) =>
                updateOption.mutate({
                  optionId: opt.id,
                  color: color ?? undefined,
                })
              }
              onDelete={() =>
                updateOption.mutate({ optionId: opt.id, enabled: false })
              }
              onDisable={() =>
                updateOption.mutate({ optionId: opt.id, enabled: !opt.enabled })
              }
              onRename={(name) =>
                updateOption.mutate({ optionId: opt.id, name })
              }
            />
          ))}
        </SortableContext>
      </DndProvider>

      <Button
        className="mt-2 w-full"
        disabled={createOption.isPending}
        onClick={handleAddOption}
        size="sm"
        type="button"
        variant="outline"
      >
        <Plus className="h-4 w-4" />
        Add option
      </Button>
    </div>
  );
}

type EnumOptionBuilderCreateProps = {
  fieldId?: undefined;
  value: CreateEnumOptionInput[];
  onChange: (options: CreateEnumOptionInput[]) => void;
};

type EnumOptionBuilderEditProps = {
  fieldId: string;
  value?: undefined;
  onChange?: undefined;
};

export type EnumOptionBuilderProps =
  | EnumOptionBuilderCreateProps
  | EnumOptionBuilderEditProps;

export function EnumOptionBuilder(props: EnumOptionBuilderProps) {
  if ("fieldId" in props && props.fieldId) {
    return <EditModeBuilder fieldId={props.fieldId} />;
  }
  const createProps = props as EnumOptionBuilderCreateProps;
  return (
    <CreateModeBuilder
      onChange={createProps.onChange}
      value={createProps.value}
    />
  );
}

function storedOptionColor(
  stored: string | null | undefined,
  canonicalColors: boolean
): ColorName | null {
  if (!canonicalColors) {
    return (stored as ColorName | null) ?? null;
  }
  const resolved = resolveCustomFieldOptionColor(stored);
  return resolved === CustomFieldOptionColor.None ? null : resolved;
}
