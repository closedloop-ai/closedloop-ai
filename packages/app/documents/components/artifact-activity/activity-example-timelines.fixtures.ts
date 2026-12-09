import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import {
  ATLAS,
  AUTH_TAG,
  activity,
  ago,
  assignment,
  BACKEND_TAG,
  bulk,
  comment,
  DESIGN_TAG,
  derivationRow,
  EMILY,
  FRONTEND_TAG,
  field,
  fieldChange,
  HOUR,
  JAKE,
  MINUTE,
  ORION,
  PRD_751,
  RELEASE_TAG,
  RYAN,
  status,
  versionRow,
} from "./activity-catalog.fixtures";
import type { ActivityTimelineRow } from "./activity-timeline";

function at(month: number, day: number, hour: number, minute: number): Date {
  return new Date(2026, month - 1, day, hour, minute);
}

const SEP = 9;
const OCT = 10;

export const DOCUMENT_EXAMPLE_ROWS: readonly ActivityTimelineRow[] = [
  activity(EMILY, at(SEP, 16, 9, 12), {
    action: ArtifactActivityAction.Creation,
    before: null,
    after: { status: "DRAFT", title: "Activity tab" },
  }),
  versionRow(EMILY, at(SEP, 16, 9, 13), 1),
  activity(EMILY, at(SEP, 16, 9, 20), {
    action: fieldChange,
    before: field("title", "Activity tab"),
    after: field("title", "Activity tab V1"),
  }),
  activity(EMILY, at(SEP, 16, 9, 24), {
    action: assignment,
    before: field("assigneeId", null),
    after: field("assigneeId", JAKE.id),
  }),
  activity(EMILY, at(SEP, 16, 9, 25), {
    action: assignment,
    before: field("approverId", null),
    after: field("approverId", RYAN.id),
  }),
  activity(EMILY, at(SEP, 16, 9, 26), {
    action: fieldChange,
    before: field("priority", null),
    after: field("priority", "HIGH"),
  }),
  activity(EMILY, at(SEP, 16, 9, 27), {
    action: fieldChange,
    before: field("dueDate", null),
    after: field("dueDate", "2026-10-12T00:00:00.000Z"),
  }),
  comment(
    JAKE,
    at(SEP, 16, 11, 2),
    "doc-1",
    "I can take this. Do we show agent edits with the owner's name?"
  ),
  activity(EMILY, at(SEP, 17, 10, 15), {
    action: fieldChange,
    before: null,
    after: field("tag", DESIGN_TAG.id),
  }),
  activity(EMILY, at(SEP, 17, 10, 15), {
    action: fieldChange,
    before: null,
    after: field("tag", FRONTEND_TAG.id),
  }),
  activity(JAKE, at(SEP, 18, 14, 40), {
    action: fieldChange,
    before: field("projectId", ATLAS.id),
    after: field("projectId", ORION.id),
  }),
  activity(EMILY, at(SEP, 22, 16, 5), {
    action: status,
    before: "DRAFT",
    after: "IN_REVIEW",
  }),
  versionRow(RYAN, at(SEP, 23, 10, 31), 2),
  comment(
    RYAN,
    at(SEP, 23, 10, 48),
    "doc-2",
    "Yes: the owner's name with an API badge, so it never reads as their own edit."
  ),
  derivationRow(at(SEP, 25, 9, 0), "produced", PRD_751),
  activity("system", at(SEP, 29, 8, 30), {
    action: status,
    before: "BLOCKED",
    after: "TODO",
  }),
  activity({ apiKeyOwner: JAKE }, at(SEP, 29, 9, 5), {
    action: status,
    before: "TODO",
    after: "IN_PROGRESS",
  }),
  activity(JAKE, at(OCT, 2, 15, 20), {
    action: status,
    before: field("status", "IN_PROGRESS"),
    after: bulk("status", "IN_REVIEW"),
  }),
  activity(EMILY, at(OCT, 5, 11, 0), {
    action: fieldChange,
    before: field("priority", "HIGH"),
    after: bulk("priority", "URGENT"),
  }),
  activity(EMILY, at(OCT, 6, 10, 30), {
    action: fieldChange,
    before: field("projectId", ORION.id),
    after: bulk("projectId", ATLAS.id),
  }),
  activity(JAKE, at(OCT, 6, 16, 45), {
    action: fieldChange,
    before: field("dueDate", "2026-10-12T00:00:00.000Z"),
    after: field("dueDate", "2026-10-19T00:00:00.000Z"),
  }),
  activity(EMILY, at(OCT, 7, 9, 20), {
    action: assignment,
    before: field("assigneeId", JAKE.id),
    after: field("assigneeId", EMILY.id),
  }),
];

