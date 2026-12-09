"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  TagColor,
  TagEntityType,
  TagSummary,
} from "@repo/api/src/types/tag";
import { TAG_CREATE_COLOR_FLAG_KEY } from "@repo/api/src/types/tag-create-color-flag";
import { ColorSwatchGrid } from "@repo/app/shared/components/color-swatch-picker";
import { TagChip } from "@repo/app/shared/components/tag-chip";
import {
  pickTagColorLabel,
  TAG_COLOR_PALETTE,
} from "@repo/app/shared/components/tag-color-picker";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { Separator } from "@repo/design-system/components/ui/separator";
import { cn } from "@repo/design-system/lib/utils";
import type { QueryClient } from "@tanstack/react-query";
import { CheckIcon, Loader2Icon, PlusIcon, TagIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTagPickerMutations } from "../hooks/use-tag-picker-mutations";
import { useCreateTag, useTags, useUpdateTag } from "../hooks/use-tags";
import { BULK_REMOVE_TAG_ACTION_LABEL } from "../lib/bulk-tag-labels";

type TagPickerProps = {
  entityType: TagEntityType;
  entityId: string;
  appliedTags: TagSummary[];
  trigger?: ReactNode;
  showCreate?: boolean;
  canApply?: boolean;
  canRemove?: boolean;
  showAppliedChips?: boolean;
  queryClient?: QueryClient;
  surface?: ArtifactStatusEditSurface;
  onOpenChange?: (open: boolean) => void;
};

