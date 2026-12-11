"use client";

import type { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import {
  Card,
  CardContent,
  CardHeader,
} from "@repo/design-system/components/ui/card";
import { CountCell } from "@repo/design-system/components/ui/count-cell";
import { FavoriteButton } from "@repo/design-system/components/ui/favorite-button";
import { GridContextualAction } from "@repo/design-system/components/ui/grid-interaction-contract";
import type { GridTableV2Column as GridTableColumn } from "@repo/design-system/components/ui/grid-table-v2";
import { GridTableV2CompactLabel } from "@repo/design-system/components/ui/grid-table-v2-compact-label";
import { Input } from "@repo/design-system/components/ui/input";
import { MonoIdCell } from "@repo/design-system/components/ui/mono-id-cell";
import type { TableCustomFieldDefinition as CustomFieldDefinition } from "@repo/design-system/components/ui/table-add-field-dialog";
import { TABLE_PAGE_SIZE_OPTIONS_EXTENDED } from "@repo/design-system/components/ui/table-page-size-select";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { cn } from "@repo/design-system/lib/utils";
import { MessageSquareIcon, PencilIcon } from "lucide-react";
import {
  type AnchorHTMLAttributes,
  type ComponentType,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { ListSurfacePaginationFooter } from "../../../list-surface-pagination-footer";
import { GenericArtifactStatusEditor } from "../../generic-artifact-status-mark";
import type { GenericArtifact } from "../fixtures";
import { CustomFieldCell } from "./artifact-custom-field-cell";
import {
  EditableOwnerCell,
  EditableTagsCell,
  showSavedToast,
} from "./artifact-list-custom-cells";
import {
  type ArtifactListColumnExtension,
  kindIcon,
} from "./artifact-list-model";
import type { ArtifactListPageSize } from "./artifact-list-remembered-view";
import { CollaboratorsEditor } from "./generic-artifact-detail-shell";

export function GenericArtifactLead({
  artifact,
  showSlug = true,
  collapseOnScroll = false,
}: {
  artifact: GenericArtifact;
  showSlug?: boolean;
  collapseOnScroll?: boolean;
}) {
  const Icon = kindIcon[artifact.kind];

  return (
    <span
      className="flex min-w-0 items-center gap-2 overflow-hidden font-medium text-sm"
      data-grid-lead-normal={collapseOnScroll ? "" : undefined}
    >
      <Icon
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
        data-grid-lead-secondary={collapseOnScroll ? "" : undefined}
      />
      {showSlug ? (
        <span
          className="min-w-3 truncate font-normal text-muted-foreground"
          data-grid-lead-identifier={collapseOnScroll ? "" : undefined}
        >
          {artifact.slug}
        </span>
      ) : null}
      {}
      <span
        className="min-w-8 grow basis-8 truncate"
        data-grid-lead-title={collapseOnScroll ? "" : undefined}
      >
        {artifact.title}
      </span>
    </span>
  );
}

export function EditableArtifactLead({
  artifact,
  linkComponent: LinkComponent = "a",
  onCommit,
  onOpenArtifact,
  openHref,
  showSlug = true,
  variant = ArtifactLeadVariant.List,
  narrow = false,
  preferTitleSpace = false,
  collapseOnScroll = false,
}: {
  artifact: GenericArtifact;
  onCommit: (
    artifactId: string,
    title: string,
    options?: { advanceToNewRow?: boolean }
  ) => void;
  onOpenArtifact: (artifact: GenericArtifact) => void;
  openHref?: string;
  showSlug?: boolean;
  variant?: ArtifactLeadVariant;

  narrow?: boolean;

  preferTitleSpace?: boolean;
  /** Allows this link to supply a short label while its pinned lead shrinks. */
  collapseOnScroll?: boolean;
  linkComponent?:
    | "a"
    | ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(artifact.title);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);
  const finish = (save: boolean, advanceToNewRow = false) => {
    if (save && draft.trim()) {
      onCommit(artifact.id, draft, { advanceToNewRow });
    } else {
      setDraft(artifact.title);
    }
    setEditing(false);
  };
  if (editing) {
    return (
      <Input
        aria-label={`Edit artifact name for ${artifact.slug}`}
        className="h-8 w-full"
        onBlur={() => finish(true)}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            finish(true, true);
          } else if (event.key === "Escape") {
            finish(false);
          }
        }}
        ref={inputRef}
        value={draft}
      />
    );
  }
  const wideLinkClass = preferTitleSpace
    ? "max-w-[calc(100%-3rem)] shrink-0 overflow-hidden"
    : "max-w-[calc(100%-4rem)] shrink-0 overflow-hidden";
  const wideSelectionClass = preferTitleSpace
    ? "h-full min-w-4 flex-1 cursor-default"
    : "h-full min-w-8 flex-1 cursor-default";
  const Icon = kindIcon[artifact.kind];
  const compactLabel =
    collapseOnScroll && showSlug ? artifact.slug?.trim() : undefined;
  return (
    <div
      className={cn(
        "group/lead flex w-full min-w-0",
        variant === ArtifactLeadVariant.Board && "items-start",
        variant !== ArtifactLeadVariant.Board && "h-8 items-center"
      )}
      data-grid-lead-content={collapseOnScroll ? "" : undefined}
    >
      <LinkComponent
        className={cn(
          "min-w-0 text-left hover:underline",
          variant === ArtifactLeadVariant.Board && "flex-1",
          variant !== ArtifactLeadVariant.Board &&
            (narrow ? "flex-1" : wideLinkClass)
        )}
        data-grid-lead-link={collapseOnScroll ? "" : undefined}
        href={openHref ?? "#"}
        onClick={(event) => {
          event.stopPropagation();
          if (
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          event.preventDefault();
          onOpenArtifact(artifact);
        }}
      >
        {variant === ArtifactLeadVariant.Board ? (
          <span className="whitespace-normal font-medium text-base leading-6">
            {artifact.title}
          </span>
        ) : (
          <GenericArtifactLead
            artifact={artifact}
            collapseOnScroll={collapseOnScroll}
            showSlug={showSlug}
          />
        )}
        {compactLabel ? (
          <GridTableV2CompactLabel
            className="font-normal text-muted-foreground text-sm"
            icon={<Icon className="size-3.5 shrink-0" />}
          >
            {compactLabel}
          </GridTableV2CompactLabel>
        ) : null}
      </LinkComponent>
      <GridContextualAction asChild legacyReveal="lead">
        <button
          aria-label={`Edit artifact name for ${artifact.slug}`}
          className={cn(
            "ml-1 flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",

            narrow &&
              "pointer-events-none focus-visible:pointer-events-auto group-hover/lead:pointer-events-auto"
          )}
          data-grid-lead-action={collapseOnScroll ? "" : undefined}
          data-grid-primary-editor=""
          onClick={(event) => {
            event.stopPropagation();
            setEditing(true);
          }}
          type="button"
        >
          <PencilIcon className="size-3.5" />
        </button>
      </GridContextualAction>
      <span
        aria-hidden
        className={narrow ? "hidden" : wideSelectionClass}
        data-row-selection-surface=""
      />
    </div>
  );
}

