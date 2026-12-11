"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactPlacementPosition,
  type ProjectArtifactPlacementRootUpdates,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useEffect, useMemo, useState } from "react";
import { artifactListMenuSelection } from "../../artifacts/components/use-artifact-list-selection-menu";
import { useArtifactListRosterUniverses } from "../../artifacts/hooks/use-artifact-list-roster-universes";
import { useDocumentsPrototypeCustomFields } from "../../documents/components/documents-prototype-custom-fields";
import {
  useFavoriteArtifacts,
  useToggleFavoriteArtifact,
} from "../../documents/hooks/use-artifact-favorites";
import {
  useFavoriteArtifactIds,
  usePendingFavoriteArtifactIds,
} from "../../documents/hooks/use-favorite-artifact-ids";
import {
  useRelatedSessionsMatches,
  useRelatedSessionsSearch,
} from "../../documents/hooks/use-related-sessions";
import { useMixedBulkActionConfirmation } from "../../shared/bulk-actions/mixed-action-confirmation";
import { genericArtifactBulkRow } from "../../shared/bulk-actions/row-kind";
import {
  GenericArtifactKind,
  genericArtifactStatusDefaultForRoot,
  genericArtifactStatusRaw,
} from "../../shared/components/generic-artifact-surface/generic-artifact-status";
import type { ArtifactHierarchyDropPlacement } from "../../shared/components/generic-artifact-surface/preview/components/artifact-hierarchy";
import { artifactManualMoveTarget } from "../../shared/components/generic-artifact-surface/preview/components/artifact-hierarchy-view";
import { ArtifactListSharedToolbar } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shared-toolbar";
import type { ArtifactListShellController } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { useGenericArtifactListController } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { useScrollRestore } from "../../shared/hooks/use-scroll-restore";
import { getUserDisplayName } from "../../shared/lib/user-utils";
import { toastMutationError } from "../../shared/query/query-client";
import { useTeamMembers } from "../../teams/hooks/use-team-members";
import { useCurrentUser } from "../../users/hooks/use-users";
import {
  useArtifactPlacement,
  useArtifactPlacementCapability,
} from "../hooks/use-artifact-placement";
import { useProjectArtifactGroupUpdates } from "../hooks/use-project-artifact-group-updates";
import { useProjectArtifactListMetadata } from "../hooks/use-project-artifact-list-metadata";
import { useProjectArtifactViewStateKey } from "../hooks/use-project-artifact-view-state-key";
import { useProjectInlineIssueCreation } from "../hooks/use-project-inline-issue-creation";
import { useProjectArtifactRowHref } from "../hooks/use-project-nav-origin";
import { useProjectOwnerChipLabels } from "../hooks/use-project-owner-chip-labels";
import {
  useProjectPeopleDetail,
  useSyncProjectPeopleDetail,
} from "../hooks/use-project-people-detail";
import { useProjectsByTeam } from "../hooks/use-projects";
import { projectBoardListToolbar } from "../lib/project-artifact-board-list-filters";
import { projectArtifactCostScope } from "../lib/project-artifact-cost-scope";
import { projectArtifactEmptyState } from "../lib/project-artifact-empty-state";
import { projectArtifactFilterEvidenceUnavailable } from "../lib/project-artifact-filter-evidence";
import {
  hierarchyTargetGroupUpdates,
  projectGroupAuthority,
  projectGroupUpdates,
} from "../lib/project-artifact-group-updates";
import {
  canPlaceProjectArtifactSubtrees,
  projectArtifactDragCarrierId,
  submitProjectArtifactRowDrop,
} from "../lib/project-artifact-hierarchy-drop";
import { projectArtifactListRow } from "../lib/project-artifact-list-adapter";
import {
  PROJECT_COMMON_COLUMNS,
  PROJECT_HIDDEN_COLUMN_IDS,
  PROJECT_HIERARCHY,
  PROJECT_INTRODUCED_COLUMN_IDS,
  type ProjectArtifactMove,
  projectArtifactCommentCount,
  projectArtifactFilterState,
  projectArtifactMatchesCategory,
  projectArtifactSessionOptions,
  projectRelatedSessionFilterStatus,
} from "../lib/project-artifact-list-helpers";
import {
  projectArtifactChildrenComplete,
  projectArtifactHierarchyComplete,
  projectArtifactReadModel,
} from "../lib/project-artifact-read-model";
import { useProjectArtifactRememberedView } from "../lib/project-artifact-remembered-view";
import { projectArtifactRowActionTarget } from "../lib/project-artifact-row-target";
import { writeProjectGroupFields } from "../lib/project-group-field-writes";
import { ProjectArtifactListCell } from "./project-artifact-cells";
import { projectArtifactDueDateColumn } from "./project-artifact-due-date-column";
import { projectArtifactEditHandlers } from "./project-artifact-edit-handlers";
import {
  ProjectArtifactLead,
  ProjectArtifactReorderControl,
} from "./project-artifact-lead";
import {
  openProjectArtifactTarget,
  selectedArtifactIdsForMove,
} from "./project-artifact-list-actions";
import { projectArtifactListBulkActions } from "./project-artifact-list-bulk-actions";
import {
  ProjectArtifactBoardStatusMenu,
  ProjectArtifactListTruncationNotice,
} from "./project-artifact-list-controls";
import type { ProjectArtifactListProps } from "./project-artifact-list-props";
import {
  type ProjectArtifactListHost,
  ProjectArtifactListResult,
} from "./project-artifact-list-result";
import { projectArtifactParentColumn } from "./project-artifact-parent-column";
import { projectArtifactPriorityColumn } from "./project-artifact-priority-column";
import {
  projectArtifactRelatedSessionsColumn,
  SessionFilterResultsState,
} from "./project-artifact-session-filter";
import {
  PROJECT_ARTIFACT_LEGACY_METRIC_ALIASES,
  PROJECT_ARTIFACT_METRICS,
  ProjectArtifactSummary,
} from "./project-artifact-summary";
import { useProjectArtifactTitleRenderers } from "./project-artifact-titles";
import { useAnnounceProjectLoading } from "./project-loading-announcement";
import { useProjectHierarchyLoading } from "./project-tree-expansion-pages";
import {
  projectListSourceSort,
  useProjectArtifactContinuation,
} from "./use-project-artifact-continuation";
import { useProjectArtifactRowMenu } from "./use-project-artifact-row-menu";