export function TagPicker({
  entityType,
  entityId,
  appliedTags,
  trigger,
  showCreate = true,
  canApply = true,
  canRemove = true,
  showAppliedChips = true,
  queryClient,
  surface,
  onOpenChange,
}: Readonly<TagPickerProps>) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [tagOrder, setTagOrder] = useState<string[] | null>(null);
  const [initialAppliedIds, setInitialAppliedIds] =
    useState<ReadonlySet<string> | null>(null);
  const [pendingColorTag, setPendingColorTag] = useState<TagSummary | null>(
    null
  );
  const [attemptedColor, setAttemptedColor] = useState<TagColor | null>(null);
  const openRef = useRef(false);
  const createColorEnabled = useFeatureFlagEnabledOptional(
    TAG_CREATE_COLOR_FLAG_KEY
  );

  const entityKey = `${entityType}:${entityId}`;
  const [renderedEntityKey, setRenderedEntityKey] = useState(entityKey);
  if (renderedEntityKey !== entityKey) {
    setRenderedEntityKey(entityKey);
    setTagOrder(null);
    setInitialAppliedIds(null);
    setSearch("");
    setPendingColorTag(null);
    setAttemptedColor(null);
  }

  const { data: allTags = [], isLoading } = useTags({ enabled: open });
  const mutations = useTagPickerMutations({
    entityType,
    entityId,
    surface,
    queryClient,
  });
  const createTag = useCreateTag();
  const updateTag = useUpdateTag({ queryClient });

  const appliedIds = useMemo(
    () => new Set(appliedTags.map((t) => t.id)),
    [appliedTags]
  );

  if (open && !isLoading && renderedEntityKey === entityKey) {
    const known = new Set(tagOrder);
    const groupingIds = initialAppliedIds ?? appliedIds;
    const added = allTags.filter(
      (tag) => !known.has(tag.id) && (canApply || groupingIds.has(tag.id))
    );
    if (tagOrder === null) {
      setTagOrder([
        ...added.filter((tag) => groupingIds.has(tag.id)).map((tag) => tag.id),
        ...added.filter((tag) => !groupingIds.has(tag.id)).map((tag) => tag.id),
      ]);
    } else if (added.length > 0) {
      setTagOrder([...tagOrder, ...added.map((tag) => tag.id)]);
    }
  }
  const tagsById = new Map(allTags.map((tag) => [tag.id, tag]));
  const filtered = (tagOrder ?? []).flatMap((id) => {
    const tag = tagsById.get(id);
    return tag?.name.toLowerCase().includes(search.trim().toLowerCase())
      ? [tag]
      : [];
  });
  const groupingIds = initialAppliedIds ?? appliedIds;
  const initiallyApplied = filtered.filter((tag) => groupingIds.has(tag.id));
  const initiallyAvailable = filtered.filter((tag) => !groupingIds.has(tag.id));

  const showCreateOption =
    canApply &&
    showCreate &&
    search.trim().length > 0 &&
    !allTags.some((t) => t.name.toLowerCase() === search.trim().toLowerCase());

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      openRef.current = nextOpen;
      setOpen(nextOpen);
      onOpenChange?.(nextOpen);
      if (nextOpen) {
        setInitialAppliedIds(new Set(appliedTags.map((tag) => tag.id)));
      } else {
        setTagOrder(null);
        setInitialAppliedIds(null);
        setSearch("");
        setPendingColorTag(null);
        setAttemptedColor(null);
      }
    },
    [appliedTags, onOpenChange]
  );

  const handleApply = mutations.apply;
  const handleRemove = mutations.remove;

  const handleCreate = useCallback(() => {
    const name = search.trim();
    if (!name) {
      return;
    }
    createTag.mutate(
      { name },
      {
        onSuccess: (result) => {
          setSearch("");
          handleApply(result.id);
          if (createColorEnabled && openRef.current) {
            setPendingColorTag(result);
          }
        },
      }
    );
  }, [createTag.mutate, handleApply, search, createColorEnabled]);

  const handlePickColor = useCallback(
    (color: TagColor) => {
      if (!pendingColorTag) {
        return;
      }
      setAttemptedColor(color);
      updateTag.mutate(
        { color, id: pendingColorTag.id },
        {
          onSuccess: () => {
            setPendingColorTag(null);
            setAttemptedColor(null);
          },
        }
      );
    },
    [updateTag.mutate, pendingColorTag]
  );

  const chips = appliedTags.map((tag) => (
    <TagChip
      key={tag.id}
      onRemove={canRemove ? () => handleRemove(tag.id) : undefined}
      tag={tag}
    />
  ));

  const defaultTriggerButton = (
    <Button className="h-5 gap-1 px-1.5 text-[11px]" size="sm" variant="ghost">
      {appliedTags.length === 0 ? (
        <>
          <TagIcon className="h-3 w-3" />
          Add tag
        </>
      ) : (
        <PlusIcon className="h-3 w-3" />
      )}
    </Button>
  );

  return (
    <div className="flex flex-wrap items-center gap-1">
      {showAppliedChips ? chips : null}
      <Popover onOpenChange={handleOpenChange} open={open}>
        <PopoverTrigger asChild>
          {trigger ?? defaultTriggerButton}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-56 p-0"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {pendingColorTag ? (
            <TagCreatedColorStep
              attemptedColor={attemptedColor}
              onPick={handlePickColor}
              tag={pendingColorTag}
              writeFailed={updateTag.isError && attemptedColor !== null}
            />
          ) : (
            <>
              <div className="p-2">
                <Input
                  aria-label="Search tags"
                  autoFocus
                  className="h-8 text-sm"
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") {
                      return;
                    }
                    const trimmed = search.trim();
                    if (!trimmed) {
                      return;
                    }
                    const exactMatch = allTags.find(
                      (t) =>
                        t.name.toLowerCase() === trimmed.toLowerCase() &&
                        !appliedIds.has(t.id)
                    );
                    if (exactMatch) {
                      handleApply(exactMatch.id);
                      setSearch("");
                    } else if (showCreateOption) {
                      handleCreate();
                    }
                  }}
                  placeholder="Search tags..."
                  value={search}
                />
              </div>
              <TagPickerList
                appliedIds={appliedIds}
                canApply={canApply}
                canRemove={canRemove}
                initiallyApplied={initiallyApplied}
                initiallyAvailable={initiallyAvailable}
                isLoading={isLoading}
                isPending={mutations.isPending}
                onApply={handleApply}
                onCreate={handleCreate}
                onRemove={handleRemove}
                search={search}
                showCreateOption={showCreateOption}
                showNoResults={filtered.length === 0 && !showCreateOption}
              />
            </>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function TagCreatedColorStep({
  tag,
  onPick,
  attemptedColor,
  writeFailed,
}: Readonly<{
  tag: TagSummary;
  onPick: (color: TagColor) => void;
  attemptedColor: TagColor | null;
  writeFailed: boolean;
}>) {
  const headingRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <div className="p-3">
      <p
        className="mb-2 text-muted-foreground text-xs outline-none"
        ref={headingRef}
        tabIndex={-1}
      >
        {pickTagColorLabel(tag.name)}
      </p>
      <ColorSwatchGrid
        columns={8}
        onSelect={onPick}
        palette={TAG_COLOR_PALETTE}
        selectedName={attemptedColor ?? tag.color}
      />
      {writeFailed ? (
        <p className="mt-2 text-destructive text-xs" role="alert">
          That color didn&rsquo;t save. Pick one to try again.
        </p>
      ) : null}
    </div>
  );
}

