// gardener-support: test and story data, not shipped
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import type { BasicUser } from "@repo/api/src/types/user";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import type { DetailsAssociatedRecord } from "./details-tab-model";

/** A fixture person as a linked artifact's assignee. */
export function fixtureAssignee(
  firstName: string,
  lastName: string
): BasicUser {
  const id = `${firstName}-${lastName}`.toLowerCase();
  return {
    avatarUrl: null,
    email: `${id}@example.com`,
    firstName,
    lastName,
    id: `fixture-user-${id}`,
  };
}

const TAYLOR = fixtureAssignee("Taylor", "Morgan");
const SAM = fixtureAssignee("Sam", "Lee");
const JORDAN = fixtureAssignee("Jordan", "Kim");

/**
 * ISS-14863: each linked document's and issue's own status and assignee, so
 * every Details tab's Associated list shows done, in-progress and to-do work,
 * and at least one unassigned row. A slug not listed is a draft nobody owns.
 */
const LINKED_ARTIFACT_STATES: Readonly<
  Record<string, Readonly<{ assignee: BasicUser | null; status: string }>>
> = {
  "ISS-0001": { assignee: TAYLOR, status: IssueStatus.InProgress },
  "ISS-0002": { assignee: SAM, status: IssueStatus.Done },
  "ISS-0003": { assignee: null, status: IssueStatus.Todo },
  "ISS-0004": { assignee: TAYLOR, status: IssueStatus.Done },
  "ISS-0005": { assignee: SAM, status: IssueStatus.InProgress },
  "ISS-0006": { assignee: JORDAN, status: IssueStatus.InReview },
  "ISS-0007": { assignee: null, status: IssueStatus.Todo },
  "ISS-0008": { assignee: JORDAN, status: IssueStatus.Done },
  "ISS-0009": { assignee: TAYLOR, status: IssueStatus.Blocked },
  "ISS-0011": { assignee: SAM, status: IssueStatus.Done },
  "ISS-0012": { assignee: null, status: IssueStatus.Todo },
  "PRD-0001": { assignee: TAYLOR, status: DocumentStatus.InReview },
  "PRD-0002": { assignee: SAM, status: DocumentStatus.Approved },
  "PRD-0003": { assignee: JORDAN, status: DocumentStatus.Approved },
  "PRD-0004": { assignee: TAYLOR, status: DocumentStatus.Approved },
  "PLN-0001": { assignee: SAM, status: DocumentStatus.Executed },
  "PLN-0002": { assignee: TAYLOR, status: DocumentStatus.Draft },
};

/** The Status and Assignee columns of a document or issue row. */
export function documentRowState(
  slug: string,
  type: string
): Pick<DetailsAssociatedRecord, "assignee" | "statusView"> {
  if (type !== "Issue" && type !== "Document") {
    return {};
  }
  const state = LINKED_ARTIFACT_STATES[slug] ?? {
    assignee: null,
    status: DocumentStatus.Draft,
  };
  return {
    assignee: state.assignee,
    statusView: artifactStatusView(
      slug,
      type === "Issue"
        ? ArtifactStatusVocabulary.Issue
        : ArtifactStatusVocabulary.Document,
      state.status
    ),
  };
}
