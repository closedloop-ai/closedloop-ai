import {
  CommentSurface,
  CommentTargetType,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import type { ArtifactCommentsResponse } from "@repo/api/src/types/comment-thread-dto";
import { TRACE_COMMENT_SELECTION_GUIDANCE } from "@repo/app/shared/components/comments/comments-pane-model";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeCommentsSource,
  ORG_ID,
} from "../../../../shared/comments/__tests__/comments-test-source";
import type { CommentsDataSource } from "../../../../shared/comments/comments-data-source";
import {
  FULL_CAPABILITIES,
  makeThread,
} from "../../../../shared/components/comments/comments-pane.fixtures";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { BRANCH_COMMENTS_READ_FAILED } from "../branch-comments-model";
import {
  BranchCommentsPaneContent,
  type BranchCommentsPaneProps,
} from "../branch-comments-pane";

const BRANCH = "branch-artifact";
const SESSION = "session-a";
const SESSION_ARTIFACT = "session-a-artifact";

const SELECTION: TraceTextAnchor = {
  endOffset: 3,
  row: 7,
  selectedText: "Ran",
  sessionId: SESSION,
  sourceText: "Ran",
  startOffset: 0,
  traceId: "trace-1",
  turnId: "turn-7",
};

function emptyPage(artifactId: string): Promise<ArtifactCommentsResponse> {
  return Promise.resolve({
    artifactId,
    capabilities: FULL_CAPABILITIES,
    nextCursor: null,
    threads: [],
  });
}

function branchReadFails(): CommentsDataSource {
  const source = fakeCommentsSource();
  source.list.mockImplementation((targetId) =>
    targetId === BRANCH
      ? Promise.reject(new Error("branch read failed"))
      : emptyPage(SESSION_ARTIFACT)
  );
  return source;
}

function sessionReadFails(): CommentsDataSource {
  const source = fakeCommentsSource();
  source.list.mockImplementation((targetId) =>
    targetId === BRANCH
      ? emptyPage(BRANCH)
      : Promise.reject(new Error("session read failed"))
  );
  return source;
}

function renderPane(
  source: CommentsDataSource,
  overrides: Partial<BranchCommentsPaneProps> = {},
  onQueryClient?: (client: QueryClient) => void
) {
  render(
    <AppCoreStoryProviders>
      {onQueryClient ? <QueryClientProbe onClient={onQueryClient} /> : null}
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
        {...overrides}
      />
    </AppCoreStoryProviders>
  );
}

describe("BranchCommentsPaneContent read failure (ISS-12597, ISS-13170)", () => {
  afterEach(() => {
    cleanup();
    globalThis.localStorage.clear();
  });

  it("names an outright Branch read failure and withholds the selection guidance", async () => {
    renderPane(branchReadFails());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      BRANCH_COMMENTS_READ_FAILED
    );
    expect(screen.queryByText(TRACE_COMMENT_SELECTION_GUIDANCE)).toBeNull();
  });

  it("withholds the composer on an outright failure even with a selected row", async () => {
    renderPane(branchReadFails(), {
      composerTarget: {
        anchor: { id: "selection", label: "Ran", trace: SELECTION },
        target: { id: SESSION, type: CommentTargetType.Session },
      },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      BRANCH_COMMENTS_READ_FAILED
    );
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("names a local Branch, which has no artifact to read, the same way", async () => {
    renderPane(fakeCommentsSource(), {
      activeTab: ArtifactDetailTab.Artifact,
      branchArtifactId: null,
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      BRANCH_COMMENTS_READ_FAILED
    );
    expect(screen.queryByText(TRACE_COMMENT_SELECTION_GUIDANCE)).toBeNull();
  });

  it("keeps the pane's own failure sentence and the guidance when only a Session read fails", async () => {
    renderPane(sessionReadFails());

    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent(BRANCH_COMMENTS_READ_FAILED);
    expect(
      await screen.findByText(TRACE_COMMENT_SELECTION_GUIDANCE)
    ).toBeInTheDocument();
  });

  it("names a failed refetch behind cached threads and offers Retry", async () => {
    const cached = makeThread({
      artifactId: BRANCH,
      id: "thread-cached",
      surface: CommentSurface.BranchDetail,
    });
    const source = fakeCommentsSource([cached]);
    let client: QueryClient | undefined;
    renderPane(source, { activeTab: ArtifactDetailTab.Artifact }, (value) => {
      client = value;
    });
    expect(await screen.findByText(`Body of ${cached.id}`)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();

    source.list.mockRejectedValue(new Error("refetch failed"));
    await act(async () => {
      await client?.refetchQueries();
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      BRANCH_COMMENTS_READ_FAILED
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByText(`Body of ${cached.id}`)).toBeInTheDocument();
  });
});

function QueryClientProbe({
  onClient,
}: Readonly<{ onClient: (client: QueryClient) => void }>) {
  onClient(useQueryClient());
  return null;
}
