// @vitest-environment jsdom

import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
} from "@repo/api/src/types/artifact-activity-feed";
import { documentDetail } from "@repo/app/documents/components/__tests__/document-shell-details-fixtures";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import { DETAILS_UNAVAILABLE_LABEL } from "@repo/app/shared/lib/details-lock-copy";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IssueV2CanvasSections } from "../issue-v2-canvas";

const ISSUE = documentDetail();
const CHILD_NAME = "Child issue";
const BRANCH_NAME = "feat/issue";
const LINKS = [
  resolvedLink(
    "l-child",
    LinkType.Produces,
    linkEndpoint({
      id: ISSUE.id,
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    }),
    linkEndpoint({
      id: "issue-child",
      name: CHILD_NAME,
      slug: "ISS-2",
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    })
  ),
  resolvedLink(
    "l-branch",
    LinkType.RelatesTo,
    linkEndpoint({
      id: ISSUE.id,
      subtype: ArtifactSubtype.Feature,
      type: ArtifactType.Document,
    }),
    linkEndpoint({
      id: "branch-1",
      name: BRANCH_NAME,
      type: ArtifactType.Branch,
    })
  ),
];

vi.mock(
  "@repo/app/documents/hooks/use-artifact-links",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/hooks/use-artifact-links")
    >()),
    useResolvedArtifactLinks: () => ({
      data: LINKS,
      isError: true,
      isLoadingError: false,
      isSuccess: false,
    }),
  })
);
vi.mock("@repo/app/documents/hooks/use-artifact-activity-feed", () => ({
  artifactActivityFeedPagesRead: () => 1,
  useArtifactActivityFeed: () => ({
    data: [
      {
        id: "event-1",
        source: ActivityFeedItemSource.Event,
        action: "updated",
        actor: { kind: ActivityFeedActorKind.Human, id: "user-1" },
        before: null,
        after: null,
        payload: null,
        createdAt: new Date("2026-11-02T10:00:00.000Z"),
      },
    ],
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isError: true,
    isLoadingError: false,
    isFetchNextPageError: false,
    isPending: false,
  }),
}));

describe("IssueV2CanvasSections with retained data", () => {
  it("keeps cached links and activity visible after background refetch errors", () => {
    render(
      <AppCoreStoryProviders>
        <IssueV2CanvasSections document={ISSUE} onShowActivity={vi.fn()} />
      </AppCoreStoryProviders>
    );

    const subIssues = screen.getByRole("region", { name: "Sub-issues" });
    const branch = screen.getByRole("region", { name: "Branch" });
    const activity = screen.getByRole("region", { name: "Activity summary" });
    expect(within(subIssues).getByText(CHILD_NAME)).toBeInTheDocument();
    expect(within(branch).getByText(BRANCH_NAME)).toBeInTheDocument();
    expect(
      within(activity).getByRole("list", { name: "Activity" })
    ).toBeInTheDocument();
    for (const section of [subIssues, branch, activity]) {
      expect(
        within(section).queryByText(DETAILS_UNAVAILABLE_LABEL, {
          selector: "p",
        })
      ).toBeNull();
    }
  });
});
