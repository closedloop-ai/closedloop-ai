import type {
  DocumentStatus,
  IssueStatus,
} from "@closedloop-ai/loops-api/document";
import type { BranchStatus } from "./branch.js";
import type { ProjectStatus } from "./project.js";
import type { SessionStatus } from "./session-status.js";

export const ArtifactStatusVocabulary = {
  Document: "document",
  Issue: "issue",
  Branch: "branch",
  Project: "project",
  Session: "session",
} as const;
export type ArtifactStatusVocabulary =
  (typeof ArtifactStatusVocabulary)[keyof typeof ArtifactStatusVocabulary];

export const ArtifactStatusEditSurface = {
  Detail: "detail",
  InlineCell: "inline_cell",
  Board: "board",
  Bulk: "bulk",
  RowAction: "row_action",
} as const;
export type ArtifactStatusEditSurface =
  (typeof ArtifactStatusEditSurface)[keyof typeof ArtifactStatusEditSurface];

export const ArtifactStatusReadOnlyReason = {
  ProviderDerived: "provider_derived",
  MachineWritten: "machine_written",
  NotPermitted: "not_permitted",
  UnrecognizedStatus: "unrecognized_status",
} as const;
export type ArtifactStatusReadOnlyReason =
  (typeof ArtifactStatusReadOnlyReason)[keyof typeof ArtifactStatusReadOnlyReason];

export type ArtifactStatusStructuralReadOnlyReason = Extract<
  ArtifactStatusReadOnlyReason,
  | typeof ArtifactStatusReadOnlyReason.ProviderDerived
  | typeof ArtifactStatusReadOnlyReason.MachineWritten
>;

export type ArtifactStatusEditability = Readonly<
  | { editable: true }
  | { editable: false; reason: ArtifactStatusStructuralReadOnlyReason }
>;

export const ARTIFACT_STATUS_EDITABILITY: Readonly<
  Record<ArtifactStatusVocabulary, ArtifactStatusEditability>
> = Object.freeze({
  [ArtifactStatusVocabulary.Document]: Object.freeze({ editable: true }),
  [ArtifactStatusVocabulary.Issue]: Object.freeze({ editable: true }),
  [ArtifactStatusVocabulary.Branch]: Object.freeze({
    editable: false,
    reason: ArtifactStatusReadOnlyReason.ProviderDerived,
  }),
  [ArtifactStatusVocabulary.Project]: Object.freeze({ editable: true }),
  [ArtifactStatusVocabulary.Session]: Object.freeze({
    editable: false,
    reason: ArtifactStatusReadOnlyReason.MachineWritten,
  }),
});

export type ArtifactStatusRawValue =
  | DocumentStatus
  | IssueStatus
  | BranchStatus
  | ProjectStatus
  | SessionStatus;

export type ArtifactStatusCapability = Readonly<
  | { editable: true; allowedTargets: readonly ArtifactStatusRawValue[] }
  | { editable: false; reason: ArtifactStatusReadOnlyReason }
>;

export type ArtifactStatusGroupedEditSurface =
  | typeof ArtifactStatusEditSurface.Board
  | typeof ArtifactStatusEditSurface.Bulk;

export type ArtifactStatusCommitSubject = Readonly<{
  artifactId: string;
  vocabulary: ArtifactStatusVocabulary;
  from: string | null;
  to: ArtifactStatusRawValue;
}>;

export type ArtifactStatusCommitFor<S extends ArtifactStatusEditSurface> =
  S extends ArtifactStatusGroupedEditSurface
    ? ArtifactStatusCommitSubject &
        Readonly<{ surface: S; commitGroupId: string }>
    : ArtifactStatusCommitSubject &
        Readonly<{ surface: S; commitGroupId?: never }>;

export type ArtifactStatusCommit =
  ArtifactStatusCommitFor<ArtifactStatusEditSurface>;

export type ArtifactStatusSingleEditSurface = Exclude<
  ArtifactStatusEditSurface,
  ArtifactStatusGroupedEditSurface
>;

export type ArtifactStatusProvenance = Readonly<
  | { surface: ArtifactStatusSingleEditSurface; commitGroupId?: never }
  | { surface: ArtifactStatusGroupedEditSurface; commitGroupId: string }
>;
