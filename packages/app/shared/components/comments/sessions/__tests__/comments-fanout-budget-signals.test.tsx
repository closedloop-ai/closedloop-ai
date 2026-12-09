import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { CommentSignalType } from "@repo/realtime-contract/signals";
import { act, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";
import {
  fakeCommentsSource,
  ORG_ID,
  pagedList,
  threadId,
} from "../../../../comments/__tests__/comments-test-source";
import { createFakeRealtimePort } from "../../../../realtime/__tests__/fake-realtime-port";
import { RealtimeProvider } from "../../../../realtime/realtime-provider";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "../../../../test-utils";
import { makeComment, makeThread } from "../../comments-pane.fixtures";
import { COMMENTS_READ_CONCURRENCY } from "../comments-scope-model";
import {
  type SessionCommentsReports,
  SessionCommentsSources,
  useSessionCommentsReports,
} from "../rendered-session-comments-sources";

const SESSION_ID = "0190c6c8-0000-7000-8000-00000000a001";
const BURST = COMMENTS_READ_CONCURRENCY * 3;

describe("a burst of thread signals in one subscribed Session (ISS-15254)", () => {
  it("re-reads every signalled thread with at most the read limit in flight", async () => {
    const threads = Array.from({ length: BURST }, (_, index) =>
      makeThread({ artifactId: SESSION_ID, id: threadId(index) })
    );
    const source = fakeCommentsSource(threads);
    source.list.mockImplementation(
      pagedList(threads, { artifactId: SESSION_ID })
    );
    const held: Array<() => void> = [];
    let inFlight = 0;
    let peakInFlight = 0;
    source.getThread.mockImplementation(
      (id) =>
        new Promise<CommentThreadDto>((resolve) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          held.push(() => {
            inFlight -= 1;
            resolve(updated(id));
          });
        })
    );
    const realtime = createFakeRealtimePort();
    const latest: { reports: SessionCommentsReports } = { reports: new Map() };
    const Wrapper = createWrapperWithClient(createTestQueryClient());
    render(
      <Wrapper>
        <RealtimeProvider client={realtime.port}>
          <Sources
            onReports={(reports) => {
              latest.reports = reports;
            }}
            source={source}
          />
        </RealtimeProvider>
      </Wrapper>
    );
    await waitFor(() =>
      expect(latest.reports.get(SESSION_ID)?.threads).toHaveLength(BURST)
    );
    const listener = realtime.onlyListener();

    act(() => {
      for (const thread of threads) {
        listener.onSignal({
          type: CommentSignalType.ThreadUpdated,
          data: { threadId: thread.id, threadRevision: thread.revision + 1 },
        });
      }
    });
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    while (held.length > 0) {
      const release = held.splice(0);
      act(() => {
        for (const settle of release) {
          settle();
        }
      });
      await act(() => Promise.resolve());
    }

    await waitFor(() =>
      expect(
        latest.reports
          .get(SESSION_ID)
          ?.threads.map((thread) => thread.comments[0]?.body)
      ).toEqual(threads.map((thread) => `Updated ${thread.id}`))
    );
    expect(source.getThread).toHaveBeenCalledTimes(BURST);
    expect(peakInFlight).toBeLessThanOrEqual(COMMENTS_READ_CONCURRENCY);
  });
});

function updated(id: string): CommentThreadDto {
  return makeThread({
    artifactId: SESSION_ID,
    comments: [makeComment({ body: `Updated ${id}`, threadId: id })],
    id,
    revision: 2,
  });
}

function Sources({
  onReports,
  source,
}: {
  onReports: (reports: SessionCommentsReports) => void;
  source: ReturnType<typeof fakeCommentsSource>;
}) {
  const [reports, report] = useSessionCommentsReports();
  useEffect(() => onReports(reports));
  return (
    <SessionCommentsSources
      dataSource={source}
      onReport={report}
      organizationId={ORG_ID}
      reports={reports}
      sessionIds={[SESSION_ID]}
    />
  );
}
