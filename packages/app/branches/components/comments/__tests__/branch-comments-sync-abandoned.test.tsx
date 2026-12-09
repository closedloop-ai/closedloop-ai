import { CommentSurface, CommentTargetType } from "@repo/api/src/types/comment";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TRACE_COMMENT_SYNC_ABANDONED_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BranchCommentSource,
  BranchCommentsTab,
  type BranchCommentsWorkspaceProps,
  type BranchCommentThread,
} from "../branch-comments-model";
import { BranchCommentsWorkspace } from "../branch-comments-workspace";

const BADGE_TEXT = "Sync failed";
const READER_BADGE_TEXT = "Author's edit never synced";
const RETRY_BUTTON_NAME = "Retry syncing trace note";
const COMMENT_BODY = "This comment never reached the cloud";

const BRANCH_TARGET = {
  id: "branch-1",
  type: CommentTargetType.Branch,
} as const;

beforeEach(() => {
  stubMatchMedia();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Branch comments sync_abandoned affordances (ISS-10383)", () => {
  it("renders the failed badge and a retry that re-pends the comment's own collection", async () => {
    const user = userEvent.setup();
    const onRetrySync = vi.fn();

    renderWorkspace({
      comments: [makeThread({ syncAbandoned: true })],
      onRetrySync,
    });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
    await user.click(screen.getByRole("button", { name: RETRY_BUTTON_NAME }));

    expect(onRetrySync).toHaveBeenCalledWith(
      "thread-1",
      BRANCH_TARGET,
      undefined
    );
  });

  it("re-pends a Sessions-tab timeline row against its own collection", async () => {
    const user = userEvent.setup();
    const onRetrySync = vi.fn();

    renderWorkspace({
      activeTab: BranchCommentsTab.Sessions,
      comments: [
        makeThread({
          collectionQuery: { surface: CommentSurface.BranchTimeline },
          syncAbandoned: true,
          tab: BranchCommentsTab.Sessions,
        }),
      ],
      onRetrySync,
    });

    await user.click(screen.getByRole("button", { name: RETRY_BUTTON_NAME }));

    expect(onRetrySync).toHaveBeenCalledWith("thread-1", BRANCH_TARGET, {
      surface: CommentSurface.BranchTimeline,
    });
  });

  it("offers no retry door on a row this source cannot address", () => {
    renderWorkspace({
      comments: [makeThread({ canRetrySync: false, syncAbandoned: true })],
      onRetrySync: vi.fn(),
    });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("renders BOTH affordances with the key closed — the write gate is the only gate", async () => {
    const user = userEvent.setup();
    const onRetrySync = vi.fn();

    renderWorkspace({
      comments: [makeThread({ syncAbandoned: true })],
      flagEnabled: false,
      onRetrySync,
    });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
    await user.click(screen.getByRole("button", { name: RETRY_BUTTON_NAME }));
    expect(onRetrySync).toHaveBeenCalledWith(
      "thread-1",
      BRANCH_TARGET,
      undefined
    );
  });

  it("renders neither badge nor retry for a healthy branch comment", () => {
    renderWorkspace({
      comments: [makeThread({})],
      flagEnabled: true,
      onRetrySync: vi.fn(),
    });

    expect(screen.getByText(COMMENT_BODY)).toBeVisible();
    expect(screen.queryByText(BADGE_TEXT)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("still states the failure when the source cannot re-pend, and offers no dead button", () => {
    renderWorkspace({
      comments: [makeThread({ syncAbandoned: true })],
      flagEnabled: true,
    });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("ISS-10827: tells a non-author whose delivery failed, while an author on the same dead source keeps the author's wording", () => {
    renderWorkspace({
      comments: [
        makeThread({
          canEditRoot: false,
          canRetrySync: false,
          id: "thread-reader",
          syncAbandoned: true,
        }),
        makeThread({
          canRetrySync: false,
          id: "thread-author-dead-source",
          syncAbandoned: true,
        }),
        makeThread({ id: "thread-author", syncAbandoned: true }),
      ],
      flagEnabled: true,
      onRetrySync: vi.fn(),
    });

    expect(
      screen.getAllByRole("status").map((badge) => badge.textContent)
    ).toEqual([READER_BADGE_TEXT, BADGE_TEXT, BADGE_TEXT]);
    expect(
      screen.getAllByRole("button", { name: RETRY_BUTTON_NAME })
    ).toHaveLength(1);
  });
});

function renderWorkspace({
  flagEnabled,
  ...overrides
}: Partial<BranchCommentsWorkspaceProps> & { flagEnabled?: boolean }) {
  const workspace = <BranchCommentsWorkspace {...makeProps(overrides)} />;
  return render(
    flagEnabled === undefined ? workspace : withFlag(flagEnabled, workspace)
  );
}

function withFlag(enabled: boolean, children: ReactNode): ReactNode {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: enabled
          ? [TRACE_COMMENT_SYNC_ABANDONED_FEATURE_FLAG_KEY]
          : [],
      })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

function makeProps(
  overrides: Partial<BranchCommentsWorkspaceProps> = {}
): BranchCommentsWorkspaceProps {
  return {
    activeTab: BranchCommentsTab.Details,
    branchId: "branch-1",
    comments: [makeThread({})],
    onClose: vi.fn(),
    onJump: vi.fn(),
    onWidthChange: vi.fn(),
    open: true,
    renderedSessionIds: ["session-a"],
    returnFocusRef: { current: null },
    width: 380,
    ...overrides,
  };
}

function makeThread(
  overrides: Partial<BranchCommentThread>
): BranchCommentThread {
  return {
    anchor: {
      id: "anchor-1",
      label: "line 42",
      trace: {
        actor: null,
        endOffset: 20,
        row: 42,
        selectedText: "selected trace text",
        sessionId: "session-a",
        sourceText: "source selected trace text",
        startOffset: 0,
        traceId: "trace-1",
        turnId: "turn-1",
      },
    },
    author: { avatarUrl: null, id: "maya", name: "Maya Chen" },
    body: COMMENT_BODY,
    canDeleteThread: false,
    canRetrySync: true,
    canEditRoot: true,
    canReply: false,
    createdAtLabel: "10:00 AM",
    id: "thread-1",
    replies: [],
    source: BranchCommentSource.Platform,
    tab: BranchCommentsTab.Details,
    target: BRANCH_TARGET,
    ...overrides,
  };
}

function stubMatchMedia() {
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => false,
        matches: false,
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      }) as unknown as MediaQueryList
  );
}
