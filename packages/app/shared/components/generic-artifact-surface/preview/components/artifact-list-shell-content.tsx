"use client";
import type { ProjectArtifactPlacementSource } from "@repo/api/src/types/project-artifact-placement";
import { formatCreatedArtifactToast } from "@repo/app/shared/components/artifact-creation/creation-copy";
import { ListSurface } from "@repo/app/shared/components/list-surface/list-surface";
import { useMobileBottomNavPresent } from "@repo/app/shared/components/mobile-bottom-nav-presence";
import { AppendLoadingOwner } from "@repo/app/shared/components/product-grid-table-v2";
import type { PagedListGroupedContinuation } from "@repo/app/shared/hooks/use-paged-list-surface";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import {
  GridTableListSurfaceBandChrome,
  GridTableListSurfaceBulkFlow,
  GridTableListSurfaceBulkPlacement,
  GridTableListSurfaceMetricsPlacement,
  GridTableListSurfaceRootChrome,
  GridTableListSurfaceScrollChrome,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  type TableCustomFieldDefinition as CustomFieldDefinition,
  TableAddFieldDialog,
  type TableCustomFieldReferenceSource,
} from "@repo/design-system/components/ui/table-add-field-dialog";
import { TableSelectionAnnouncer } from "@repo/design-system/components/ui/table-bulk-action-bar";
import { useIsomorphicLayoutEffect } from "@repo/design-system/hooks/use-isomorphic-layout-effect";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import type {
  GridTableV2LeadCollapse,
  GridTableV2LeadContext,
} from "@repo/design-system/lib/grid-table-v2-types";
import { Layers2Icon } from "lucide-react";
import { type ReactNode, type Ref, useRef } from "react";
import type { ArtifactStatus, GenericArtifact } from "../fixtures";
import { AddArtifactDialog } from "./add-artifact-dialog";
import { buildCreatedArtifact } from "./artifact-creation";
import type { ArtifactHierarchyDropPlacement } from "./artifact-hierarchy";
import { ArtifactTypeIcons } from "./artifact-icons";
import { clearSelection } from "./artifact-list-bulk-actions";
import { ArtifactTablePagination } from "./artifact-list-cells";
import { ArtifactBulkActionBar } from "./artifact-list-control-adapters";
import type { ArtifactListEmptyStatePort } from "./artifact-list-empty-state";
import { ARTIFACT_LIST_RESULTS_ATTRIBUTE } from "./artifact-list-results-attribute";
import type { useGenericArtifactListController } from "./artifact-list-shell-controller";
import {
  ArtifactListResultsBody,
  artifactListSummary,
  useArtifactListResultsRef,
} from "./artifact-list-shell-sections";
import { ArtifactListToolbar } from "./artifact-list-toolbar";