export const ISSUE_EXAMPLE_ROWS: readonly ActivityTimelineRow[] = [
  activity(EMILY, at(SEP, 16, 9, 12), {
    action: ArtifactActivityAction.Creation,
    before: null,
    after: { status: "TRIAGE", title: "Activity tab" },
  }),
  activity(EMILY, at(SEP, 16, 9, 24), {
    action: assignment,
    before: field("assigneeId", null),
    after: field("assigneeId", JAKE.id),
  }),
  activity(EMILY, at(SEP, 16, 9, 26), {
    action: fieldChange,
    before: field("priority", null),
    after: field("priority", "HIGH"),
  }),
  activity(EMILY, at(SEP, 16, 9, 27), {
    action: fieldChange,
    before: field("dueDate", null),
    after: field("dueDate", "2026-10-12T00:00:00.000Z"),
  }),
  comment(
    JAKE,
    at(SEP, 16, 11, 2),
    "issue-1",
    "I can take this. Do we show agent edits with the owner's name?"
  ),
  activity(EMILY, at(SEP, 17, 10, 15), {
    action: fieldChange,
    before: null,
    after: field("tag", DESIGN_TAG.id),
  }),
  activity(EMILY, at(SEP, 18, 9, 40), {
    action: status,
    before: "TRIAGE",
    after: "TODO",
  }),
  activity(JAKE, at(SEP, 18, 14, 40), {
    action: fieldChange,
    before: field("projectId", ATLAS.id),
    after: field("projectId", ORION.id),
  }),
  activity({ apiKeyOwner: JAKE }, at(SEP, 29, 9, 5), {
    action: status,
    before: "TODO",
    after: "IN_PROGRESS",
  }),
  comment(
    RYAN,
    at(SEP, 30, 10, 48),
    "issue-2",
    "Yes: the owner's name with an API badge, so it never reads as their own edit."
  ),
  activity(JAKE, at(OCT, 2, 15, 20), {
    action: status,
    before: "IN_PROGRESS",
    after: "IN_REVIEW",
  }),
  activity(JAKE, at(OCT, 6, 16, 45), {
    action: fieldChange,
    before: field("dueDate", "2026-10-12T00:00:00.000Z"),
    after: field("dueDate", "2026-10-19T00:00:00.000Z"),
  }),
  activity(EMILY, at(OCT, 7, 9, 20), {
    action: assignment,
    before: field("assigneeId", JAKE.id),
    after: field("assigneeId", EMILY.id),
  }),
  activity(EMILY, at(OCT, 8, 11, 5), {
    action: status,
    before: "IN_REVIEW",
    after: "DONE",
  }),
];

export const SESSION_EXAMPLE_ROWS: readonly ActivityTimelineRow[] = [
  activity("system", at(SEP, 18, 8, 2), {
    action: fieldChange,
    before: field("name", null),
    after: field("name", "Refactor auth middleware"),
  }),
  activity("system", at(SEP, 18, 8, 2), {
    action: fieldChange,
    before: field("priority", null),
    after: field("priority", "MEDIUM"),
  }),
  activity("system", at(SEP, 18, 8, 3), {
    action: fieldChange,
    before: field("projectId", null),
    after: field("projectId", ORION.id),
  }),
  activity(EMILY, at(SEP, 18, 9, 40), {
    action: fieldChange,
    before: field("name", "Refactor auth middleware"),
    after: field("name", "Auth middleware: token refresh"),
  }),
  activity(EMILY, at(SEP, 18, 9, 42), {
    action: assignment,
    before: field("ownerUserId", EMILY.id),
    after: field("ownerUserId", JAKE.id),
  }),
  activity(JAKE, at(SEP, 19, 11, 15), {
    action: fieldChange,
    before: field("tag", null),
    after: field("tag", BACKEND_TAG.id),
  }),
  activity(JAKE, at(SEP, 19, 11, 16), {
    action: fieldChange,
    before: field("priority", "MEDIUM"),
    after: field("priority", "HIGH"),
  }),
  comment(
    EMILY,
    at(SEP, 22, 14, 30),
    "session-1",
    "Jake, the refresh path still logs the token. Can you check before the release?"
  ),
  activity(JAKE, at(SEP, 23, 10, 5), {
    action: fieldChange,
    before: field("projectId", ORION.id),
    after: field("projectId", ATLAS.id),
  }),
  activity({ apiKeyOwner: JAKE }, at(SEP, 24, 17, 20), {
    action: fieldChange,
    before: field("priority", "HIGH"),
    after: field("priority", "URGENT"),
  }),
  activity(EMILY, at(SEP, 26, 10, 0), {
    action: assignment,
    before: field("ownerUserId", JAKE.id),
    after: bulk("ownerUserId", EMILY.id),
  }),
  activity(EMILY, at(SEP, 29, 10, 12), {
    action: fieldChange,
    before: null,
    after: field("tag", AUTH_TAG.id),
  }),
  activity(EMILY, at(SEP, 29, 10, 13), {
    action: fieldChange,
    before: field("tag", BACKEND_TAG.id),
    after: field("tag", null),
  }),
  activity(EMILY, at(OCT, 1, 15, 45), {
    action: fieldChange,
    before: field("projectId", ATLAS.id),
    after: bulk("projectId", ORION.id),
  }),
  activity(JAKE, at(OCT, 5, 18, 30), {
    action: status,
    before: "active",
    after: "inactive",
  }),
  activity("system", at(OCT, 6, 8, 55), {
    action: status,
    before: "inactive",
    after: "active",
  }),
  activity("system", at(OCT, 7, 14, 20), {
    action: status,
    before: "active",
    after: "error",
  }),
];

