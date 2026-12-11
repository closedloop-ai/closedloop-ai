import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { CommentReactionEmoji } from "@repo/api/src/types/comment-thread-dto";
import { withArtifactCommentParam } from "@repo/app/shared/lib/artifact-comment-href";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  ARTIFACT_COMMENT_PARAM,
  ARTIFACT_COMMENT_REPLY_PARAM,
  DEFAULT_TAB_PARAM,
} from "@repo/app/shared/lib/detail-route-params";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebUrlProvider } from "../../web-url-provider";
import {
  COPY_COMMENT_LINK_LABEL,
  reactionDescription,
  reactionListDescription,
} from "../comment-control-labels";
import { CommentsPaneContent } from "../comments-pane";
import {
  capabilitiesFor,
  makeComment,
  makeThread,
} from "../comments-pane.fixtures";
import {
  CommentsPaneLoadStatus,
  NO_ANCHOR_STATE_LABELS,
} from "../comments-pane-model";

const THREAD_ID = "thread-1";
const REPLY_ID = "reply-1";
const EMOJI = CommentReactionEmoji.ThumbsUp;

type ContentProps = ComponentProps<typeof CommentsPaneContent>;

function contentProps(overrides: Partial<ContentProps> = {}): ContentProps {
  return {
    anchorStateLabels: NO_ANCHOR_STATE_LABELS,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeDocument),
    drafts: {},
    loadState: { status: CommentsPaneLoadStatus.Ready },
    onDraftChange: vi.fn(),
    onToggleReaction: vi.fn(),
    threads: [
      makeThread({
        comments: [
          makeComment({
            body: "Root",
            reactions: [
              { emoji: EMOJI, userIds: ["me", "sam"], viewerReacted: true },
            ],
            threadId: THREAD_ID,
          }),
        ],
        id: THREAD_ID,
      }),
    ],
    ...overrides,
  };
}

describe("CommentsPaneContent host props", () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    scrollIntoView.mockClear();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  it("names a reaction's people on the card from the host's reactorName", async () => {
    render(
      <CommentsPaneContent
        {...contentProps({
          reactorName: (userId) => (userId === "me" ? "you" : "Sam Park"),
        })}
      />
    );

    fireEvent.focus(
      screen.getByRole("button", { name: reactionDescription(EMOJI, 2) })
    );

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      reactionListDescription(["you", "Sam Park"], EMOJI)
    );
  });

  it("scrolls the selected thread into view again on each new scroll request", () => {
    const props = contentProps({
      scrollRequest: { threadId: THREAD_ID, sequence: 1 },
      selectedThreadId: THREAD_ID,
    });
    const { rerender } = render(<CommentsPaneContent {...props} />);
    scrollIntoView.mockClear();

    rerender(
      <CommentsPaneContent
        {...props}
        scrollRequest={{ threadId: THREAD_ID, sequence: 2 }}
      />
    );

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("replays a remounted pane's scroll request only while its thread is still selected", () => {
    const props = contentProps({
      scrollRequest: { threadId: "thread-b", sequence: 1 },
      selectedThreadId: "thread-a",
      threads: [makeThread({ id: "thread-a" }), makeThread({ id: "thread-b" })],
    });

    render(<CommentsPaneContent {...props} />);

    const scrolledTo = (threadId: string) =>
      scrollIntoView.mock.contexts.some(
        (element) =>
          element instanceof Element &&
          element.contains(
            document.querySelector(`[data-thread-id="${threadId}"]`)
          )
      );
    expect(scrolledTo("thread-a")).toBe(true);
    expect(scrolledTo("thread-b")).toBe(false);
  });

  it("scrolls an addressed reply into view and marks only it current (ISS-15115)", () => {
    render(
      <CommentsPaneContent
        {...contentProps({
          addressedReplyId: REPLY_ID,
          selectedThreadId: THREAD_ID,
          threads: [repliedThread()],
        })}
      />
    );

    const reply = replyRow(REPLY_ID);
    expect(reply).toHaveAttribute("aria-current", "true");
    expect(scrollIntoView.mock.contexts).toContain(reply);
    expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(2);
  });

  it("keeps a thread-only link on the thread, with no reply current (ISS-15115)", () => {
    render(
      <CommentsPaneContent
        {...contentProps({
          selectedThreadId: THREAD_ID,
          threads: [repliedThread()],
        })}
      />
    );

    expect(replyRow(REPLY_ID)).not.toHaveAttribute("aria-current");
    expect(scrollIntoView.mock.contexts).toContain(
      document.querySelector(`[data-thread-id="${THREAD_ID}"]`)
    );
  });
});

describe("CommentsPaneContent comment link (ISS-15115)", () => {
  const desktopHref = (threadId: string, replyId?: string) =>
    withArtifactCommentParam({
      path: "/branches/b-1",
      railTab: ArtifactDetailTab.Artifact,
      replyId,
      searchParams: new URLSearchParams(),
      threadId,
    });

  it("copies a Desktop link to the root and to each reply as its web address", async () => {
    const user = userEvent.setup();
    render(
      <WebUrlProvider resolve={(href) => `https://web.example/acme${href}`}>
        <CommentsPaneContent
          {...contentProps({
            commentHref: desktopHref,
            threads: [repliedThread()],
          })}
        />
      </WebUrlProvider>
    );

    const [rootCopy, replyCopy] = screen.getAllByRole("button", {
      name: COPY_COMMENT_LINK_LABEL,
    });
    await user.click(rootCopy as HTMLElement);
    const rootLink = new URL(await navigator.clipboard.readText());
    await user.click(replyCopy as HTMLElement);
    const replyLink = new URL(await navigator.clipboard.readText());

    expect(rootLink.href).toBe(
      `https://web.example/acme/branches/b-1?${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Artifact}&${ARTIFACT_COMMENT_PARAM}=${THREAD_ID}`
    );
    expect(replyLink.origin + replyLink.pathname).toBe(
      "https://web.example/acme/branches/b-1"
    );
    expect(replyLink.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(THREAD_ID);
    expect(replyLink.searchParams.get(ARTIFACT_COMMENT_REPLY_PARAM)).toBe(
      REPLY_ID
    );
  });

  it("offers no copy link while Desktop's web address is still unknown", () => {
    render(
      <WebUrlProvider resolve={() => undefined}>
        <CommentsPaneContent {...contentProps({ commentHref: desktopHref })} />
      </WebUrlProvider>
    );

    expect(screen.getByText("Root")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: COPY_COMMENT_LINK_LABEL })
    ).toBeNull();
  });
});

function repliedThread() {
  return makeThread({
    comments: [
      makeComment({ body: "Root", threadId: THREAD_ID }),
      makeComment({ body: "Reply", id: REPLY_ID, threadId: THREAD_ID }),
    ],
    id: THREAD_ID,
  });
}

function replyRow(commentId: string): Element | null {
  return document.querySelector(`[data-comment-id="${commentId}"]`);
}