export function GenericArtifactCard({
  additionalColumns,
  artifact,
  columns,
  customFields,
  favorited,
  onFavoriteChange,
  onOpenArtifact,
  onSelectedChange,
  referenceArtifacts,
  selected,
  selectionManagedByWrapper = false,
  renderCell,
  renderLead,
}: {
  additionalColumns: readonly ArtifactListColumnExtension[];
  artifact: GenericArtifact;
  columns: readonly GridTableColumn[];
  customFields: CustomFieldDefinition[];
  favorited: boolean;
  onFavoriteChange: (favorited: boolean) => void;
  onOpenArtifact: (artifact: GenericArtifact) => void;
  onSelectedChange: (selected: boolean) => void;
  referenceArtifacts: readonly GenericArtifact[];
  selected: boolean;
  selectionManagedByWrapper?: boolean;
  renderCell?: (columnId: string, artifact: GenericArtifact) => ReactNode;
  renderLead?: (artifact: GenericArtifact) => ReactNode;
}) {
  return (
    <Card
      className={cn(
        "gap-3 py-4",
        selected && "border-primary/30 bg-primary/10"
      )}
      data-state={selected ? "selected" : undefined}
      onClick={
        selectionManagedByWrapper
          ? undefined
          : (event) => {
              const target = event.target as HTMLElement;
              if (
                target.closest(
                  "button, a, input, textarea, select, [role='button']"
                )
              ) {
                return;
              }
              onSelectedChange(!selected);
            }
      }
    >
      <CardHeader className="flex flex-row items-center gap-2 px-4">
        {renderLead ? (
          <div className="min-w-0 flex-1 text-left">{renderLead(artifact)}</div>
        ) : (
          <button
            className="min-w-0 flex-1 text-left"
            onClick={() => onOpenArtifact(artifact)}
            type="button"
          >
            <GenericArtifactLead artifact={artifact} />
          </button>
        )}
        <GridContextualAction>
          <FavoriteButton
            addLabel={`Add ${artifact.title} to favorites`}
            isFavorite={favorited}
            onToggle={onFavoriteChange}
            removeLabel={`Remove ${artifact.title} from favorites`}
          />
        </GridContextualAction>
      </CardHeader>
      <CardContent className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-4">
        {columns.map((column) => (
          <div className="contents" key={column.id}>
            <span className="text-muted-foreground text-xs">
              {column.label}
            </span>
            <span className="min-w-0 text-sm">
              {renderCell
                ? renderCell(column.id, artifact)
                : (additionalColumns
                    .find((extension) => extension.id === column.id)
                    ?.renderCell(artifact) ??
                  renderGenericArtifactCell(
                    column.id,
                    artifact,
                    customFields,
                    referenceArtifacts
                  ))}
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
export function ArtifactTablePagination({
  page,
  pageSize,
  rangeStart,
  rangeEnd,
  total,
  totalPages,
  isTotalPartial = false,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  rangeStart: number;
  rangeEnd: number;
  total: number;
  totalPages: number;

  isTotalPartial?: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: ArtifactListPageSize) => void;
}) {
  return (
    <div className="flex shrink-0 border-t px-4 py-3">
      <ListSurfacePaginationFooter
        formatRange={() =>
          `${rangeStart}–${rangeEnd} of ${total}${isTotalPartial ? "+" : ""}`
        }
        isPlaceholderPage={false}
        onPageChange={onPageChange}
        onPageSizeChange={(size) => {
          const match = TABLE_PAGE_SIZE_OPTIONS_EXTENDED.find(
            (option) => option === size
          );
          if (match !== undefined) {
            onPageSizeChange(match);
          }
        }}
        page={page}
        pageSize={pageSize}
        rowsOnPage={rangeEnd === 0 ? 0 : rangeEnd - rangeStart + 1}
        total={total}
        totalPages={totalPages}
      />
    </div>
  );
}

export function renderGenericArtifactCell(
  columnId: string,
  artifact: GenericArtifact,
  customFields: CustomFieldDefinition[],
  referenceArtifacts: readonly GenericArtifact[],
  onArtifactChange?: (
    artifactId: string,
    patch: Partial<GenericArtifact>
  ) => void,
  statusTriggerVariant?: typeof ArtifactStatusVariant.Icon
): ReactNode {
  const customField = customFields.find((field) => field.id === columnId);
  if (customField) {
    return (
      <CustomFieldCell
        artifact={artifact}
        field={customField}
        referenceArtifacts={referenceArtifacts}
      />
    );
  }
  switch (columnId) {
    case "collaborators":
      return (
        <CollaboratorsCell
          names={artifact.collaborators}
          onChange={(collaborators) =>
            onArtifactChange?.(artifact.id, { collaborators })
          }
        />
      );
    case "status":
      return (
        <GenericArtifactStatusEditor
          artifact={artifact}
          onChange={(status) => {
            const previous = artifact.status;
            const previousRaw = artifact.statusRaw;
            onArtifactChange?.(artifact.id, {
              status,
              statusRaw: undefined,
            });
            showSavedToast("Status updated", () =>
              onArtifactChange?.(artifact.id, {
                status: previous,
                statusRaw: previousRaw,
              })
            );
          }}
          triggerVariant={statusTriggerVariant}
        />
      );
    case "tags":
      return (
        <EditableTagsCell
          initialTags={artifact.tags}
          onChange={(tags) => onArtifactChange?.(artifact.id, { tags })}
        />
      );

    case "currentVersion":
      return <MonoIdCell label="Version" value={artifact.currentVersion} />;
    case "comments":
      return (
        <CountCell
          count={artifact.commentCount}
          icon={<MessageSquareIcon aria-hidden className="size-3.5" />}
          noun={COMMENTS_NOUN}
        />
      );
    case "owner":
      return (
        <EditableOwnerCell
          initialInitials={artifact.ownerInitials}
          initialOwner={artifact.owner}
          onChange={(owner) => onArtifactChange?.(artifact.id, owner)}
        />
      );
    case "updated":
      return (
        <span className="text-muted-foreground text-xs">
          {artifact.updated}
        </span>
      );
    default:
      return null;
  }
}

function CollaboratorsCell({
  names,
  onChange,
}: {
  names: readonly string[];
  onChange?: (names: string[]) => void;
}) {
  const [selected, setSelected] = useState([...names]);
  useEffect(() => setSelected([...names]), [names]);
  return (
    <CollaboratorsEditor
      emptyLabel="—"
      names={selected}
      onChange={(next) => {
        setSelected(next);
        onChange?.(next);
      }}
      showEditIndicator={false}
    />
  );
}

const COMMENTS_NOUN: CountNoun = { one: "comment", other: "comments" };

export const ArtifactLeadVariant = { List: "list", Board: "board" } as const;
export type ArtifactLeadVariant =
  (typeof ArtifactLeadVariant)[keyof typeof ArtifactLeadVariant];