export function ProjectArtifactList(props: ProjectArtifactListProps) {
  const persistenceKey = useProjectArtifactViewStateKey(
    props.teamId,
    props.project.id
  );
  return (
    <ProjectArtifactListBody
      key={persistenceKey ?? `${props.teamId}:${props.project.id}`}
      {...props}
      persistenceKey={persistenceKey}
    />
  );
}

function ProjectArtifactListBody({
  project,
  teamId,
  tree,
  loading,
  failed,
  onRetry,
  onRefresh,
  hasMoreRootPages,
  isLoadingMoreRootPages,
  loadMoreRootPages,
  loadMoreRootPagesFailed,
  rootContinuation,
  persistenceKey,
  category = "all",
  tabs,
}: Parameters<typeof ProjectArtifactList>[0] & {
  persistenceKey: string | null;
}) {
  const navigation = useNavigation();
  const rosterUniverses = useArtifactListRosterUniverses();
  const canPlaceArtifacts = useArtifactPlacementCapability(project.id);
  const manualOrderingPermitted = canPlaceArtifacts;
  const currentUser = useCurrentUser();
  const favorites = useFavoriteArtifacts();
  const favorite = useToggleFavoriteArtifact();
  const createInlineIssue = useProjectInlineIssueCreation();
  const { update, setTags: setGroupTags } = useProjectArtifactGroupUpdates();
  const placement = useArtifactPlacement(project.id, canPlaceArtifacts);
  const otherProjects = useProjectsByTeam(teamId);
  const { members: teamMembers } = useTeamMembers({
    teamIds: project.teams.map((team) => team.id),
  });
  const customFields = useDocumentsPrototypeCustomFields();
  const [sessionSearch, setSessionSearch] = useState("");
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(
    null
  );
  const { childLoadByParentId, expandedTree, expansion, expansionLoader } =
    useProjectHierarchyLoading(project.id, tree, persistenceKey);
  const model = useMemo(
    () => projectArtifactReadModel(expandedTree),
    [expandedTree]
  );
  const peopleDetail = useProjectPeopleDetail();
  const metadata = useProjectArtifactListMetadata({
    model,
    visibleArtifactIds: model.orderedArtifactIds,
    includePeople: true,
    includePeopleDetail: peopleDetail.shown,
    includeRelatedSessions: true,
  });
  const eligibleSessionSourceIds = useMemo(
    () =>
      model.orderedArtifactIds.filter(
        (id) => model.artifactsById.get(id)?.type !== ArtifactType.Session
      ),
    [model]
  );
  const sessionMatches = useRelatedSessionsMatches(
    eligibleSessionSourceIds,
    selectedSessionIds,
    selectedSessionIds.length > 0
  );
  const sessionCandidates = useRelatedSessionsSearch(
    eligibleSessionSourceIds,
    sessionSearch,
    sessionSearch.trim().length > 0
  );
  const sessionOptions = useMemo(
    () =>
      projectArtifactSessionOptions(
        metadata.relatedSessions.data?.results ?? {},
        sessionCandidates.data?.items ?? []
      ),
    [metadata.relatedSessions.data, sessionCandidates.data]
  );
  const rows = useMemo(
    () =>
      model.orderedArtifactIds.flatMap((id) => {
        const artifact = model.artifactsById.get(id);
        return artifact
          ? [
              {
                ...projectArtifactListRow(
                  artifact,
                  model.parentByArtifactId.get(id) ?? null,
                  project.name,
                  Date.now()
                ),
                commentCount: projectArtifactCommentCount(
                  artifact,
                  metadata.peopleByArtifactId.get(id)
                ),
                collaborators:
                  metadata.peopleByArtifactId
                    .get(id)
                    ?.collaborators.people.map(
                      (person) =>
                        person.displayName ?? person.login ?? person.id
                    ) ?? [],
              },
            ]
          : [];
      }),
    [model, project.name, metadata.peopleByArtifactId]
  );
  const categoryRows = useMemo(
    () =>
      rows.filter((row) =>
        projectArtifactMatchesCategory(model, row.id, category)
      ),
    [rows, model, category]
  );
  const ownerChipLabels = useProjectOwnerChipLabels(rows);
  const { favoriteIds, isUnavailable: favoritesUnavailable } =
    useFavoriteArtifactIds(favorites);
  const pendingFavoriteIds = usePendingFavoriteArtifactIds();
  const href = useProjectArtifactRowHref(model);
  const controller = useGenericArtifactListController({
    artifacts: categoryRows,
    showAllLoadedRows: rootContinuation !== undefined,
    sourceSort: projectListSourceSort(tree?.hierarchy?.rootOrder),
    controlledArtifacts: true,
    controlledFavoriteIds: favoriteIds,
    controlledFavoritesUnavailable: favoritesUnavailable,
    controlledPendingFavoriteIds: pendingFavoriteIds,
    currentUser: {
      id: currentUser.data?.id ?? "",
      name: currentUser.data ? getUserDisplayName(currentUser.data) : "",
    },
    persistenceKey,
    ownerChipLabels,
    rememberedView: useProjectArtifactRememberedView(
      teamId,
      project.id,
      rosterUniverses
    ),
    ...(category === "all"
      ? {
          hierarchy: {
            ...PROJECT_HIERARCHY,
            initiallyExpanded: false,
            ...expansion,
          },
          manualOrdering: manualOrderingPermitted,
        }
      : { manualOrdering: false }),
    defaultVisibleColumnIds: PROJECT_COMMON_COLUMNS,
    hiddenColumnIds: PROJECT_HIDDEN_COLUMN_IDS,
    introducedColumnIds: PROJECT_INTRODUCED_COLUMN_IDS,
    additionalColumns: [
      projectArtifactParentColumn(model),
      projectArtifactPriorityColumn(),
      projectArtifactDueDateColumn(model),
      ...customFields.columns,
    ],
    relatedSessionsColumn: projectArtifactRelatedSessionsColumn({
      appliedSessionIds: selectedSessionIds,
      matches: sessionMatches,
      onSearchChange: setSessionSearch,
      options: sessionOptions,
      relatedSessions: metadata.relatedSessions,
    }),
    tableQuickFilters: true,
    hasDateDimension: false,
    showDateRangeControl: false,
    showAddArtifactButton: false,
    showBoardAddButton: false,
    showAddFieldButton: true,
    inlineCreate: {
      enabled: true,
      label: "Add issue",
    },
    creationConfig: {
      kind: GenericArtifactKind.Issue,
      noun: "issue",
      slugPrefix: "ISS",
      description: "",
      defaultProject: project.name,
    },
    onOpenArtifact: (row) =>
      openProjectArtifactTarget(
        href(row),
        model.artifactsById.get(row.id)?.type === ArtifactType.Deployment,
        (target) => navigation.navigate(target)
      ),
    onOpenArtifactHref: href,
    legacyMetricAliases: PROJECT_ARTIFACT_LEGACY_METRIC_ALIASES,
    summaryMetricDefinitions: PROJECT_ARTIFACT_METRICS.map((metric) => ({
      ...metric,
      delta: 0,
      deltaPolarity: MetricPolarity.Neutral,
    })),
    buildSummaryMetrics: () => [],
  });
  useSyncProjectPeopleDetail(
    controller.visibleColumnIds,
    peopleDetail.setShown
  );
  const costNarrowed = controller.filtersActive || category !== "all";
  const pagedSource = useProjectArtifactContinuation({
    controller,
    rootContinuation,
    rows: categoryRows,
    identity: [project.id, category],
    tab: category,
    persistenceKey,
  });
  useScrollRestore(
    persistenceKey && !pagedSource ? `${persistenceKey}:scroll` : null,
    scrollContainer
  );
  const controllerSessionIds =
    controller.extensionFilters.relatedSessions?.selectedValues ?? [];
  const selectedSessionKey = JSON.stringify(controllerSessionIds);
  useEffect(() => {
    setSelectedSessionIds(JSON.parse(selectedSessionKey));
  }, [selectedSessionKey]);
  const filterEvidenceUnavailable = projectArtifactFilterEvidenceUnavailable(
    model,
    categoryRows.map((row) => row.id),
    controller,
    metadata.peopleByArtifactId
  );
  const sessionFilter = projectRelatedSessionFilterStatus({
    selectedIds: controllerSessionIds,
    appliedIds: selectedSessionIds,
    isFetching: sessionMatches.isFetching,
    isError: sessionMatches.isError,
  });
  const filterState = projectArtifactFilterState({
    loading,
    failed,
    evidenceUnavailable: filterEvidenceUnavailable,
    sessionFilterPending: sessionFilter.pending,
    sessionFilterFailed: sessionFilter.failed,
  });

  const sessionFilterAnnounced = useAnnounceProjectLoading(
    filterState.unavailable && sessionFilter.pending
  );
  const currentProjectVersion = tree?.projectVersion;
  const manualOrderingAvailable =
    Boolean(currentProjectVersion) && controller.manualOrderingActive;

  const treePlacement =
    controller.hierarchyView.enabled && manualOrderingPermitted;

  const rowDropAvailable = (
    placement: ArtifactHierarchyDropPlacement,
    targetId: string
  ) =>
    manualOrderingAvailable ||
    (controller.sortActive &&
      placement === ProjectArtifactPlacementPosition.Inside &&
      Boolean(currentProjectVersion) &&
      treePlacement &&
      projectArtifactChildrenComplete(model, targetId));
  const selectedGroupAuthority = (
    rowId: string,
    field: string,
    secondary?: string
  ) =>
    selectedIds(rowId).every((id) =>
      projectGroupAuthority(model.artifactsById.get(id)?.type, field, secondary)
    );
  const submitMove = (
    input: ProjectArtifactMove & {
      rootUpdates?: ProjectArtifactPlacementRootUpdates;
      surface?: typeof ArtifactStatusEditSurface.Board;
    },
    sourceProjectVersion = currentProjectVersion
  ) => {
    const destinationProjectId = input.targetProjectId ?? project.id;
    return placement.mutateAsync({
      sourceArtifactIds: input.artifactIds,
      destinationProjectId,
      position:
        input.placement === "start" || input.placement === "end"
          ? ProjectArtifactPlacementPosition.Root
          : input.placement,
      ...(input.targetArtifactId
        ? { targetArtifactId: input.targetArtifactId }
        : {}),
      ...(input.rootUpdates ? { rootUpdates: input.rootUpdates } : {}),
      ...(input.surface ? { surface: input.surface } : {}),
      ...(sourceProjectVersion
        ? {
            expectedProjectVersions: {
              [project.id]: sourceProjectVersion,
            },
          }
        : {}),
      source: input.source,
    });
  };
  // ISS-14491: the shared list's row menu owner, on top of ISS-14409's table.
  const rowActions = useProjectArtifactRowMenu({
    projectId: project.id,
    teamId,
    links: (row) => {
      const rowHref = href(row);
      return {
        href: rowHref,
        ...(rowHref
          ? { onOpenDetail: () => controller.onOpenArtifact(row) }
          : {}),
      };
    },
    markComplete: (id) =>
      projectArtifactEditHandlers(teamMembers, update).onUpdateStatus(
        id,
        IssueStatus.Done,
        ArtifactStatusEditSurface.RowAction
      ),
    resolveTarget: (id) =>
      projectArtifactRowActionTarget(model.artifactsById.get(id), project),
    selection: artifactListMenuSelection(controller, rows),
  });
  const selectedIds = (id: string) =>
    selectedArtifactIdsForMove(id, rows, controller.selectedArtifactIds);
  const mixedDrop = useMixedBulkActionConfirmation();
  const mixedSelection = {
    confirm: mixedDrop.requestConfirmation,
    toBulkRow: (id: string) => {
      const row = rows.find((candidate) => candidate.id === id);
      return row ? genericArtifactBulkRow(row) : null;
    },
  };
  const canPlaceHierarchySubtrees = (
    sourceId: string,
    targetId: string,
    placement: ArtifactHierarchyDropPlacement
  ) =>
    canPlaceProjectArtifactSubtrees(
      rows,
      selectedIds(sourceId),
      targetId,
      placement
    );

  const fieldOnlyDropAllowed = (surface?: ArtifactStatusEditSurface) =>
    (controller.sortActive || category !== "all") &&
    surface !== ArtifactStatusEditSurface.Board &&
    manualOrderingPermitted;

  const performGroupDrop = (
    id: string,
    field: string,
    value: string,
    secondaryField?: string,
    secondaryValue?: string,
    placementPosition: "start" | "end" = "end",
    surface?: ArtifactStatusEditSurface,
    source: Exclude<
      ProjectArtifactPlacementSource,
      typeof ProjectArtifactPlacementSource.Undo
    > = ProjectArtifactPlacementSource.Pointer
  ) => {
    const row = rows.find((item) => item.id === id);
    if (
      !(
        row &&
        selectedIds(id).every((selectedId) =>
          projectGroupAuthority(
            model.artifactsById.get(selectedId)?.type,
            field,
            secondaryField
          )
        )
      )
    ) {
      return;
    }
    const rootUpdates = projectGroupUpdates(
      row,
      [
        [field, value],
        ...(secondaryField && secondaryValue !== undefined
          ? [[secondaryField, secondaryValue]]
          : []),
      ],
      rows,
      selectedIds(id)
    );
    if (!rootUpdates) {
      return;
    }
    if (fieldOnlyDropAllowed(surface)) {
      const settle = (
        input: Omit<Parameters<typeof update.mutateAsync>[0], "id">,
        artifactId: string
      ) =>
        update.mutateAsync({
          ...input,
          id: artifactId,
          recoverableErrorOwner: () => true,
        });
      writeProjectGroupFields(
        {
          onUpdateAssignee: (artifactId, assigneeId) =>
            settle({ assigneeId }, artifactId),
          onUpdatePriority: (artifactId, priority) =>
            settle({ priority }, artifactId),
          onUpdateStatus: (artifactId, status, statusSurface) =>
            settle({ status, surface: statusSurface }, artifactId),
          onSetTags: (artifactId, tagIds) =>
            setGroupTags(
              artifactId,
              rows.find((item) => item.id === artifactId)?.tagIds ?? [],
              tagIds
            ),
        },
        selectedIds(id),
        rootUpdates,
        toastMutationError
      );
      return;
    }
    if (
      !manualOrderingPermitted ||
      (surface !== ArtifactStatusEditSurface.Board && !manualOrderingAvailable)
    ) {
      return;
    }
    submitMove({
      artifactIds: selectedIds(id),
      placement: placementPosition,
      rootUpdates,
      source,
      ...(surface === ArtifactStatusEditSurface.Board ? { surface } : {}),
    }).catch(() => undefined);
  };
  const applyGroupDrop: ArtifactListShellController["applyGroupDrop"] =
    performGroupDrop;

  const groupDropAvailable = (
    rootUpdates: ProjectArtifactPlacementRootUpdates | null | undefined
  ): boolean => {
    if (!rootUpdates) {
      return false;
    }
    if (controller.layout === "board") {
      return Boolean(currentProjectVersion) && manualOrderingPermitted;
    }
    return manualOrderingAvailable || fieldOnlyDropAllowed();
  };
  const rename = (
    id: string,
    title: string,
    options?: { advanceToNewRow?: boolean }
  ) => {
    const advance = () => {
      if (!options?.advanceToNewRow) {
        return;
      }
      const groupKey = controller.groupedArtifacts?.find((group) =>
        group.items.some((row) => row.id === id)
      )?.key;
      controller.setInlineDraftContext({ afterArtifactId: id, groupKey });
    };
    if (model.artifactsById.get(id)?.name === title.trim()) {
      advance();
      return;
    }
    update.mutate({ id, title: title.trim() }, { onSuccess: advance });
  };
  const editHandlers = projectArtifactEditHandlers(teamMembers, update);
  const viewController: ArtifactListShellController = {
    ...controller,
    applyGroupDrop,
    manualOrderingActive: manualOrderingAvailable,
    moveArtifactManually: (id, direction) => {
      if (!manualOrderingAvailable) {
        return;
      }
      const target = artifactManualMoveTarget(
        controller.hierarchyView.rows,
        id,
        direction
      );
      if (
        target &&
        canPlaceHierarchySubtrees(id, target.targetId, target.placement)
      ) {
        submitMove({
          artifactIds: selectedIds(id),
          placement: target.placement,
          targetArtifactId: target.targetId,
          source: ProjectArtifactPlacementSource.Keyboard,
        })
          .then(() => {
            if (
              target.placement === ProjectArtifactPlacementPosition.Inside &&
              !controller.hierarchyView.isExpanded(target.targetId)
            ) {
              controller.hierarchyView.toggleExpanded(target.targetId);
            }
          })
          .catch(() => undefined);
      }
    },
    updateArtifactTitle: rename,
    setArtifactFavorite: (id, next) =>
      favorite.mutate({ artifactId: id, isFavorite: !next }),
    changeArtifactStatus: (id, status) => {
      const row = rows.find((item) => item.id === id);
      const raw =
        row &&
        genericArtifactStatusRaw({ ...row, status, statusRaw: undefined });
      if (raw) {
        update.mutate({
          id,
          status: raw as Parameters<typeof update.mutate>[0]["status"],
          surface: ArtifactStatusEditSurface.Board,
        });
      }
    },
    createInlineArtifact: async (title, groupKey, afterId) => {
      const status =
        controller.groupBy === "status" && groupKey
          ? genericArtifactStatusDefaultForRoot(
              GenericArtifactKind.Issue,
              groupKey
            )
          : null;
      const raw = status
        ? genericArtifactStatusRaw({ kind: GenericArtifactKind.Issue, status })
        : IssueStatus.Todo;
      const groupedDefaults = groupKey
        ? projectGroupUpdates(
            { kind: GenericArtifactKind.Issue },
            [[controller.groupBy, groupKey]],
            rows
          )
        : {};
      await createInlineIssue({
        input: {
          type: DocumentType.Feature,
          projectId: project.id,
          title,
          content: "",
          status: raw as IssueStatus,
          ...(groupedDefaults?.assigneeId
            ? { assigneeId: groupedDefaults.assigneeId }
            : {}),
          ...(groupedDefaults?.priority
            ? { priority: groupedDefaults.priority }
            : {}),
        },
        groupKey,
        afterId: manualOrderingAvailable ? afterId : undefined,
        refresh: onRefresh,
        place: (id, targetArtifactId, revision) =>
          submitMove(
            {
              artifactIds: [id],
              placement: ProjectArtifactPlacementPosition.After,
              targetArtifactId,
              source: ProjectArtifactPlacementSource.Keyboard,
            },
            revision
          ),
        advance: (id) =>
          controller.setInlineDraftContext({ afterArtifactId: id, groupKey }),
      });
    },
  };
  const titleRenderers = useProjectArtifactTitleRenderers({
    artifactTypeOf: (artifactId) => model.artifactsById.get(artifactId)?.type,
    onCommit: rename,
    onOpenArtifact: controller.onOpenArtifact,
  });
  const renderProjectLead = (
    row: GenericArtifact,
    context: Parameters<NonNullable<ProjectArtifactListHost["renderLead"]>>[1],
    treeGrid: boolean
  ) => (
    <ProjectArtifactLead
      context={context}
      controller={controller}
      editHandlers={editHandlers}
      href={href(row)}
      model={model}
      performGroupDrop={performGroupDrop}
      rename={rename}
      row={row}
      treeGrid={treeGrid}
      treeReadState={
        treeGrid
          ? {
              childLoadByParentId,
              hierarchyByArtifactId: model.hierarchyByArtifactId,
            }
          : undefined
      }
      viewController={viewController}
    />
  );
  const host = {
    pagedSource,
    ...titleRenderers,
    renderBoardStatusMenu: (row: GenericArtifact) => {
      const source = model.artifactsById.get(row.id);
      return (
        <ProjectArtifactBoardStatusMenu
          artifact={source}
          editHandlers={editHandlers}
        />
      );
    },
    groupDropWritesOrder: true,
    rowPlacement: {
      offered: manualOrderingPermitted,
      enabled: treePlacement,
      onDrop: (row, target, placement) => {
        if (rowDropAvailable(placement, target.id)) {
          submitProjectArtifactRowDrop({
            row,
            target,
            placement,
            controller,
            rows,
            sourceIds: selectedIds(row.id),
            submitMove,
            nestLast: controller.sortActive,
            mixedSelection,
          });
        }
      },

      canDrop: (row, target, placement) =>
        rowDropAvailable(placement, target.id) &&
        hierarchyTargetGroupUpdates(row.id, target.id, controller, rows) !==
          null &&
        canPlaceProjectArtifactSubtrees(
          rows,
          [projectArtifactDragCarrierId(rows, selectedIds(row.id), row.id)],
          target.id,
          placement
        ),
    },
    ...(filterState.unavailable
      ? {
          pagination: null,
          resultsState: (
            <SessionFilterResultsState
              columnIds={controller.visibleColumnIds}
              onRetry={() => {
                onRetry();
                sessionMatches.refetch?.();
              }}
              pageAnnounces={sessionFilterAnnounced}
              pending={sessionFilter.pending}
            />
          ),
        }
      : {
          emptyState: projectArtifactEmptyState(controller, {
            failed,
            hasMoreRootPages,
            loading,
            onRetry,
            rowCount: categoryRows.length,
          }),
        }),
    resultsNotice: model.truncation ? (
      <ProjectArtifactListTruncationNotice
        tree={tree}
        typed={category !== "all"}
      />
    ) : undefined,
    renderSharedToolbar: (shell: ArtifactListShellController) => (
      <ArtifactListSharedToolbar
        controller={shell}
        foldWhenCrowded
        leading={tabs}
        toolbarAddField={false}
      />
    ),
    resultsRef: setScrollContainer,
    summary: (
      <ProjectArtifactSummary
        category={category}
        failed={filterState.summaryFailed}
        filterScope={
          costNarrowed
            ? projectArtifactCostScope({
                category,
                controller,
                currentUserId: currentUser.data?.id ?? "",
                customFields: customFields.fields,
              })
            : undefined
        }
        filtersActive={controller.filtersActive}
        listToolbar={projectBoardListToolbar(controller, customFields.columns)}
        loading={filterState.summaryLoading}
        matchingArtifacts={controller.matchingArtifacts}
        model={model}
        project={project}
        visibleMetricKeys={controller.visibleMetricKeys}
      />
    ),
    ...rowActions.host,
    creation: (
      <>
        {rowActions.dialogs}
        {customFields.renderDialog(
          controller.addFieldOpen,
          controller.setAddFieldOpen,
          (id) => {
            controller.setColumnOrder((order) => [...order, id]);
            controller.setVisibleColumnIds((ids) => new Set([...ids, id]));
          }
        )}
      </>
    ),
    bulkActions: projectArtifactListBulkActions({
      controller,
      favoriteIds,
      favorites,
      favorite,
      manualOrderingPermitted,
      model,
      otherProjects: otherProjects.data,
      project,
      rows,
      submitMove,
      teamId,
      users: teamMembers,
    }),
    canGroupDrop: (
      row: GenericArtifact,
      field: string,
      value: string,
      secondary?: string,
      secondaryValue?: string
    ) =>
      Boolean(
        selectedGroupAuthority(row.id, field, secondary) &&
          groupDropAvailable(
            projectGroupUpdates(
              row,
              [
                [field, value],
                ...(secondary && secondaryValue !== undefined
                  ? [[secondary, secondaryValue]]
                  : []),
              ],
              rows,
              selectedIds(row.id)
            )
          )
      ),
    renderCell: (columnId: string, row: GenericArtifact) => (
      <ProjectArtifactListCell
        columnId={columnId}
        customFields={customFields}
        editHandlers={editHandlers}
        metadata={metadata}
        model={model}
        row={row}
      />
    ),
    renderLead: (row: GenericArtifact, context) =>
      renderProjectLead(row, context, false),
    renderRowHandle: (row: GenericArtifact) =>
      viewController.manualOrderingActive ? (
        <ProjectArtifactReorderControl
          controller={controller}
          performGroupDrop={performGroupDrop}
          row={row}
          viewController={viewController}
        />
      ) : null,
    renderTreeLead: (row: GenericArtifact, context) =>
      renderProjectLead(row, context, true),
  } satisfies ProjectArtifactListHost;
  return (
    <>
      {mixedDrop.confirmationDialog}
      <ProjectArtifactListResult
        board={{
          customFieldColumns: customFields.columns,
          customFields: customFields.fields,
          editHandlers,
          project,
          teamId,
        }}
        controller={viewController}
        expansionLoader={expansionLoader}
        hasMoreRootPages={hasMoreRootPages}
        hierarchyIncomplete={
          Boolean(model.truncation) || !projectArtifactHierarchyComplete(model)
        }
        host={host}
        isLoadingMoreRootPages={isLoadingMoreRootPages}
        loading={loading}
        loadMoreRootPages={loadMoreRootPages}
        loadMoreRootPagesFailed={loadMoreRootPagesFailed}
      />
    </>
  );
}