export function ArtifactListShellContent(
  props: ArtifactListShellController & { host?: ArtifactListHostRendering }
) {
  const {
    applyBulkAction,
    applyBulkStatus,
    bulkStatusOptions,
    groupBy,
    moveSelectionToProject,
    pageSize,
    projectMove,
    selectedArtifactIds,
    selectionAnchorId,
    selectionNoun,
    setPage,
    setPageSize,
    setSelectedArtifactIds,
    tagDefinitions,
    variant,
  } = props;
  const reconcileSelection = useRef(props.reconcileSelection);
  reconcileSelection.current = props.reconcileSelection;
  const unmountedVisibleArtifacts = resolveUnmountedVisibleArtifacts(props);
  const footer = resolveFooterRange(props);
  useIsomorphicLayoutEffect(() => {
    if (unmountedVisibleArtifacts !== undefined) {
      reconcileSelection.current(unmountedVisibleArtifacts);
    }
  }, [unmountedVisibleArtifacts]);
  const resultsRef = useArtifactListResultsRef(props);
  const isPage = variant === "page";
  const bottomNavPresent = useMobileBottomNavPresent();
  const host = props.host;
  return (
    <ListSurface
      capabilities={{
        bulk: (
          <div className="contents" data-preserve-artifact-selection="">
            {}
            {renderArtifactHostSlot(
              host,
              "bulkActions",
              selectedArtifactIds.size >= 2 ||
                (selectedArtifactIds.size === 1 && projectMove) ? (
                <ArtifactBulkActionBar
                  count={selectedArtifactIds.size}
                  currentTags={tagDefinitions}
                  noun={selectionNoun}
                  onAction={applyBulkAction}
                  onClear={() =>
                    clearSelection(setSelectedArtifactIds, selectionAnchorId)
                  }
                  onProjectMove={
                    projectMove ? moveSelectionToProject : undefined
                  }
                  onStatusChange={applyBulkStatus}
                  projectMoveDestinations={projectMove?.destinations}
                  statusOptions={bulkStatusOptions}
                />
              ) : null
            )}
          </div>
        ),
        frame: {
          beforeTable: (
            <TableSelectionAnnouncer
              count={selectedArtifactIds.size}
              noun={
                host?.bulkActionsNoun ?? {
                  one: selectionNoun.singular,
                  other: selectionNoun.plural,
                }
              }
            />
          ),
          bulkFlow: GridTableListSurfaceBulkFlow.Floating,
          bulkPlacement: GridTableListSurfaceBulkPlacement.AfterPagination,
          metricsPlacement: GridTableListSurfaceMetricsPlacement.Scroller,
          paginationChrome: GridTableListSurfaceBandChrome.Bare,
          className: artifactListRootClass(isPage, bottomNavPresent),
          rootChrome: GridTableListSurfaceRootChrome.Plain,
          scrollChrome: artifactListScrollChrome(isPage, props.layout),
          tableScrollMarker: ARTIFACT_LIST_RESULTS_ATTRIBUTE,
          toolbarChrome: GridTableListSurfaceBandChrome.Bare,
          trailing: renderArtifactListCreation(props),
        },
        pagination: {
          appendLoadingOwner: AppendLoadingOwner.Host,
          fallback: {
            onCellNearEnd: host?.onCellNearEnd,
            onNearEnd: host?.onNearEnd,
            restoreKey: host?.scrollRestoreKey,
            rowCount: props.displayedArtifacts.length,
          },
          footer: host?.pagedSource
            ? host.pagedFooter
            : renderArtifactHostSlot(
                host,
                "pagination",
                groupBy === "none" ? (
                  <ArtifactTablePagination
                    isTotalPartial={hierarchyTotalIsPartial(host)}
                    onPageChange={setPage}
                    onPageSizeChange={(size) => {
                      setPageSize(size);
                      setPage(0);
                    }}
                    page={footer.page}
                    pageSize={pageSize}
                    rangeEnd={footer.rangeEnd}
                    rangeStart={footer.rangeStart}
                    total={footer.total}
                    totalPages={footer.totalPages}
                  />
                ) : null
              ),
          grouped: host?.groupedContinuation,
          paged: host?.pagedSource,
        },
        scroll: { ref: resultsRef, testId: null },
        summary: artifactListSummary(props),
        table: <ArtifactListResultsBody controller={props} />,
        toolbar: <ArtifactListToolbar controller={props} />,
      }}
    />
  );
}

