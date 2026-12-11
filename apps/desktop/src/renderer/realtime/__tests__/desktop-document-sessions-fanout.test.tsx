import {
  DOCUMENT_PATH,
  mentionComposer,
  renderDocumentPage,
} from "@repo/app/documents/components/comments/__tests__/document-comments-pane-harness";
import type { DocumentSessionsTimelineComments } from "@repo/app/documents/components/comments/use-document-sessions-comments";
import type { CommentsPaneComposerRenderProps } from "@repo/app/shared/components/comments/comments-pane-composer";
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
} from "@repo/app/shared/components/comments/sessions/__tests__/session-fanout-fixture";
import {
  COMMENTS_READ_CONCURRENCY,
  SESSION_COMMENTS_CHANNEL_BUDGET,
} from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import { RealtimeStatus } from "@repo/realtime-client/port";
import { act } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DesktopRealtimeApi,
  DesktopRealtimeEventKind,
} from "../../../shared/desktop-realtime-contract";
import { createIpcRealtimePort } from "../ipc-realtime-port";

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
vi.mock("@repo/app/documents/components/document-rich-text-toolbar", () => ({
  DocumentRichTextToolbar: () => null,
}));
vi.mock("@repo/app/documents/components/collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock(
  "@repo/app/documents/components/editor/editable-document-title",
  () => ({
    EditableDocumentTitle: () => null,
  })
);
vi.mock("@repo/app/documents/hooks/use-document-version-signals", () => ({
  useDocumentVersionSignals: () => undefined,
}));
vi.mock("@repo/app/documents/components/document-sessions-tab", () => ({
  DocumentSessionsTab: (props: {
    timelineComments?: DocumentSessionsTimelineComments;
  }) => <FanoutTimelineStandIn timelineComments={props.timelineComments} />,
}));
vi.mock("@repo/app/documents/components/document-shell-activity", () => ({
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

describe(`the desktop Document Sessions view with ${FANOUT_SESSION_COUNT} linked Sessions (ISS-15254)`, () => {
  it("joins at most the session channel budget over IPC, bounds comments reads at mount and after a reconnect, and renders the same rail", {
    timeout: FANOUT_TEST_TIMEOUT_MS,
  }, async () => {
    const bridge = createBridge();
    const port = createIpcRealtimePort(bridge.api);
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
      { path: `${DOCUMENT_PATH}?tab=sessions`, realtime: port }
    );

    await settleWithoutPolling(
      meter.reads,
      () => renderedCards().length === FANOUT_RENDERED_THREADS.length
    );

    expect(renderedCards()).toEqual(FANOUT_RENDERED_THREADS);
    expect(railHeaderText()).toBe(FANOUT_RAIL_HEADER_TEXT);
    expect(meter.maxInFlight()).toBeLessThanOrEqual(COMMENTS_READ_CONCURRENCY);
    expect(sessionChannelCount(bridge.joinedChannels())).toBeLessThanOrEqual(
      SESSION_COMMENTS_CHANNEL_BUDGET
    );

    const beforeReconnect = meter.reads();
    meter.resetPeak();
    bridge.reconnect();
    await settleWithoutPolling(meter.reads);

    expect(meter.reads() - beforeReconnect).toBeLessThanOrEqual(
      SESSION_COMMENTS_CHANNEL_BUDGET
    );
    expect(meter.maxInFlight()).toBeLessThanOrEqual(COMMENTS_READ_CONCURRENCY);
    expect(renderedCards()).toEqual(FANOUT_RENDERED_THREADS);
    port.dispose();
  });
});

function createBridge() {
  const callbacks = new Set<(event: unknown) => void>();
  const channels = new Set<string>();
  const api = {
    join: vi.fn<DesktopRealtimeApi["join"]>(({ channel }) => {
      channels.add(channel);
      return Promise.resolve({ status: RealtimeStatus.Open, joined: true });
    }),
    leave: vi.fn<DesktopRealtimeApi["leave"]>(({ channel }) => {
      channels.delete(channel);
      return Promise.resolve();
    }),
    onEvent: vi.fn<DesktopRealtimeApi["onEvent"]>((callback) => {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    }),
  } satisfies DesktopRealtimeApi;
  const emit = (event: unknown) => {
    for (const callback of [...callbacks]) {
      callback(event);
    }
  };
  return {
    api,
    joinedChannels: () => [...channels],
    reconnect() {
      act(() => {
        vi.setSystemTime(Date.now() + 1);
        emit({
          event: DesktopRealtimeEventKind.Status,
          status: RealtimeStatus.Connecting,
        });
        emit({
          event: DesktopRealtimeEventKind.Status,
          status: RealtimeStatus.Open,
        });
        for (const channel of channels) {
          emit({ event: DesktopRealtimeEventKind.Joined, channel });
        }
      });
    },
  };
}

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