function TagPickerList({
  initiallyApplied,
  initiallyAvailable,
  appliedIds,
  canApply,
  canRemove,
  isLoading,
  isPending,
  onApply,
  onCreate,
  onRemove,
  search,
  showCreateOption,
  showNoResults,
}: Readonly<{
  initiallyApplied: TagSummary[];
  initiallyAvailable: TagSummary[];
  appliedIds: ReadonlySet<string>;
  canApply: boolean;
  canRemove: boolean;
  isLoading: boolean;
  isPending: (tagId: string) => boolean;
  onApply: (tagId: string) => void;
  onCreate: () => void;
  onRemove: (tagId: string) => void;
  search: string;
  showCreateOption: boolean;
  showNoResults: boolean;
}>) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-4">
        <Loader2Icon className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return (
    <div className="max-h-60 overflow-y-auto">
      {initiallyApplied.length > 0 ? (
        <div className="px-1 pb-1">
          <p className="px-2 py-1 text-muted-foreground text-xs">Applied</p>
          {initiallyApplied.map((tag) => (
            <StableTagPickerItem
              appliedIds={appliedIds}
              canApply={canApply}
              canRemove={canRemove}
              isPending={isPending}
              key={tag.id}
              onApply={onApply}
              onRemove={onRemove}
              tag={tag}
            />
          ))}
        </div>
      ) : null}
      {initiallyApplied.length > 0 && initiallyAvailable.length > 0 ? (
        <Separator />
      ) : null}
      {initiallyAvailable.length > 0 ? (
        <div className="px-1 py-1">
          {initiallyApplied.length > 0 ? (
            <p className="px-2 py-1 text-muted-foreground text-xs">All tags</p>
          ) : null}
          {initiallyAvailable.map((tag) => (
            <StableTagPickerItem
              appliedIds={appliedIds}
              canApply={canApply}
              canRemove={canRemove}
              isPending={isPending}
              key={tag.id}
              onApply={onApply}
              onRemove={onRemove}
              tag={tag}
            />
          ))}
        </div>
      ) : null}
      {showCreateOption ? (
        <>
          <Separator />
          <button
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
            onClick={onCreate}
            type="button"
          >
            <PlusIcon className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="flex-1">Create &ldquo;{search.trim()}&rdquo;</span>
            <kbd className="rounded border bg-muted px-1 font-mono text-[10px] text-muted-foreground">
              Enter
            </kbd>
          </button>
        </>
      ) : null}
      {showNoResults ? (
        <p className="px-3 py-4 text-center text-muted-foreground text-sm">
          No tags found
        </p>
      ) : null}
    </div>
  );
}

function StableTagPickerItem({
  tag,
  appliedIds,
  canApply,
  canRemove,
  isPending,
  onApply,
  onRemove,
}: Readonly<{
  tag: TagSummary;
  appliedIds: ReadonlySet<string>;
  canApply: boolean;
  canRemove: boolean;
  isPending: (tagId: string) => boolean;
  onApply: (tagId: string) => void;
  onRemove: (tagId: string) => void;
}>) {
  const applied = appliedIds.has(tag.id);
  const canToggle = applied ? canRemove : canApply;
  const toggle = applied ? onRemove : onApply;
  return (
    <TagPickerItem
      applied={applied}
      onClick={canToggle ? () => toggle(tag.id) : undefined}
      pending={isPending(tag.id)}
      tag={tag}
    />
  );
}

function TagPickerItem({
  tag,
  applied,
  pending,
  onClick,
}: Readonly<{
  tag: TagSummary;
  applied?: boolean;
  pending: boolean;
  onClick?: () => void;
}>) {
  const removeDescriptionId = useId();
  const removable = Boolean(applied && onClick && !pending);
  const AppliedIcon = removable ? XIcon : CheckIcon;
  return (
    <>
      <button
        aria-busy={pending}
        aria-describedby={removable ? removeDescriptionId : undefined}
        aria-pressed={Boolean(applied)}
        className={cn(
          "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted",
          applied && "text-muted-foreground"
        )}
        disabled={pending || !onClick}
        onClick={onClick}
        type="button"
      >
        <TagChip size="sm" tag={tag} />
        {pending ? (
          <Loader2Icon aria-hidden className="ml-auto size-3.5 animate-spin" />
        ) : null}
        {applied && !pending ? (
          <AppliedIcon aria-hidden className="ml-auto size-3.5" />
        ) : null}
      </button>
      {removable ? (
        <span hidden id={removeDescriptionId}>
          {BULK_REMOVE_TAG_ACTION_LABEL}
        </span>
      ) : null}
    </>
  );
}
