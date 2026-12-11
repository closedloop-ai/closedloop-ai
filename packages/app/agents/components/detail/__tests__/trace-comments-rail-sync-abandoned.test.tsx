import {
  CommentSurface,
  CommentTargetType,
  ThreadStatus,
  TraceCommentKind,
} from "@repo/api/src/types/comment";
import type { TraceCommentItem } from "@repo/app/shared/components/session-trace/trace-comments";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TRACE_COMMENT_SYNC_ABANDONED_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TraceCommentsRail } from "../trace-comments-rail";

const BADGE_TEXT = "Sync failed";
const READER_BADGE_TEXT = "Author's edit never synced";
const RETRY_BUTTON_NAME = "Retry syncing trace note";

const mockUseOrganizationUsers = vi.fn();
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: (options?: { enabled?: boolean }) =>
    mockUseOrganizationUsers(options),
}));

beforeEach(() => {
  mockUseOrganizationUsers.mockReturnValue({ data: [] });
});

describe("TraceCommentsRail sync_abandoned affordances (ISS-8597)", () => {
  it("renders the failed badge and a working retry with no flag adapter mounted at all", async () => {
    const user = userEvent.setup();
    const onRetrySync = vi.fn();

    renderRail({
      comment: makeComment({ syncAbandoned: true }),
      onRetrySync,
    });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
    await user.click(screen.getByRole("button", { name: RETRY_BUTTON_NAME }));

    expect(onRetrySync).toHaveBeenCalledWith("comment-1");
  });

  it("ISS-10827: tells a non-author whose delivery failed, and offers no door the server would 403", () => {
    const onRetrySync = vi.fn();

    renderRail({
      comment: makeComment({ syncAbandoned: true, canEdit: false }),
      onRetrySync,
    });

    expect(screen.getByText(READER_BADGE_TEXT)).toBeVisible();
    expect(screen.queryByText(BADGE_TEXT)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("renders BOTH affordances with the key closed — the write gate is the only gate", async () => {
    const user = userEvent.setup();
    const onRetrySync = vi.fn();

    renderRail({
      comment: makeComment({ syncAbandoned: true }),
      flagEnabled: false,
      onRetrySync,
    });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
    await user.click(screen.getByRole("button", { name: RETRY_BUTTON_NAME }));
    expect(onRetrySync).toHaveBeenCalledWith("comment-1");
  });

  it("renders neither badge nor retry for a healthy comment", () => {
    renderRail({
      comment: makeComment({}),
      onRetrySync: vi.fn(),
    });

    expect(screen.queryByText(BADGE_TEXT)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(screen.getByText("Original trace note")).toBeVisible();
  });

  it("still states the failure when the surface cannot retry, and offers no dead button", () => {
    renderRail({
      comment: makeComment({ syncAbandoned: true }),
      flagEnabled: true,
    });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("does not jump the trace when the retry button is clicked", async () => {
    const user = userEvent.setup();
    const onJump = vi.fn();

    renderRail({
      comment: makeComment({ syncAbandoned: true }),
      flagEnabled: true,
      onJump,
      onRetrySync: vi.fn(),
    });

    await user.click(screen.getByRole("button", { name: RETRY_BUTTON_NAME }));

    expect(onJump).not.toHaveBeenCalled();
  });

  it("jumps the trace when the card itself is clicked, with the badge rendered", async () => {
    const user = userEvent.setup();
    const onJump = vi.fn();

    renderRail({
      comment: makeComment({ syncAbandoned: true }),
      flagEnabled: true,
      onJump,
      onRetrySync: vi.fn(),
    });

    await user.click(screen.getByText("Original trace note"));

    expect(onJump).toHaveBeenCalled();
  });
});

function renderRail({
  comment,
  flagEnabled,
  onJump = vi.fn(),
  onRetrySync,
}: {
  comment: TraceCommentItem;
  flagEnabled?: boolean;
  onJump?: (row: number) => void;
  onRetrySync?: (commentId: string) => void;
}): void {
  const rail = (
    <TraceCommentsRail
      comments={[comment]}
      onJump={onJump}
      onRetrySync={onRetrySync}
    />
  );
  render(flagEnabled === undefined ? rail : withFlag(flagEnabled, rail));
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

function makeComment(options: {
  syncAbandoned?: boolean;
  canEdit?: boolean;
}): TraceCommentItem {
  const createdAt = "2026-06-26T15:00:00.000Z";
  return {
    anchor: {
      traceId: "trace-1",
      turnId: "turn-1",
      row: 1,
      selectedText: "selected text",
      sourceText: "source selected text",
      startOffset: 7,
      endOffset: 20,
      sessionId: "session-1",
      actor: null,
    },
    artifactId: "session-1",
    authorAvatarUrl: null,
    authorId: "user-1",
    authorName: "Test User",
    body: "Original trace note",
    canDelete: false,
    canEdit: options.canEdit ?? true,
    createdAt,
    createdAtLabel: "Just now",
    editedAt: null,
    id: "comment-1",
    kind: TraceCommentKind.Comment,
    replies: [],
    resolvedAt: null,
    resolvedByAvatarUrl: null,
    resolvedById: null,
    resolvedByName: null,
    status: ThreadStatus.Open,
    surface: CommentSurface.SessionDetail,
    target: { type: CommentTargetType.Session, id: "session-1" },
    threadId: "thread-1",
    updatedAt: createdAt,
    ...(options.syncAbandoned === undefined
      ? {}
      : { syncAbandoned: options.syncAbandoned }),
  };
}
