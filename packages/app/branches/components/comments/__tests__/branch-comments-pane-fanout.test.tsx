import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { POLL_BACKOFF } from "@repo/realtime-client/poll";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeCommentsSource } from "../../../../shared/comments/__tests__/comments-test-source";
import { capabilitiesFor } from "../../../../shared/components/comments/comments-pane.fixtures";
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
import { RealtimeProvider } from "../../../../shared/realtime/realtime-provider";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { BranchCommentsPaneContent } from "../branch-comments-pane";

const BRANCH = "0190c6c8-0000-7000-8000-00000000b001";
const OVERFLOW_SOURCES = FANOUT_SESSION_COUNT - SESSION_COMMENTS_CHANNEL_BUDGET;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T16:21:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  globalThis.localStorage.clear();
});

describe(`the Branch Sessions view with ${FANOUT_SESSION_COUNT} rendered Sessions (ISS-15254)`, () => {
  it("bounds comments reads and channels at mount and after a reconnect, and renders the same rail", {
    timeout: FANOUT_TEST_TIMEOUT_MS,
  }, async () => {
    const { meter, realtime } = await renderSettledBranch();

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

  it("reads each Session past the channel budget once per full poll backoff, once polling has backed off", {
    timeout: FANOUT_TEST_TIMEOUT_MS,
  }, async () => {
    const { meter, realtime } = await renderSettledBranch();

    await act(() => vi.advanceTimersByTimeAsync(POLL_BACKOFF.maxMs));
    const beforeCycle = meter.reads();
    meter.resetPeak();
    await act(() => vi.advanceTimersByTimeAsync(POLL_BACKOFF.maxMs));

    expect(meter.reads() - beforeCycle).toBe(OVERFLOW_SOURCES);
    expect(meter.maxInFlight()).toBeLessThanOrEqual(COMMENTS_READ_CONCURRENCY);
    expect(renderedCards()).toEqual(FANOUT_RENDERED_THREADS);
    realtime.stop();
  });

  it("moves the oldest polling Session onto the channel a removed Session frees", {
    timeout: FANOUT_TEST_TIMEOUT_MS,
  }, async () => {
    const { meter, realtime, rerender } = await renderSettledBranch();
    const [, removed] = FANOUT_SESSION_IDS;
    const promoted = FANOUT_SESSION_IDS[SESSION_COMMENTS_CHANNEL_BUDGET];
    const stillPolling =
      FANOUT_SESSION_IDS[SESSION_COMMENTS_CHANNEL_BUDGET + 1];
    if (!(removed && promoted && stillPolling)) {
      throw new Error("the fixture renders more Sessions than the budget");
    }

    rerender(FANOUT_SESSION_IDS.filter((sessionId) => sessionId !== removed));
    await settleWithoutPolling(meter.reads);
    await act(() => vi.advanceTimersByTimeAsync(POLL_BACKOFF.maxMs));
    const promotedBefore = meter.readsOf(promoted);
    const pollingBefore = meter.readsOf(stillPolling);
    await act(() => vi.advanceTimersByTimeAsync(POLL_BACKOFF.maxMs));

    const joined = joinedSessions(realtime.joinedChannelNames());
    expect(joined).toContain(promoted);
    expect(joined).not.toContain(removed);
    expect(joined).toHaveLength(SESSION_COMMENTS_CHANNEL_BUDGET);
    expect(meter.readsOf(promoted) - promotedBefore).toBe(0);
    expect(meter.readsOf(stillPolling) - pollingBefore).toBe(1);
    expect(realtime.refusedJoins()).toBe(0);
    expect(renderedCards()).toEqual(FANOUT_RENDERED_THREADS);
    realtime.stop();
  });
});

async function renderSettledBranch() {
  const realtime = createCappedRealtimePort();
  const meter = createReadMeter();
  const source = fakeCommentsSource();
  source.list.mockImplementation(
    meter.wrap(
      (artifactId) =>
        Promise.resolve({
          artifactId,
          capabilities: capabilitiesFor(CommentPolicyKey.NativeBranch),
          nextCursor: null,
          threads: [],
        }),
      sessionCommentsResponse
    )
  );
  const pane = (sessionIds: readonly string[]) => (
    <AppCoreStoryProviders>
      <RealtimeProvider client={realtime.port}>
        <BranchCommentsPaneContent
          activeTab={ArtifactDetailTab.Sessions}
          branchArtifactId={BRANCH}
          composerTarget={null}
          dataSource={source}
          onRevealTraceAnchor={vi.fn()}
          organizationId={FANOUT_ORG_ID}
          renderedSessions={{ coverageNote: null, sessionIds }}
          selectedPullRequestKey={null}
          selectTabThenReveal={vi.fn()}
        />
      </RealtimeProvider>
    </AppCoreStoryProviders>
  );
  const view = render(pane(FANOUT_SESSION_IDS));
  await settleWithoutPolling(
    meter.reads,
    () => renderedCards().length === FANOUT_RENDERED_THREADS.length
  );
  return {
    meter,
    realtime,
    rerender: (sessionIds: readonly string[]) =>
      view.rerender(pane(sessionIds)),
  };
}

function joinedSessions(channels: readonly string[]): string[] {
  const sessionIds = new Set(FANOUT_SESSION_IDS);
  return channels.flatMap((channel) => {
    const id = channel.split(":").at(-1) ?? "";
    return sessionIds.has(id) ? [id] : [];
  });
}
