import type { NormalizedArtifactStatus } from "@repo/api/src/types/artifact-status";
import {
  toArtifactStatusFromBranch,
  toArtifactStatusFromProject,
  toArtifactStatusFromSession,
  toDisplayedArtifactStatus,
} from "@repo/api/src/types/artifact-status-mapping";
import { normalizeDisplayedSessionStatus } from "@repo/api/src/types/session-status";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  branchRowStatus,
  type RowTypeConfigOptions,
  resolveServedSessionDisplayStatus,
} from "@repo/app/documents/components/table/row-type-registry";
import { documentRowStatusEvidence } from "@repo/app/documents/lib/artifact-row-adapter";

export function rowArtifactStatus(
  item: DocumentRowItem,
  options: RowTypeConfigOptions = {}
): NormalizedArtifactStatus {
  switch (item.kind) {
    case "document":
      return toDisplayedArtifactStatus(
        item.data.type,
        rowArtifactStatusEvidence(item, options)
      );
    case "project":
      return toArtifactStatusFromProject(item.data.status);
    case "branch":
      return toArtifactStatusFromBranch(branchRowStatus(item.data));
    case "session":
      return toArtifactStatusFromSession(
        resolveSessionDisplayStatus(item, options)
      );
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

export function rowArtifactStatusEvidence(
  item: DocumentRowItem,
  options: RowTypeConfigOptions = {}
): string | null | undefined {
  switch (item.kind) {
    case "document":
      return documentRowStatusEvidence(item.data);
    case "project":
      return item.data.status;
    case "branch":
      return branchRowStatus(item.data);
    case "session":
      return resolveSessionDisplayStatus(item, options);
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

export type RowTypeConfigOptionsResolver = (
  item: DocumentRowItem
) => RowTypeConfigOptions;

export const STORED_SESSION_STATUS_ROW_OPTIONS: RowTypeConfigOptionsResolver =
  () => NO_ROW_TYPE_CONFIG_OPTIONS;

export const SERVED_SESSION_STATUS_ROW_OPTIONS: RowTypeConfigOptionsResolver = (
  item
) => ({ sessionDisplayedStatus: resolveServedSessionDisplayStatus(item) });

const NO_ROW_TYPE_CONFIG_OPTIONS: RowTypeConfigOptions = Object.freeze({});

function resolveSessionDisplayStatus(
  item: Extract<DocumentRowItem, { kind: "session" }>,
  options: RowTypeConfigOptions
) {
  return (
    options.sessionDisplayedStatus ??
    normalizeDisplayedSessionStatus(item.data.status.toLowerCase())
  );
}
