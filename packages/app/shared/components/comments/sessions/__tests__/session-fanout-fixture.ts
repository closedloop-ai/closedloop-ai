import { CommentSurface } from "@repo/api/src/types/comment";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import type {
  ArtifactCommentsResponse,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { POLL_BACKOFF } from "@repo/realtime-client/poll";
import { act } from "@testing-library/react";
import { vi } from "vitest";
import type { CommentsDataSource } from "../../../../comments/comments-data-source";
import {
  capabilitiesFor,
  makeComment,
  makeThread,
  traceAnchor,
} from "../../comments-pane.fixtures";
import {
  COMMENTS_PANE_TITLE,
  commentsPaneFilterLabel,
  commentsScopeAnnouncement,
  TRACE_COMMENT_SELECTION_GUIDANCE,
} from "../../comments-pane-model";

export const FANOUT_ORG_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
export const FANOUT_SESSION_COUNT = 275;
export const FANOUT_TEST_TIMEOUT_MS = 30_000;
export const FANOUT_SESSION_IDS: readonly string[] = Array.from(
  { length: FANOUT_SESSION_COUNT },
  (_, index) => `0190c6c8-0000-7000-8000-${String(index).padStart(12, "0")}`
);

const COMMENTED_EVERY = 25;

export const FANOUT_SESSION_THREADS: ReadonlyMap<string, CommentThreadDto> =
  new Map(
    FANOUT_SESSION_IDS.flatMap((sessionId, index) => {
      if (index % COMMENTED_EVERY !== 0) {
        return [];
      }
      const id = `fanout-thread-${index}`;
      return [
        [
          sessionId,
          makeThread({
            anchor: traceAnchor(`Step ${index}`, { sessionId }),
            artifactId: sessionId,
            comments: [
              makeComment({ body: `Session note ${index}`, threadId: id }),
            ],
            createdAt: new Date(
              Date.UTC(2026, 10, 1, 0, FANOUT_SESSION_COUNT - index)
            ).toISOString(),
            id,
            surface: CommentSurface.SessionDetail,
          }),
        ],
      ];
    })
  );

export const FANOUT_RENDERED_THREADS: readonly {
  id: string;
  anchor: string;
  body: string;
}[] = [...FANOUT_SESSION_THREADS.entries()]
  .sort(([, a], [, b]) => a.createdAt.localeCompare(b.createdAt))
  .map(([sessionId, thread]) => {
    const index = FANOUT_SESSION_IDS.indexOf(sessionId);
    return {
      id: thread.id,
      anchor: `Step ${index}`,
      body: `Session note ${index}`,
    };
  });

export function sessionCommentsResponse(
  sessionId: string
): ArtifactCommentsResponse {
  const thread = FANOUT_SESSION_THREADS.get(sessionId);
  return {
    artifactId: sessionId,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeSession),
    nextCursor: null,
    threads: thread ? [thread] : [],
  };
}

export function createReadMeter() {
  const sessionIds = new Set(FANOUT_SESSION_IDS);
  let inFlight = 0;
  let maxInFlight = 0;
  let reads = 0;
  const readsBySession = new Map<string, number>();
  const wrap =
    (
      list: CommentsDataSource["list"],
      answer?: (sessionId: string) => ArtifactCommentsResponse
    ): CommentsDataSource["list"] =>
    async (targetId, options) => {
      if (!sessionIds.has(targetId)) {
        return list(targetId, options);
      }
      reads += 1;
      readsBySession.set(targetId, (readsBySession.get(targetId) ?? 0) + 1);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await Promise.resolve();
        return answer ? answer(targetId) : await list(targetId, options);
      } finally {
        inFlight -= 1;
      }
    };
  return {
    wrap,
    reads: () => reads,
    readsOf: (sessionId: string) => readsBySession.get(sessionId) ?? 0,
    maxInFlight: () => maxInFlight,
    resetPeak() {
      maxInFlight = inFlight;
    },
  };
}

export async function settleWithoutPolling(
  reads: () => number,
  done: () => boolean = () => true
): Promise<void> {
  let stable = 0;
  for (let elapsedMs = 0; elapsedMs < SETTLE_BUDGET_MS; elapsedMs += 1) {
    const before = reads();
    await act(() => vi.advanceTimersByTimeAsync(1));
    stable = reads() === before ? stable + 1 : 0;
    if (stable >= SETTLED_AFTER_QUIET_MS && done()) {
      return;
    }
  }
}

const SETTLE_BUDGET_MS = POLL_BACKOFF.minMs / 4;
const SETTLED_AFTER_QUIET_MS = 40;

export const FANOUT_RAIL_HEADER_TEXT = [
  `${COMMENTS_PANE_TITLE} ${FANOUT_SESSION_THREADS.size}`,
  commentsPaneFilterLabel("all", true),
  commentsScopeAnnouncement({
    renderedSessionIds: FANOUT_SESSION_IDS,
    selectedPullRequestKey: null,
    tab: "sessions",
  }),
  TRACE_COMMENT_SELECTION_GUIDANCE,
].join("");

export function renderedCards(): {
  id: string;
  anchor: string;
  body: string;
}[] {
  return [...document.querySelectorAll<HTMLElement>("[data-thread-id]")].map(
    (card) => {
      const text = card.textContent ?? "";
      const expected = FANOUT_RENDERED_THREADS.find(
        (thread) => thread.id === card.dataset.threadId
      );
      return {
        id: card.dataset.threadId ?? "",
        anchor:
          expected && text.startsWith(expected.anchor) ? expected.anchor : text,
        body: expected && text.endsWith(expected.body) ? expected.body : text,
      };
    }
  );
}

export function railHeaderText(): string {
  const card = document.querySelector("[data-thread-id]");
  const rail = card?.closest("aside");
  if (!rail) {
    return "";
  }
  const header = rail.cloneNode(true);
  if (!(header instanceof HTMLElement)) {
    return "";
  }
  for (const thread of header.querySelectorAll("[data-thread-id]")) {
    thread.remove();
  }
  return header.textContent ?? "";
}

export function sessionChannelCount(channels: readonly string[]): number {
  const ids = new Set(FANOUT_SESSION_IDS);
  return new Set(
    channels.filter((channel) => ids.has(channel.split(":").at(-1) ?? ""))
  ).size;
}
