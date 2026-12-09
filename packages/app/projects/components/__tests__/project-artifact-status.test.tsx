import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { GitHubPRState } from "@repo/api/src/types/github";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ProjectArtifactCell } from "@repo/app/projects/components/project-artifact-cells";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { StatusIconStatus } from "@repo/design-system/components/ui/status-icon";
import { StatusIcon } from "@repo/design-system/components/ui/status-icon";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { artifact } from "./support/project-artifact-board-fields-fixtures";

const CANCELED_LABEL =
  ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Canceled];
const FAILED_LABEL =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionFailed];
const FAILED_NAME = `${CANCELED_LABEL}, ${FAILED_LABEL}`;
const CLOSED_NAME = `${CANCELED_LABEL}, ${ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.BranchClosedWithoutMerge]}`;

const FAILED_SESSION = artifact({
  id: "session-failed",
  slug: null,
  status: SESSION_STATUS.ERROR,
  subtype: null,
  type: ArtifactType.Session,
});
const CLOSED_BRANCH = artifact({
  id: "branch-closed",
  slug: null,
  status: GitHubPRState.Closed,
  subtype: null,
  type: ArtifactType.Branch,
});

const LAYOUTS = [
  ["compact cell", undefined],
  ["narrow icon", ArtifactStatusVariant.Icon],
] as const;

afterEach(cleanup);

describe("ProjectArtifactCell status: a failed session's glyph", () => {
  it.each(LAYOUTS)(
    "draws the failed glyph in the %s with the flag on",
    (_layout, statusVariant) => {
      const failed = glyphOf("failed");

      renderStatus(FAILED_SESSION, statusVariant, true);

      expect(glyphNamed(FAILED_NAME)).toBe(failed);
    }
  );

  it.each(LAYOUTS)(
    "keeps the Canceled mark in the %s with the flag off",
    (_layout, statusVariant) => {
      const canceled = glyphOf("wont-do");

      renderStatus(FAILED_SESSION, statusVariant, false);

      expect(glyphNamed(FAILED_NAME)).toBe(canceled);
    }
  );

  it("keeps the row's words and the icon's accessible name with the flag on", () => {
    renderStatus(FAILED_SESSION, undefined, true);
    expect(screen.getByText(CANCELED_LABEL)).toBeInTheDocument();
    expect(screen.getByText(FAILED_LABEL)).toBeInTheDocument();
    cleanup();

    renderStatus(FAILED_SESSION, ArtifactStatusVariant.Icon, true);
    expect(screen.getByRole("img", { name: FAILED_NAME })).toBeInTheDocument();
  });

  it("leaves a closed pull request's Canceled mark alone with the flag on", () => {
    const canceled = glyphOf("wont-do");

    renderStatus(CLOSED_BRANCH, undefined, true);

    expect(glyphNamed(CLOSED_NAME)).toBe(canceled);
  });
});

function renderStatus(
  row: DetailedArtifact,
  statusVariant: typeof ArtifactStatusVariant.Icon | undefined,
  failedGlyphEnabled: boolean
) {
  return render(
    <AppCoreStoryProviders
      enabledFlags={
        failedGlyphEnabled ? [FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY] : []
      }
    >
      <ProjectArtifactCell
        artifact={row}
        columnId="status"
        editHandlers={{}}
        peopleLoading={false}
        relatedLoading={false}
        statusVariant={statusVariant}
      />
    </AppCoreStoryProviders>
  );
}

function glyphNamed(name: string): string {
  return screen.getByLabelText(name, { selector: '[role="img"]' }).innerHTML;
}

function glyphOf(status: StatusIconStatus): string {
  const view = render(<StatusIcon size={16} status={status} />);
  const markup = view.container.querySelector('[role="img"]')?.innerHTML;
  view.unmount();
  if (markup === undefined) {
    throw new Error(`StatusIcon "${status}" drew no img`);
  }
  return markup;
}
