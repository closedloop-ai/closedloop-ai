import { act } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentsPaneComposerRenderProps } from "../../../../shared/components/comments/comments-pane-composer";
import {
  createReadMeter,
  FANOUT_ORG_ID,
  FANOUT_RAIL_HEADER_TEXT,
  FANOUT_RENDERED_THREADS,
  FANOUT_SESSION_COUNT,
  FANOUT_SESSION_IDS,
  FANOUT_TEST_TIMEOUT_MS,
  railHeaderText,
  renderedCards,
  sessionChannelCount,
  sessionCommentsResponse,
  settleWithoutPolling,
} from "../../../../shared/components/comments/sessions/__tests__/session-fanout-fixture";
import {
  COMMENTS_READ_CONCURRENCY,
  SESSION_COMMENTS_CHANNEL_BUDGET,
} from "../../../../shared/components/comments/sessions/comments-scope-model";
import {
  createCappedRealtimePort,
  SERVER_CHANNELS_PER_CONNECTION,
} from "../../../../shared/realtime/__tests__/capped-realtime-port";
import type { DocumentSessionsTimelineComments } from "../use-document-sessions-comments";
import {
  DOCUMENT_PATH,
  mentionComposer,
  renderDocumentPage,
} from "./document-comments-pane-harness";

const mocks = vi.hoisted(() => ({ source: null as unknown }));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/comments/use-artifact-comments")
    >()),
    useHttpCommentsDataSource: () => mocks.source,
  })
);
vi.mock("@repo/app/users/components/org-mention-composer", () => ({
  renderOrgMentionPaneComposer: (props: CommentsPaneComposerRenderProps) =>
    mentionComposer(props),
}));
vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/users/hooks/use-users")>()),
  useCurrentUser: () => ({
    data: { id: "user-1", organizationId: FANOUT_ORG_ID },
    isLoading: false,
  }),
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));
vi.mock("@repo/collaboration/client/doc-sync-room", () => ({
  DocSyncRoom: ({ children }: { children: ReactNode }) => children,
  useDocSyncRoom: () => ({ room: null, failed: false }),
}));
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../../../hooks/use-document-version-signals", () => ({
  useDocumentVersionSignals: () => undefined,
}));
vi.mock("../../document-sessions-tab", () => ({
  DocumentSessionsTab: (props: {
    timelineComments?: DocumentSessionsTimelineComments;
  }) => <FanoutTimelineStandIn timelineComments={props.timelineComments} />,
}));
vi.mock("../../document-shell-activity", () => ({
  DocumentShellActivity: () => null,
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T16:21:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  globalThis.localStorage.clear();
});

describe(`the Document Sessions view with ${FANOUT_SESSION_COUNT} linked Sessions (ISS-15254)`, () => {
  it("bounds comments reads and channels at mount and after a reconnect, and renders the same rail", {
    timeout: FANOUT_TEST_TIMEOUT_MS,
  }, async () => {
    const realtime = createCappedRealtimePort();
    const meter = createReadMeter();
    renderDocumentPage(
      (source) => {
        const list = source.list.getMockImplementation();
        if (list) {
          source.list.mockImplementation(
            meter.wrap(list, sessionCommentsResponse)
          );
        }
        mocks.source = source;
      },
      { path: `${DOCUMENT_PATH}?tab=sessions`, realtime: realtime.port }
    );

    await settleWithoutPolling(
      meter.reads,
      () => renderedCards().length === FANOUT_RENDERED_THREADS.length
    );

    expect(renderedCards()).toEqual(FANOUT_RENDERED_THREADS);
    expect(railHeaderText()).toBe(FANOUT_RAIL_HEADER_TEXT);
    expect(meter.maxInFlight()).toBeLessThanOrEqual(COMMENTS_READ_CONCURRENCY);
    expect(sessionChannelCount(realtime.joinRequests)).toBeLessThanOrEqual(
      SESSION_COMMENTS_CHANNEL_BUDGET
    );
    expect(realtime.joinedChannels()).toBeLessThanOrEqual(
      SERVER_CHANNELS_PER_CONNECTION
    );
    expect(realtime.refusedJoins()).toBe(0);

    const beforeReconnect = meter.reads();
    meter.resetPeak();
    act(() => realtime.reconnect());
    await settleWithoutPolling(meter.reads);

    expect(meter.reads() - beforeReconnect).toBeLessThanOrEqual(
      SESSION_COMMENTS_CHANNEL_BUDGET
    );
    expect(meter.maxInFlight()).toBeLessThanOrEqual(COMMENTS_READ_CONCURRENCY);
    expect(renderedCards()).toEqual(FANOUT_RENDERED_THREADS);
    realtime.stop();
  });
});

function FanoutTimelineStandIn({
  timelineComments,
}: {
  timelineComments?: DocumentSessionsTimelineComments;
}) {
  const onRenderedSessionsChange = timelineComments?.onRenderedSessionsChange;
  useEffect(() => {
    onRenderedSessionsChange?.({
      coverageNote: null,
      sessionIds: FANOUT_SESSION_IDS,
    });
  }, [onRenderedSessionsChange]);
  return null;
}
