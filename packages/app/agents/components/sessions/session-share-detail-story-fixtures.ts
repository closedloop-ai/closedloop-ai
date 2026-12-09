import { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import { createAgentSessionDetailFixture } from "../detail/agent-session-detail-fixtures";
import {
  type SessionShareAudienceIndicatorCopy,
  SessionShareAudienceState,
} from "./session-share-audience-indicator";
import {
  SessionShareAvailability,
  type SessionShareEntryPointCopy,
} from "./session-share-entry-point";
import type { ShareDataPreviewItem } from "./session-share-review-sheet";

export const PLACEHOLDER_SHARE_ENTRY_POINT_COPY: SessionShareEntryPointCopy = {
  triggerLabel: "Placeholder: share entry point label",
  sheet: {
    title: "Placeholder: sheet title",
    description: "Placeholder: sheet description",
    previewHeading: "Placeholder: data preview heading",
    audienceHeading: "Placeholder: audience heading",
    audienceLabel: {
      [ShareAudience.OnlyMe]: "Placeholder: only-me audience label",
      [ShareAudience.Organization]: "Placeholder: organization audience label",
    },
    visibilityStatement: {
      [ShareAudience.OnlyMe]: "Placeholder: only-me visibility statement",
      [ShareAudience.Organization]:
        "Placeholder: organization visibility statement",
    },
    confirmLabel: "Placeholder: confirm label",
    cancelLabel: "Cancel",
  },
  unavailableNote: {
    [SessionShareAvailability.AlreadyShared]:
      "Placeholder: already-shared note",
    [SessionShareAvailability.PolicyUploads]:
      "Placeholder: policy-uploads note",
  },
};

export const PLACEHOLDER_SHARE_ENTRY_POINT_COPY_WITHOUT_NOTES: SessionShareEntryPointCopy =
  {
    triggerLabel: PLACEHOLDER_SHARE_ENTRY_POINT_COPY.triggerLabel,
    sheet: PLACEHOLDER_SHARE_ENTRY_POINT_COPY.sheet,
  };

export const PLACEHOLDER_SHARE_PREVIEW: readonly ShareDataPreviewItem[] = [
  {
    id: "transcript",
    label: "Placeholder: data row 1 label",
    detail: "Placeholder: data row 1 detail",
  },
  { id: "metadata", label: "Placeholder: data row 2 label" },
];

export const PLACEHOLDER_SHARE_AUDIENCE_COPY: SessionShareAudienceIndicatorCopy =
  {
    label: "Placeholder: audience label",
    audienceLabel: {
      [SessionShareAudienceState.OnlyMe]: "Placeholder: only-me audience",
      [SessionShareAudienceState.Organization]:
        "Placeholder: organization audience",
      [SessionShareAudienceState.Unknown]: "Placeholder: unknown audience",
    },
  };

export const PLACEHOLDER_UPLOAD_STATE_LABEL: Record<
  SessionUploadState,
  string
> = {
  [SessionUploadState.LocalOnly]: "Placeholder: local-only label",
  [SessionUploadState.Uploading]: "Placeholder: uploading label",
  [SessionUploadState.Shared]: "Placeholder: shared label",
  [SessionUploadState.Failed]: "Placeholder: failed label",
};

const BASE_SESSION = createAgentSessionDetailFixture();

export const FICTIONAL_SHARE_SESSION = createAgentSessionDetailFixture({
  name: "Fictional sample session",
  cwd: "repos/fictional-notes-app",
  repositoryFullName: "example-org/fictional-notes-app",
  repo: "example-org/fictional-notes-app",
  worktreePath: "worktrees/fictional-notes-app-1",
  attribution: BASE_SESSION.attribution
    ? {
        ...BASE_SESSION.attribution,
        repositoryFullName: "example-org/fictional-notes-app",
        worktreePath: "worktrees/fictional-notes-app-1",
      }
    : BASE_SESSION.attribution,
});