function renderArtifactListCreation(
  props: ArtifactListShellController & { host?: ArtifactListHostRendering }
): ReactNode {
  const {
    addArtifactOpen,
    addFieldOpen,
    artifacts,
    boardCreationStatus,
    creationConfig,
    customFields,
    onArtifactsChange,
    onOpenArtifact,
    openCreatedArtifactAfterCreate,
    setAddArtifactOpen,
    setAddFieldOpen,
    setArtifacts,
    setArtifactsState,
    setBoardCreationStatus,
    setColumnOrder,
    setCustomFields,
    setPage,
    setVisibleColumnIds,
  } = props;
  if (props.host && "creation" in props.host) {
    return props.host.creation;
  }
  return (
    <>
      <TableAddFieldDialog
        onCreate={(draft) => {
          const field: CustomFieldDefinition = {
            ...draft,
            id: `custom-${globalThis.crypto.randomUUID()}`,
          };
          setCustomFields((current) => [...current, field]);
          setColumnOrder((current) => [...current, field.id]);
          setVisibleColumnIds((current) => new Set(current).add(field.id));
        }}
        onOpenChange={setAddFieldOpen}
        open={addFieldOpen}
        referenceSources={GENERIC_ARTIFACT_REFERENCE_SOURCES}
      />
      <AddArtifactDialog
        artifacts={artifacts}
        config={creationConfig}
        customFields={customFields}
        initialStatus={boardCreationStatus}
        onCreate={(values, options) => {
          const previousArtifacts = artifacts;
          const createdArtifact = buildCreatedArtifact({
            config: creationConfig,
            nextNumber: artifacts.length + 1,
            values,
          });
          const nextArtifact = createdArtifact;
          setArtifacts((current) => [nextArtifact, ...current]);
          setPage(0);
          if (
            openCreatedArtifactAfterCreate &&
            options?.openAfterCreate !== false
          ) {
            onOpenArtifact(nextArtifact);
          }
          toast.success(
            options?.draft
              ? `${nextArtifact.slug} saved as draft`
              : formatCreatedArtifactToast(nextArtifact.slug),
            {
              action: {
                label: "Undo",
                onClick: () => {
                  setArtifactsState(previousArtifacts);
                  onArtifactsChange?.(previousArtifacts);
                },
              },
            }
          );
        }}
        onOpenChange={(open) => {
          setAddArtifactOpen(open);
          if (!open) {
            setBoardCreationStatus(null);
          }
        }}
        open={addArtifactOpen}
      />
    </>
  );
}

export type ArtifactListShellController = ReturnType<
  typeof useGenericArtifactListController
>;

export type ArtifactListRowPlacementPort = {
  offered: boolean;

  enabled: boolean;
  canDrop: (
    artifact: GenericArtifact,
    target: GenericArtifact,
    placement: ArtifactHierarchyDropPlacement,
    selectedIds: ReadonlySet<string>
  ) => boolean;
  onDrop: (
    artifact: GenericArtifact,
    target: GenericArtifact,
    placement: ArtifactHierarchyDropPlacement,
    selectedIds: ReadonlySet<string>,

    source?: ArtifactRowDropSource
  ) => void;

  onRowPointerDown?: (artifactId: string) => void;

  prepareDrop?: (artifactId: string) => Promise<void>;

  canPlaceRow?: (artifact: GenericArtifact) => boolean;
};

export type ArtifactListHostRendering = {
  /** The host supplies the collapse target and the actual list scrollport. */
  collapsePinnedLead?: GridTableV2LeadCollapse;

  hierarchyGrid?: boolean;

  isHierarchyTotalPartial?: boolean;

  compactTreeLead?: boolean;

  renderRowHandle?: (artifact: GenericArtifact) => ReactNode;

  renderSharedToolbar?: (controller: ArtifactListShellController) => ReactNode;

  rowPlacement?: ArtifactListRowPlacementPort;
  onRequestBoardCreate?: (status: ArtifactStatus) => void;

  canGroupDropField?: (field: string) => boolean;

  groupDropWritesOrder?: boolean;
  canGroupDrop?: (
    artifact: GenericArtifact,
    primaryField: string,
    primaryValue: string,
    secondaryField?: string,
    secondaryValue?: string
  ) => boolean;
  summary?: ReactNode;
  resultsState?: ReactNode;

  emptyState?: ArtifactListEmptyStatePort;
  resultsNotice?: ReactNode;

  pagedSource?: PagedListSource<GenericArtifact>;
  groupedContinuation?: PagedListGroupedContinuation;

  scrollRestoreKey?: string | null;

  appendLoading?: ReactNode;

  loadingRowsLabel?: string;

  loadingRowsSilent?: boolean;

  onNearEnd?: () => void;

  onCellNearEnd?: (cellId: string) => void;

  onColumnFilterOpenChange?: (open: boolean) => void;

  loadBoardLanePagesOnMount?: boolean;

  pagedFooter?: ReactNode;
  pagination?: ReactNode;
  creation?: ReactNode;
  bulkActions?: ReactNode;

  bulkActionsNoun?: CountNoun;
  resultsRef?: Ref<HTMLDivElement>;
  renderCell?: (columnId: string, artifact: GenericArtifact) => ReactNode;
  renderBoardTitle?: (artifact: GenericArtifact, href: string) => ReactNode;
  renderBoardStatusMenu?: (artifact: GenericArtifact) => ReactNode;
  /** A row's right-click context menu items, or `null` for none (ISS-14491). */
  renderRowContextMenu?: RowContextMenuRenderer<GenericArtifact>;
  renderLead?: (
    artifact: GenericArtifact,
    context: GridTableV2LeadContext
  ) => ReactNode;
};

