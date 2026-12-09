import {
  HIDE_COMPLETED_BRANCH_STATUSES,
  HIDE_COMPLETED_DOCUMENT_STATUSES,
  HIDE_COMPLETED_ISSUE_STATUSES,
} from "@repo/api/src/types/artifact-hide-completed";
import { TERMINAL_SESSION_STATUSES } from "@repo/api/src/types/session-status";
import {
  GenericArtifactKind,
  type GenericArtifactStatusSource,
  genericArtifactStatusRaw,
} from "./generic-artifact-status";

export function genericArtifactIsCompleted(
  source: GenericArtifactStatusSource
): boolean {
  const raw = genericArtifactStatusRaw(source);
  return raw !== null && COMPLETED_BY_KIND[source.kind](raw);
}

const ISSUE_COMPLETED: ReadonlySet<string> = new Set(
  HIDE_COMPLETED_ISSUE_STATUSES
);
const DOCUMENT_COMPLETED: ReadonlySet<string> = new Set(
  HIDE_COMPLETED_DOCUMENT_STATUSES
);
const BRANCH_COMPLETED: ReadonlySet<string> = new Set(
  HIDE_COMPLETED_BRANCH_STATUSES
);

const COMPLETED_BY_KIND: Readonly<
  Record<GenericArtifactKind, (raw: string) => boolean>
> = {
  [GenericArtifactKind.Agent]: () => false,
  [GenericArtifactKind.Branch]: (raw) =>
    BRANCH_COMPLETED.has(raw.toUpperCase()),
  [GenericArtifactKind.Deployment]: () => false,
  [GenericArtifactKind.Document]: (raw) => DOCUMENT_COMPLETED.has(raw),
  [GenericArtifactKind.Issue]: (raw) => ISSUE_COMPLETED.has(raw),
  [GenericArtifactKind.Prototype]: () => false,
  [GenericArtifactKind.Session]: (raw) =>
    TERMINAL_SESSION_STATUSES.has(raw.toLowerCase()),
};
