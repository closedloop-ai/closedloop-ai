import { BranchPrCommentKind } from "@repo/api/src/types/branch";
import { ThreadStatus } from "@repo/api/src/types/comment";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  type CommentProviderDto,
  type CommentThreadDto,
  UNKNOWN_PROVIDER_COMMENT_LOGIN,
} from "@repo/api/src/types/comment-thread-dto";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  fakeCommentsSource,
  ORG_ID,
} from "../../../../shared/comments/__tests__/comments-test-source";
import {
  capabilitiesFor,
  githubThread,
  makeComment,
  NO_PERMISSIONS,
} from "../../../../shared/components/comments/comments-pane.fixtures";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import {
  PROVIDER_COMMENT_RESOLVED_LABEL,
  PROVIDER_COMMENT_STALE_LABEL,
  PROVIDER_COMMENT_UNRESOLVED_LABEL,
  providerCommentLinkLabel,
  providerKindLabel,
} from "../branch-comment-provenance-labels";
import { BranchCommentsPaneContent } from "../branch-comments-pane";

const BRANCH = "branch-artifact";
const THREAD_ID = "gh-review";
const ROOT_LINK = "https://github.com/acme/web/pull/1#discussion_r1";
const REPLY_LINK = "https://github.com/acme/web/pull/1#discussion_r2";
const REPLY_LOGIN = "reply-reviewer";
const UNRESOLVED_METADATA = new RegExp(PROVIDER_COMMENT_UNRESOLVED_LABEL);

describe("BranchCommentsPane GitHub comment provenance (ISS-14517)", () => {
  afterEach(() => {
    globalThis.localStorage.clear();
  });

  it("states each GitHub comment's kind and resolved state, its stale marker, and a reply's own link", async () => {
    await renderDetails(reviewThread(ThreadStatus.Open));
    const card = threadCard();

    expect(
      within(card).getByText(
        `${providerKindLabel(BranchPrCommentKind.Review)} · ${PROVIDER_COMMENT_UNRESOLVED_LABEL}`
      )
    ).toBeVisible();
    expect(
      within(card).getByText(
        `${providerKindLabel(BranchPrCommentKind.ReviewReply)} · ${PROVIDER_COMMENT_UNRESOLVED_LABEL}`
      )
    ).toBeVisible();
    expect(
      within(card).getAllByText(PROVIDER_COMMENT_STALE_LABEL)
    ).toHaveLength(1);
    expect(
      within(card).getByRole("link", {
        name: providerCommentLinkLabel(
          BranchPrCommentKind.ReviewReply,
          REPLY_LOGIN
        ),
      })
    ).toHaveAttribute("href", REPLY_LINK);
    expect(
      within(card)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toEqual([ROOT_LINK, REPLY_LINK]);
  });

  it("keeps a reply's own link when its GitHub author is not stored, naming the author as the retired rail did", async () => {
    await renderDetails(
      reviewThread(ThreadStatus.Open, { replyAuthor: false })
    );

    expect(
      within(threadCard()).getByRole("link", {
        name: providerCommentLinkLabel(
          BranchPrCommentKind.ReviewReply,
          UNKNOWN_PROVIDER_COMMENT_LOGIN
        ),
      })
    ).toHaveAttribute("href", REPLY_LINK);
  });

  it("keeps a reply's own link when its GitHub kind is one this build does not know", async () => {
    await renderDetails(
      reviewThread(ThreadStatus.Open, { replyKindKnown: false })
    );

    expect(
      within(threadCard()).getByRole("link", {
        name: providerCommentLinkLabel(undefined, REPLY_LOGIN),
      })
    ).toHaveAttribute("href", REPLY_LINK);
  });

  it("states a resolved thread's state once, in its Resolved chip, not again on each comment's provenance line", async () => {
    await renderDetails(reviewThread(ThreadStatus.Resolved));
    const card = threadCard();

    expect(
      within(card).getByText(providerKindLabel(BranchPrCommentKind.Review))
    ).toBeVisible();
    expect(
      within(card).getByText(providerKindLabel(BranchPrCommentKind.ReviewReply))
    ).toBeVisible();
    expect(
      within(card).getAllByText(PROVIDER_COMMENT_RESOLVED_LABEL, {
        exact: false,
      })
    ).toHaveLength(1);
  });

  it("shows no provenance for a comment from a server that predates it", async () => {
    await renderDetails(
      githubThread(THREAD_ID, {
        artifactId: BRANCH,
        provider: { linkOut: ROOT_LINK },
      })
    );

    expect(within(threadCard()).queryByText(UNRESOLVED_METADATA)).toBeNull();
  });
});

function reviewThread(
  status: ThreadStatus,
  {
    replyAuthor = true,
    replyKindKnown = true,
  }: Readonly<{ replyAuthor?: boolean; replyKindKnown?: boolean }> = {}
): CommentThreadDto {
  const comment = (index: number, provider: CommentProviderDto) =>
    makeComment({
      author: { avatarUrl: null, id: `gh-${index}`, name: `Reviewer ${index}` },
      body: `Body ${index}`,
      id: `${THREAD_ID}-${index}`,
      permissions: NO_PERMISSIONS,
      provider,
      threadId: THREAD_ID,
    });
  return githubThread(THREAD_ID, {
    artifactId: BRANCH,
    comments: [
      comment(0, {
        kind: BranchPrCommentKind.Review,
        linkOut: ROOT_LINK,
        stale: false,
      }),
      comment(1, {
        ...(replyAuthor
          ? {
              author: {
                avatarUrl: null,
                displayName: null,
                login: REPLY_LOGIN,
                profileUrl: null,
              },
            }
          : {}),
        ...(replyKindKnown ? { kind: BranchPrCommentKind.ReviewReply } : {}),
        linkOut: REPLY_LINK,
        stale: true,
      }),
    ],
    provider: { linkOut: ROOT_LINK },
    status,
  });
}

async function renderDetails(thread: CommentThreadDto) {
  const source = fakeCommentsSource();
  source.list.mockImplementation(() =>
    Promise.resolve({
      artifactId: BRANCH,
      capabilities: capabilitiesFor(CommentPolicyKey.NativeBranch),
      nextCursor: null,
      threads: [thread],
    })
  );
  render(
    <AppCoreStoryProviders>
      <BranchCommentsPaneContent
        activeTab={ArtifactDetailTab.Artifact}
        branchArtifactId={BRANCH}
        composerTarget={null}
        dataSource={source}
        onRevealTraceAnchor={() => undefined}
        organizationId={ORG_ID}
        renderedSessions={{ coverageNote: null, sessionIds: [] }}
        selectedPullRequestKey="acme/web#1"
        selectTabThenReveal={() => undefined}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText(thread.comments[0]?.body ?? "");
}

function threadCard(): HTMLElement {
  const element = globalThis.document.querySelector<HTMLElement>(
    `[data-thread-id="${THREAD_ID}"]`
  );
  if (!element) {
    throw new Error(`No card for ${THREAD_ID}`);
  }
  return element;
}