export function renderArtifactHostSlot(
  host: ArtifactListHostRendering | undefined,
  slot: "pagination" | "bulkActions" | "summary",
  fallback: ReactNode
): ReactNode {
  if (host && slot in host) {
    return host[slot];
  }
  return fallback;
}

const GENERIC_ARTIFACT_REFERENCE_SOURCES: readonly TableCustomFieldReferenceSource[] =
  [
    {
      icon: ArtifactTypeIcons.Session,
      label: "Sessions",
      value: "Sessions",
    },
    { icon: ArtifactTypeIcons.Issue, label: "Issues", value: "Issues" },
    {
      icon: ArtifactTypeIcons.Branch,
      label: "Branches",
      value: "Branches",
    },
    {
      icon: ArtifactTypeIcons.Document,
      label: "Documents",
      value: "Documents",
    },
    {
      icon: ArtifactTypeIcons.Agent,
      label: "Agentic Components",
      value: "Agentic Components",
    },
    { icon: Layers2Icon, label: "Projects", value: "Projects" },
  ];

function artifactListScrollChrome(
  isPage: boolean,
  layout: ArtifactListShellController["layout"]
): GridTableListSurfaceScrollChrome {
  if (!isPage) {
    return GridTableListSurfaceScrollChrome.Visible;
  }
  return layout === "board"
    ? GridTableListSurfaceScrollChrome.ContainedFill
    : GridTableListSurfaceScrollChrome.Contained;
}

function resolveUnmountedVisibleArtifacts(
  controller: ArtifactListShellController & { host?: ArtifactListHostRendering }
): readonly GenericArtifact[] | undefined {
  if (controller.layout === "board") {
    return NO_VISIBLE_ARTIFACTS;
  }
  if (controller.host && "resultsState" in controller.host) {
    return controller.pagedArtifacts;
  }
  return undefined;
}

function hierarchyTotalIsPartial(
  host: ArtifactListHostRendering | undefined
): boolean {
  return host?.hierarchyGrid === true && host.isHierarchyTotalPartial === true;
}

const NO_VISIBLE_ARTIFACTS: readonly GenericArtifact[] = [];

function resolveFooterRange(
  controller: ArtifactListShellController & { host?: ArtifactListHostRendering }
) {
  const hierarchyPage = controller.host?.hierarchyGrid
    ? controller.hierarchyPage
    : null;
  const page = hierarchyPage?.safePage ?? controller.clampedPage;
  const rowCount =
    hierarchyPage?.matchesOnPage ?? controller.pagedArtifacts.length;
  const total = hierarchyPage?.total ?? controller.sortedArtifacts.length;
  const pageStart =
    hierarchyPage?.matchesBeforePage ?? page * controller.pageSize;
  return {
    page,
    rangeEnd: Math.min(pageStart + rowCount, total),
    rangeStart: total === 0 ? 0 : pageStart + 1,
    total,
    totalPages: hierarchyPage?.totalPages ?? controller.totalPages,
  };
}

export function artifactListRootClass(
  isPage: boolean,
  bottomNavPresent: boolean
): string {
  if (!isPage) {
    return "overflow-visible";
  }
  return bottomNavPresent ? "overflow-hidden max-md:pb-14" : "overflow-hidden";
}

export type ArtifactRowDropSource =
  | typeof ProjectArtifactPlacementSource.Keyboard
  | typeof ProjectArtifactPlacementSource.Pointer;
