import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import {
  TRACE_END_OF_READ_NOTE,
  TRACE_EVENTS_TRUNCATED_CAPTION,
  TRACE_EVENTS_TRUNCATED_NOTE,
  TRACE_UNREAD_TAIL_LEGEND,
} from "@repo/app/shared/lib/trace-truncation-copy";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  createAgentSessionDetailFixture,
  createTurnItemsSpanning,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const TRACE_COUNT_SELECTOR = ".sd3-tracehead .sd3-th-count";
const END_OF_TRACE_NOTE = new RegExp(TRACE_END_OF_READ_NOTE, "i");

const UNREAD_BUCKET_SELECTOR = ".sd3-bars2 .sd3-bar2.unread";

function renderDetail(
  session: ReturnType<typeof createAgentSessionDetailFixture>
) {
  return render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    )
  );
}

describe("session trace count truncation (ISS-5075)", () => {
  it("leaves the count unqualified when the flag is absent", () => {
    const session = createAgentSessionDetailFixture();
    renderDetail(session);

    const count = document.querySelector<HTMLElement>(TRACE_COUNT_SELECTOR);
    expect(count).toHaveTextContent(
      `${(session.turnItems?.length ?? 0).toLocaleString()} events`
    );
    expect(count).not.toHaveTextContent("truncated");
  });

  it("says later events are truncated when the read hit the cap, without changing what it counts", () => {
    const session = createAgentSessionDetailFixture({ eventsTruncated: true });
    renderDetail(session);

    const rows = session.turnItems?.length ?? 0;
    expect(rows).not.toBe(session.events.length);
    expect(
      document.querySelector<HTMLElement>(TRACE_COUNT_SELECTOR)
    ).toHaveTextContent(
      `${rows.toLocaleString()} events · 2 turns · 2 tool calls · ${TRACE_EVENTS_TRUNCATED_NOTE}`
    );
  });

  it("closes the rendered trace with an end-of-trace note when the read was cut", async () => {
    renderDetail(createAgentSessionDetailFixture({ eventsTruncated: true }));

    await waitFor(() =>
      expect(screen.getByText(END_OF_TRACE_NOTE)).toBeInTheDocument()
    );
  });

  it("says the timeline strip was truncated", () => {
    renderDetail(createAgentSessionDetailFixture({ eventsTruncated: true }));

    expect(readTimelineCaption()).toBe(TRACE_UNREAD_TAIL_LEGEND);
  });

  it("states the truncation plainly when the strip has no unplotted tail", () => {
    const startedAt = "2026-06-10T12:00:00.000Z";
    const lastPlottedAt = "2026-06-10T14:00:00.000Z";
    renderDetail(
      createAgentSessionDetailFixture({
        eventsTruncated: true,
        startedAt: new Date(startedAt),
        lastActivityAt: new Date(lastPlottedAt),
        updatedAt: new Date(lastPlottedAt),
        endedAt: null,
        turnItems: createTurnItemsSpanning(startedAt, lastPlottedAt),
      })
    );

    expect(document.querySelectorAll(UNREAD_BUCKET_SELECTOR)).toHaveLength(0);
    expect(readTimelineCaption()).toBe(TRACE_EVENTS_TRUNCATED_CAPTION);
  });

  it("leaves the timeline unqualified when the read was complete", () => {
    renderDetail(createAgentSessionDetailFixture());

    expect(readTimelineCaption()).toBeNull();
  });

  it("qualifies the count even when the panel painted a different projection", async () => {
    const session = createAgentSessionDetailFixture({
      eventsTruncated: true,
      transcripts: [
        {
          fileKey: "main",
          availability: TranscriptAvailability.Available,
          uploadedAt: "2026-08-04T13:35:00.000Z",
          permanentFailureReason: null,
        },
      ],
    });
    renderDetail(session);

    await waitFor(() =>
      expect(
        document.querySelector<HTMLElement>(TRACE_COUNT_SELECTOR)
      ).toHaveTextContent(TRACE_EVENTS_TRUNCATED_NOTE)
    );
    expect(screen.queryByText(END_OF_TRACE_NOTE)).not.toBeInTheDocument();
  });

  it("marks the unplotted tail of the timeline strip as unread", () => {
    renderDetail(createAgentSessionDetailFixture({ eventsTruncated: true }));

    expect(
      document.querySelectorAll(UNREAD_BUCKET_SELECTOR).length
    ).toBeGreaterThan(0);
    expect(readTimelineCaption()).toBe(TRACE_UNREAD_TAIL_LEGEND);
  });

  it("leaves the strip unmarked when the read was complete", () => {
    renderDetail(createAgentSessionDetailFixture());

    expect(document.querySelectorAll(UNREAD_BUCKET_SELECTOR)).toHaveLength(0);
  });

  it("states the truncation plainly when a 40-bin persisted strip projects onto fewer columns", () => {
    renderDetail(createFullyActivePersistedStripSession());

    expect(document.querySelectorAll(UNREAD_BUCKET_SELECTOR)).toHaveLength(0);
    expect(readTimelineCaption()).toBe(TRACE_EVENTS_TRUNCATED_CAPTION);
  });
});

const PERSISTED_BIN_COUNT = 40;
const STRIP_STARTED_AT = "2026-06-10T12:00:00.000Z";
const STRIP_ENDED_AT = "2026-06-10T14:00:00.000Z";

function createFullyActivePersistedStripSession() {
  const spanMs =
    new Date(STRIP_ENDED_AT).getTime() - new Date(STRIP_STARTED_AT).getTime();
  const binMs = spanMs / PERSISTED_BIN_COUNT;
  return createAgentSessionDetailFixture({
    activityBuckets: withProducerBinBounds(
      Array.from({ length: PERSISTED_BIN_COUNT }, (_, index) => ({
        label: new Date(
          new Date(STRIP_STARTED_AT).getTime() + index * binMs
        ).toISOString(),
        cIn: 0.4,
        cOut: 0.3,
        cCache: 0.1,
        total: 3,
        toolStart: 1,
        tl0: index,
        byModel: { "gpt-5.5": { cIn: 0.4, cOut: 0.3, cCache: 0.1 } },
      })),
      {
        endMs: new Date(STRIP_ENDED_AT).getTime(),
        startMs: new Date(STRIP_STARTED_AT).getTime(),
      }
    ),
    endedAt: null,
    eventsTruncated: true,
    lastActivityAt: new Date(STRIP_ENDED_AT),
    startedAt: new Date(STRIP_STARTED_AT),
    turnItems: createTurnItemsSpanning(STRIP_STARTED_AT, STRIP_ENDED_AT),
    updatedAt: new Date(STRIP_ENDED_AT),
  });
}

function readTimelineCaption(): string | null {
  return document.querySelector(".sd3-actbar p")?.textContent ?? null;
}
