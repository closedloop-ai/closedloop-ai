import { CommentSurface } from "@repo/api/src/types/comment";
import type {
  ArtifactCommentsResponse,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeCommentsSource,
  imageAttachment,
  ORG_ID,
  resolveImagesFor,
  withImage,
} from "../../../../shared/comments/__tests__/comments-test-source";
import {
  FULL_CAPABILITIES,
  makeThread,
  traceAnchor,
} from "../../../../shared/components/comments/comments-pane.fixtures";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { BranchCommentsPaneContent } from "../branch-comments-pane";

const BRANCH = "branch-artifact";
const SESSION = "session-a";
const SESSION_ARTIFACT = "session-a-artifact";

describe("BranchCommentsPaneContent image previews", () => {
  afterEach(() => {
    cleanup();
    globalThis.localStorage.clear();
  });

  it("previews images on the Branch's and a rendered Session's comments", async () => {
    const branchImage = imageAttachment("branch-image");
    const sessionImage = imageAttachment("session-image");
    const source = fakeCommentsSource();
    source.list.mockImplementation((targetId) =>
      targetId === BRANCH
        ? page(BRANCH, [
            withImage(
              makeThread({
                anchor: traceAnchor("Timeline passage", {
                  row: 2,
                  sessionId: SESSION,
                }),
                artifactId: BRANCH,
                id: "branch-timeline-1",
                surface: CommentSurface.BranchTimeline,
              }),
              branchImage
            ),
          ])
        : page(SESSION_ARTIFACT, [
            withImage(
              makeThread({
                anchor: traceAnchor("Ran the focused suite", {
                  row: 7,
                  sessionId: SESSION,
                }),
                artifactId: SESSION_ARTIFACT,
                id: "session-thread-1",
              }),
              sessionImage
            ),
          ])
    );
    resolveImagesFor(source);
    render(
      <AppCoreStoryProviders>
        <BranchCommentsPaneContent
          activeTab={ArtifactDetailTab.Sessions}
          branchArtifactId={BRANCH}
          composerTarget={null}
          dataSource={source}
          onRevealTraceAnchor={vi.fn()}
          organizationId={ORG_ID}
          renderedSessions={{ coverageNote: null, sessionIds: [SESSION] }}
          selectedPullRequestKey={null}
          selectTabThenReveal={vi.fn()}
        />
      </AppCoreStoryProviders>
    );

    expect(
      await screen.findByRole("img", { name: branchImage.name })
    ).toBeVisible();
    expect(
      await screen.findByRole("img", { name: sessionImage.name })
    ).toBeVisible();
  });
});

function page(
  artifactId: string,
  threads: CommentThreadDto[]
): Promise<ArtifactCommentsResponse> {
  return Promise.resolve({
    artifactId,
    capabilities: FULL_CAPABILITIES,
    nextCursor: null,
    threads,
  });
}