export const BRANCH_EXAMPLE_ROWS: readonly ActivityTimelineRow[] = [
  activity(EMILY, at(SEP, 21, 10, 5), {
    action: fieldChange,
    before: field("tag", null),
    after: field("tag", FRONTEND_TAG.id),
  }),
  activity(EMILY, at(SEP, 21, 10, 6), {
    action: fieldChange,
    before: field("priority", "MEDIUM"),
    after: field("priority", "HIGH"),
  }),
  activity(JAKE, at(SEP, 24, 16, 30), {
    action: fieldChange,
    before: null,
    after: field("tag", RELEASE_TAG.id),
  }),
  comment(
    JAKE,
    at(SEP, 25, 9, 15),
    "branch-1",
    "Rebased on main; the release tag is for the 10/09 cut."
  ),
  activity({ apiKeyOwner: EMILY }, at(OCT, 1, 11, 40), {
    action: fieldChange,
    before: field("priority", "HIGH"),
    after: field("priority", "URGENT"),
  }),
  activity(JAKE, at(OCT, 2, 14, 0), {
    action: fieldChange,
    before: field("projectId", ATLAS.id),
    after: bulk("projectId", ORION.id),
  }),
  activity(EMILY, at(OCT, 6, 17, 25), {
    action: fieldChange,
    before: field("tag", FRONTEND_TAG.id),
    after: field("tag", null),
  }),
];

export const SYSTEM_AND_AGENT_ROWS: readonly ActivityTimelineRow[] = [
  activity(RYAN, at(SEP, 30, 9, 0), {
    action: ArtifactActivityAction.Creation,
    before: null,
    after: { status: "DRAFT", title: "Session export" },
  }),
  derivationRow(at(SEP, 30, 9, 32), "produced", PRD_751),
  activity({ apiKeyOwner: RYAN }, at(SEP, 30, 9, 33), {
    action: status,
    before: "DRAFT",
    after: "BLOCKED",
  }),
  activity("system", at(OCT, 1, 8, 15), {
    action: status,
    before: "BLOCKED",
    after: "TODO",
  }),
  activity(EMILY, at(OCT, 1, 9, 2), {
    action: assignment,
    before: field("assigneeId", null),
    after: field("assigneeId", JAKE.id),
  }),
  activity({ apiKeyOwner: JAKE }, at(OCT, 1, 11, 48), {
    action: fieldChange,
    before: field("priority", "MEDIUM"),
    after: field("priority", "HIGH"),
  }),
  comment(
    JAKE,
    at(OCT, 1, 12, 5),
    "doc-3",
    "The first run timed out on the fixture upload. Retrying with the smaller set."
  ),
];

export const SINGLE_ACTOR_ROWS: readonly ActivityTimelineRow[] = [
  activity(EMILY, ago(5 * HOUR), {
    action: fieldChange,
    before: field("title", "Activity tab"),
    after: field("title", "Activity tab V1"),
  }),
  activity(EMILY, ago(5 * HOUR - 4 * MINUTE), {
    action: fieldChange,
    before: field("priority", "MEDIUM"),
    after: field("priority", "HIGH"),
  }),
  activity(EMILY, ago(4 * HOUR), {
    action: assignment,
    before: field("assigneeId", null),
    after: field("assigneeId", JAKE.id),
  }),
  activity(EMILY, ago(3 * HOUR), {
    action: fieldChange,
    before: null,
    after: field("tag", DESIGN_TAG.id),
  }),
  activity(EMILY, ago(2 * HOUR), {
    action: status,
    before: "DRAFT",
    after: "IN_REVIEW",
  }),
];
