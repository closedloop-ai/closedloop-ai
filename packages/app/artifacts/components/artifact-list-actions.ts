"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import {
  type ArtifactStatus,
  DocumentType,
  type DocumentWithProject,
  type UpdateDocumentInput,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { useToggleFavoriteArtifact } from "@repo/app/documents/hooks/use-artifact-favorites";
import { useUpdateDocument } from "@repo/app/documents/hooks/use-documents";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import { getDocumentRoute } from "@repo/app/documents/lib/document-navigation";
import {
  BULK_OWNER_ACTION_LABEL,
  BULK_PRIORITY_ACTION_LABEL,
  BULK_STATUS_ACTION_LABEL,
  bulkGroupPairLabel,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { confirmMixedDrop } from "@repo/app/shared/bulk-actions/mixed-drop";
import type { ArtifactBulkRow } from "@repo/app/shared/bulk-actions/registry";
import { documentBulkKind } from "@repo/app/shared/bulk-actions/row-kind";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { genericArtifactStatusRoot } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { genericArtifactColumns } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import {
  ArtifactKind,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import {
  PRIORITY_COLUMN_LABEL,
  PRIORITY_LABELS,
} from "@repo/app/shared/lib/priority-constants";
import { reportFirstFailure } from "@repo/app/shared/lib/report-first-failure";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { toastMutationError } from "@repo/app/shared/query/query-client";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/vocabulary/priority-order";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useMemo } from "react";

export type ArtifactListActionHost = {
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  editHandlers: RowEditHandlers;
};

export function useArtifactListActions(
  documents: ReadonlyMap<string, DocumentWithProject>,
  props: ArtifactListActionHost,
  selectedIds: () => ReadonlySet<string> = () => EMPTY_SELECTION
) {
  const navigation = useNavigation();
  const orgPath = useOrgPath();
  const update = useUpdateDocument();
  const toggleFavorite = useToggleFavoriteArtifact();
  const mixed = useMixedBulkActionConfirmation();
  const { requestConfirmation } = mixed;
  const mixedSelection = useMemo(
    () => ({
      confirm: requestConfirmation,
      toBulkRow: (id: string) => documentBulkRow(id, documents),
    }),
    [documents, requestConfirmation]
  );
  const href = (artifact: GenericArtifact) => {
    const document = documents.get(artifact.id);
    const route = document && getDocumentRoute(document);
    return route ? orgPath(route) : undefined;
  };
  const rename = (id: string, title: string) =>
    update.mutate({
      id,
      title,
      surface: ArtifactStatusEditSurface.InlineCell,
    });
  const changeStatus = (
    id: string,
    status: GenericArtifact["status"],
    surface: ArtifactStatusEditSurface = ArtifactStatusEditSurface.InlineCell
  ) => {
    const document = documents.get(id);
    if (!document) {
      return;
    }
    const root = genericArtifactStatusRoot({
      kind: props.artifactKind ?? ArtifactKind.Document,
      status,
    });
    const capability = documentArtifactStatusCapability({
      documentType: document.type,
      operation: DocumentStatusMutationOperation.Single,
      rawStatus: document.status,
      statusMutation: document.statusMutation,
    });
    if (capability.editable) {
      const raw = capability.allowedTargets.find(
        (target) =>
          documentStatusFacet(document.type, target).normalized.root === root
      );
      if (raw) {
        props.editHandlers.onUpdateStatus?.(id, raw as ArtifactStatus, surface);
      }
    }
  };
  const movedIds = (id: string): string[] => {
    const selected = selectedIds();
    return selected.has(id) ? [...selected] : [id];
  };
  const groupDropPatch = (
    id: string,
    field: string,
    value: string,
    secondaryField?: string,
    secondaryValue?: string
  ): Omit<UpdateDocumentInput, "id"> | null => {
    const primary = artifactListGroupPatch(
      documents.get(id),
      field,
      value,
      props.editHandlers
    );
    if (!primary) {
      return null;
    }
    if (!secondaryField || secondaryValue === undefined) {
      return primary;
    }
    const secondary = artifactListGroupPatch(
      documents.get(id),
      secondaryField,
      secondaryValue,
      props.editHandlers
    );
    return secondary ? { ...primary, ...secondary } : null;
  };
  const canGroupDrop: NonNullable<ArtifactListHostRendering["canGroupDrop"]> = (
    artifact,
    field,
    value,
    secondaryField,
    secondaryValue
  ) => {
    return (
      groupDropPatch(
        artifact.id,
        field,
        value,
        secondaryField,
        secondaryValue
      ) !== null
    );
  };
  const groupDrop: ArtifactListShellController["applyGroupDrop"] = (
    id,
    field,
    value,
    secondaryField,
    secondaryValue,
    _placement,
    surface = ArtifactStatusEditSurface.InlineCell
  ) => {
    const dropIds =
      surface === ArtifactStatusEditSurface.Board ? [id] : movedIds(id);
    const patches = dropIds.map((rowId) => ({
      patch: groupDropPatch(
        rowId,
        field,
        value,
        secondaryField,
        secondaryValue
      ),
      rowId,
    }));
    const writePatch = ({ patch, rowId }: (typeof patches)[number]) =>
      patch && Object.keys(patch).length > 0
        ? update.mutateAsync({
            id: rowId,
            ...patch,
            recoverableErrorOwner: () => true,
            surface,
          })
        : null;
    if (patches.some(({ patch }) => patch === null)) {
      const label = mixedGroupDropLabels(
        { field, value, secondaryField, secondaryValue },
        patches,
        documents,
        props.editHandlers
      );
      if (label) {
        confirmMixedDrop({
          ...label,
          changes: ({ patch }) =>
            patch !== null && Object.keys(patch).length > 0,
          confirm: mixed.requestConfirmation,
          isEligible: ({ patch }) => patch !== null,
          moved: patches,
          onFailure: toastMutationError,
          toBulkRow: ({ rowId }) => documentBulkRow(rowId, documents),
          write: writePatch,
        });
      }
      return;
    }
    const writes = patches.flatMap((entry) => {
      const pending = writePatch(entry);
      return pending ? [pending] : [];
    });
    if (writes.length === 0) {
      return;
    }
    reportFirstFailure(writes, toastMutationError);
  };
  return {
    href,
    rename,
    changeStatus,
    groupDrop,
    canGroupDrop,
    mixedDropDialog: mixed.confirmationDialog,
    mixedSelection,
    canGroupDropField: (field: string) =>
      artifactListGroupFieldWritable(field, props.editHandlers),
    open: (artifact: GenericArtifact) => {
      const route = href(artifact);
      if (route) {
        navigation.navigate(route);
      }
    },
    favorite: (id: string, favorite: boolean) =>
      toggleFavorite.mutate({ artifactId: id, isFavorite: !favorite }),
    update: (id: string, patch: Partial<GenericArtifact>) => {
      if (patch.title !== undefined) {
        rename(id, patch.title);
      }
      if (patch.status !== undefined) {
        changeStatus(id, patch.status);
      }
    },
  };
}

export function artifactListGroupPatch(
  document: DocumentWithProject | undefined,
  field: string,
  value: string,
  editHandlers: RowEditHandlers
): Omit<UpdateDocumentInput, "id"> | null {
  if (!document) {
    return null;
  }
  if (field === "priority" && editHandlers.onUpdatePriority) {
    if (value === ARTIFACT_GROUP_NO_VALUE) {
      return unchangedOr(document.priority ?? null, null, { priority: null });
    }
    const priority = Object.values(Priority).find(
      (candidate) => candidate === value
    );
    return priority
      ? unchangedOr(document.priority ?? null, priority, { priority })
      : null;
  }
  if (field === "owner" && editHandlers.onUpdateAssignee) {
    if (value === ARTIFACT_GROUP_NO_VALUE) {
      return unchangedOr(document.assigneeId ?? null, null, {
        assigneeId: null,
      });
    }
    return editHandlers.teamMembers?.some((person) => person.id === value)
      ? unchangedOr(document.assigneeId ?? null, value, { assigneeId: value })
      : null;
  }
  if (field === "status" && editHandlers.onUpdateStatus) {
    return artifactListStatusGroupPatch(document, value);
  }
  return null;
}

function unchangedOr<T>(
  current: T,
  next: T,
  patch: Omit<UpdateDocumentInput, "id">
): Omit<UpdateDocumentInput, "id"> {
  return current === next ? {} : patch;
}

function artifactListStatusGroupPatch(
  document: DocumentWithProject,
  root: string
): Omit<UpdateDocumentInput, "id"> | null {
  if (
    documentStatusFacet(document.type, document.status).normalized.root === root
  ) {
    return {};
  }
  const capability = documentArtifactStatusCapability({
    documentType: document.type,
    operation: DocumentStatusMutationOperation.Single,
    rawStatus: document.status,
    statusMutation: document.statusMutation,
  });
  if (!capability.editable) {
    return null;
  }
  const raw = capability.allowedTargets.find(
    (target) =>
      documentStatusFacet(document.type, target).normalized.root === root
  );
  return raw ? { status: raw as ArtifactStatus } : null;
}

export function artifactListGroupFieldWritable(
  field: string,
  editHandlers: RowEditHandlers
): boolean {
  if (field === "priority") {
    return editHandlers.onUpdatePriority !== undefined;
  }
  if (field === "owner") {
    return editHandlers.onUpdateAssignee !== undefined;
  }
  if (field === "status") {
    return editHandlers.onUpdateStatus !== undefined;
  }
  return false;
}

const EMPTY_SELECTION: ReadonlySet<string> = new Set();

function documentBulkRow(
  id: string,
  documents: ReadonlyMap<string, DocumentWithProject>
): ArtifactBulkRow {
  const document = documents.get(id);
  return {
    id,
    kind: documentBulkKind(document?.type ?? DocumentType.Prd),
    label: document ? document.title || document.slug || document.id : id,
  };
}

function mixedGroupDropLabels(
  drop: {
    field: string;
    value: string;
    secondaryField?: string;
    secondaryValue?: string;
  },
  patches: Parameters<typeof groupDropLabels>[2],
  documents: ReadonlyMap<string, DocumentWithProject>,
  editHandlers: RowEditHandlers
): { actionLabel: string; valueLabel: string } | undefined {
  const outer = groupDropLabels(
    drop.field,
    drop.value,
    patches,
    documents,
    editHandlers
  );
  if (!(outer && drop.secondaryField && drop.secondaryValue !== undefined)) {
    return outer;
  }
  const sub = groupDropLabels(
    drop.secondaryField,
    drop.secondaryValue,
    patches,
    documents,
    editHandlers
  );
  const subField = groupFieldName(drop.secondaryField);
  return sub && subField
    ? {
        actionLabel: bulkGroupPairLabel(outer.actionLabel, subField),
        valueLabel: bulkGroupPairLabel(outer.valueLabel, sub.valueLabel),
      }
    : undefined;
}

function groupFieldName(field: string): string | undefined {
  if (field === "priority") {
    return PRIORITY_COLUMN_LABEL;
  }
  return genericArtifactColumns.find((column) => column.id === field)?.label;
}

function groupDropLabels(
  field: string,
  value: string,
  patches: readonly {
    patch: Omit<UpdateDocumentInput, "id"> | null;
    rowId: string;
  }[],
  documents: ReadonlyMap<string, DocumentWithProject>,
  editHandlers: RowEditHandlers
): { actionLabel: string; valueLabel: string } | undefined {
  if (field === "priority") {
    const priority = Object.values(Priority).find(
      (candidate) => candidate === value
    );
    return {
      actionLabel: BULK_PRIORITY_ACTION_LABEL,
      valueLabel: priority ? PRIORITY_LABELS[priority] : PRIORITY_LABEL_NONE,
    };
  }
  if (field === "owner") {
    const owner = editHandlers.teamMembers?.find(
      (person) => person.id === value
    );
    return {
      actionLabel: BULK_OWNER_ACTION_LABEL,
      valueLabel: owner ? owner.name : UNASSIGNED_ASSIGNEE_LABEL,
    };
  }
  if (field !== "status") {
    return undefined;
  }
  for (const { patch, rowId } of patches) {
    const document = documents.get(rowId);
    const status = patch?.status ?? (patch ? document?.status : undefined);
    if (document && status) {
      return {
        actionLabel: BULK_STATUS_ACTION_LABEL,
        valueLabel: artifactStatusLabel(
          documentStatusFacet(document.type, status)
        ),
      };
    }
  }
  return undefined;
}
