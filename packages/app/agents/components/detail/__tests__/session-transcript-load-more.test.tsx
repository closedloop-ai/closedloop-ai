import type {
  AgentSessionDetail,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import {
  decodeSessionEventCursor,
  encodeSessionEventCursor,
} from "@repo/api/src/types/agent-session-event-cursor";
import {
  type AgentSessionEventsPage,
  SESSION_EVENTS_PAGE_LIMIT_BOUNDS,
} from "@repo/api/src/types/agent-session-events-page";
import { formatTraceCostPrecise } from "@repo/lib/sessions/trace-cost-format";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TRACE_END_OF_READ_NOTE } from "../../../../shared/lib/trace-truncation-copy";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type {
  FixtureRequestContext,
  FixtureRoute,
} from "../../../../shared/storybook/fixture-fetch";
import {
  AgentSessionsDataSourceProvider,
  useAgentSessionsDataSource,
} from "../../../data-source/provider";
import { buildTurnItemsFromEventUnion } from "../../../lib/session-event-union-turn-items";
import type { TraceRowTranslators } from "../../../lib/timeline-row-space";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { SessionTranscriptPanel } from "../session-transcript-panel";
import {
  LOAD_MORE_EVENTS_ERROR,
  LOAD_MORE_EVENTS_LABEL,
  LOADING_MORE_EVENTS_LABEL,
} from "../transcript-load-more-copy";

/**
 * ISS-9857 / ISS-14591: the transcript panel's walk past the detail read's
 * event prefix, through the HTTP source and its fixture route. The
 * desktop-local twin is covered by the desktop renderer wiring test; the
 * projection arithmetic by
 * `agents/lib/__tests__/session-event-union-turn-items.test.ts`. What THIS file
 * pins is the panel: that the walk runs without being asked, what the control
 * shows while it does, and when the end-of-read note stops claiming the rows
 * stop early.
 */

const SESSION_ID = "session-detail-1";
const EVENTS_PATH = `/agent-sessions/${SESSION_ID}/events`;
const FLAGS = [] as const;
const BUTTON_NAME = LOAD_MORE_EVENTS_LABEL;
const LOADING_LABEL = LOADING_MORE_EVENTS_LABEL;
const PREFIX_END_MS = Date.parse("2026-06-10T12:17:00.000Z");
const PAGE_ONE_TOOL = "page-one-tool";
const PAGE_TWO_TOOL = "page-two-tool";
const PREFIX_BUCKET_USD = 1.5;
const PAGE_BUCKET_USD = 0.25;

function truncatedSession(
  overrides: Partial<AgentSessionDetail> = {}
): AgentSessionDetail {
  const base = createAgentSessionDetailFixture({
    id: SESSION_ID,
    eventsTruncated: true,
    metadata: {
      messages: [
        {
          role: "human",
          timestamp: "2026-06-10T12:01:00.000Z",
          text: "Please inspect the shared session detail screen.",
        },
      ],
    },
    ...overrides,
  });
  return {
    ...base,
    turnItems: buildTurnItemsFromEventUnion({
      session: base,
      pageEvents: [],
      context: {
        harness: base.harness,
        primaryModel: base.primaryModel ?? base.model,
        humanActor: { name: "Ada Lovelace", color: "hsl(210 65% 45%)" },
      },
      eventsTruncated: true,
    }),
  };
}

function pageEvents(
  toolName: string,
  count: number,
  fromMs: number
): SyncedAgentSessionEvent[] {
  return Array.from({ length: count }, (_, index) => ({
    externalEventId: `${toolName}-${index}`,
    agentExternalId: "agent-main",
    eventType: "tool_use",
    toolName,
    createdAt: new Date(fromMs + (index + 1) * 60_000).toISOString(),
  }));
}

function firstCursorOf(session: AgentSessionDetail): string {
  const last = session.events.at(-1);
  const cursor =
    last &&
    encodeSessionEventCursor({
      createdAt: last.createdAt,
      externalEventId: last.externalEventId,
    });
  if (!cursor) {
    throw new Error("fixture prefix cannot mint a cursor");
  }
  return cursor;
}

/**
 * Two pages: the first offers a continuation, the second does not. Every
 * request is recorded so a test can count calls and read the cursor sent, and
 * `pageTwoGate`, when given, holds the second page until it resolves.
 */
function twoPageRoute(
  session: AgentSessionDetail,
  requests: FixtureRequestContext[],
  pageTwoGate?: Promise<void>
): FixtureRoute {
  const first = firstCursorOf(session);
  const pageOne = pageEvents(PAGE_ONE_TOOL, 2, PREFIX_END_MS);
  const pageOneCursor = encodeSessionEventCursor({
    createdAt: pageOne[1]?.createdAt ?? "",
    externalEventId: pageOne[1]?.externalEventId ?? "",
  });
  return {
    method: "GET",
    path: EVENTS_PATH,
    respond: async (context): Promise<AgentSessionEventsPage> => {
      requests.push(context);
      const cursor = context.searchParams.get("cursor");
      if (cursor === first) {
        return { events: pageOne, nextCursor: pageOneCursor ?? undefined };
      }
      await pageTwoGate;
      const pageTwo = pageEvents(PAGE_TWO_TOOL, 1, PREFIX_END_MS + 10 * 60_000);
      return {
        events: pageTwo,
        tokenEventCostBuckets: [
          {
            tMs: Date.parse(pageTwo[0]?.createdAt ?? "") + 1000,
            costUsd: PAGE_BUCKET_USD,
          },
        ],
      };
    },
  };
}

function renderPanel(input: {
  session: AgentSessionDetail;
  routes?: FixtureRoute[];
  enabledFlags?: readonly string[];
  fileKey?: string;
  onTraceRowTranslatorChange?: (translators: TraceRowTranslators) => void;
}) {
  return render(
    <AppCoreStoryProviders
      apiRoutes={input.routes ?? []}
      enabledFlags={input.enabledFlags ?? FLAGS}
    >
      <SessionTranscriptPanel
        fallbackItems={input.session.turnItems}
        fileKey={input.fileKey}
        onTraceRowTranslatorChange={input.onTraceRowTranslatorChange}
        session={input.session}
      />
    </AppCoreStoryProviders>
  );
}

function WithoutEventsPage({ children }: { children: React.ReactNode }) {
  const { eventsPage: _eventsPage, ...source } = useAgentSessionsDataSource();
  return (
    <AgentSessionsDataSourceProvider dataSource={source}>
      {children}
    </AgentSessionsDataSourceProvider>
  );
}

describe("SessionTranscriptPanel event walk (ISS-9857, ISS-14591)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("walks every page past the prefix without a click and drops the note at exhaustion", async () => {
    const session = truncatedSession();
    const requests: FixtureRequestContext[] = [];
    renderPanel({ session, routes: [twoPageRoute(session, requests)] });

    // The prefix is on screen before any page has landed.
    expect(screen.getByText(TRACE_END_OF_READ_NOTE)).toBeInTheDocument();
    expect(screen.queryAllByText(PAGE_ONE_TOOL)).toHaveLength(0);

    await waitFor(() =>
      expect(screen.getAllByText(PAGE_TWO_TOOL).length).toBeGreaterThan(0)
    );
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.searchParams.get("limit")).toBe(
        String(SESSION_EVENTS_PAGE_LIMIT_BOUNDS.maxLimit)
      );
    }
    expect(
      decodeSessionEventCursor(requests[0]?.searchParams.get("cursor"))
    ).toEqual({
      createdAt: session.events.at(-1)?.createdAt,
      externalEventId: session.events.at(-1)?.externalEventId,
    });
    // The rows on screen are the whole stream, so neither the note nor the
    // control has anything left to say.
    expect(screen.queryByText(TRACE_END_OF_READ_NOTE)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: LOADING_LABEL })
    ).not.toBeInTheDocument();

    expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeGreaterThan(0);
  });

  it("shows the disabled loading control while a page is in flight", async () => {
    const session = truncatedSession();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderPanel({ session, routes: [twoPageRoute(session, [], gate)] });

    await waitFor(() =>
      expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeGreaterThan(0)
    );
    expect(screen.getByRole("button", { name: LOADING_LABEL })).toBeDisabled();
    expect(screen.getByText(TRACE_END_OF_READ_NOTE)).toBeInTheDocument();

    release?.();
    await waitFor(() =>
      expect(screen.queryByText(TRACE_END_OF_READ_NOTE)).not.toBeInTheDocument()
    );
  });

  it("offers no control and reads no page when the source cannot page", () => {
    const session = truncatedSession();
    const requests: FixtureRequestContext[] = [];
    render(
      <AppCoreStoryProviders
        apiRoutes={[twoPageRoute(session, requests)]}
        enabledFlags={FLAGS}
      >
        <WithoutEventsPage>
          <SessionTranscriptPanel
            fallbackItems={session.turnItems}
            session={session}
          />
        </WithoutEventsPage>
      </AppCoreStoryProviders>
    );
    expect(screen.getByText(TRACE_END_OF_READ_NOTE)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it("offers no control on a sidechain tab, which paints the main projection too", () => {
    const session = truncatedSession();
    const requests: FixtureRequestContext[] = [];
    renderPanel({
      session,
      routes: [twoPageRoute(session, requests)],
      fileKey: "subagent:agent-review",
    });
    expect(screen.getByText(TRACE_END_OF_READ_NOTE)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it("offers no control when the prefix cannot mint a first cursor", () => {
    const session = truncatedSession({ events: [] });
    const requests: FixtureRequestContext[] = [];
    renderPanel({
      session,
      routes: [twoPageRoute(truncatedSession(), requests)],
    });
    expect(screen.getByText(TRACE_END_OF_READ_NOTE)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it("stops at a failed page, shows the error, and resumes from the control", async () => {
    const session = truncatedSession();
    const requests: FixtureRequestContext[] = [];
    const route: FixtureRoute = {
      method: "GET",
      path: EVENTS_PATH,
      status: 500,
      respond: (context): AgentSessionEventsPage | null => {
        requests.push(context);
        return route.status === 500
          ? null
          : { events: pageEvents(PAGE_ONE_TOOL, 1, PREFIX_END_MS) };
      },
    };
    renderPanel({ session, routes: [route] });
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        LOAD_MORE_EVENTS_ERROR
      )
    );
    const attempts = requests.length;
    expect(screen.getByRole("button", { name: BUTTON_NAME })).toBeEnabled();
    expect(screen.getByText(TRACE_END_OF_READ_NOTE)).toBeInTheDocument();

    route.status = 200;
    fireEvent.click(screen.getByRole("button", { name: BUTTON_NAME }));
    await waitFor(() =>
      expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeGreaterThan(0)
    );
    expect(requests).toHaveLength(attempts + 1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("hides the note without an error when the first page is empty and final", async () => {
    const session = truncatedSession();
    renderPanel({
      session,
      routes: [
        {
          method: "GET",
          path: EVENTS_PATH,
          respond: (): AgentSessionEventsPage => ({ events: [] }),
        },
      ],
    });
    await waitFor(() =>
      expect(screen.queryByText(TRACE_END_OF_READ_NOTE)).not.toBeInTheDocument()
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("asks for a page exactly once while it is in flight", async () => {
    const session = truncatedSession();
    const requests: FixtureRequestContext[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderPanel({
      session,
      routes: [
        {
          method: "GET",
          path: EVENTS_PATH,
          respond: async (context): Promise<AgentSessionEventsPage> => {
            requests.push(context);
            await gate;
            return { events: pageEvents(PAGE_ONE_TOOL, 1, PREFIX_END_MS) };
          },
        },
      ],
    });
    const button = await screen.findByRole("button", { name: LOADING_LABEL });
    fireEvent.click(button);
    release?.();
    await waitFor(() =>
      expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeGreaterThan(0)
    );
    expect(requests).toHaveLength(1);
  });

  it("refuses a producer that echoes a cursor already asked for", async () => {
    const session = truncatedSession();
    const first = firstCursorOf(session);
    const requests: FixtureRequestContext[] = [];
    renderPanel({
      session,
      routes: [
        {
          method: "GET",
          path: EVENTS_PATH,
          respond: (context): AgentSessionEventsPage => {
            requests.push(context);
            return {
              events: pageEvents(PAGE_ONE_TOOL, 1, PREFIX_END_MS),
              nextCursor: first,
            };
          },
        },
      ],
    });
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        LOAD_MORE_EVENTS_ERROR
      )
    );
    // The walk asked once; the echoed cursor was refused without a request.
    expect(requests).toHaveLength(1);

    expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeLessThanOrEqual(2);
  });

  it("prices the turns only once the last page has landed", async () => {
    const session = truncatedSession({
      tokenEventCostBuckets: [
        {
          tMs: Date.parse("2026-06-10T12:02:30.000Z"),
          costUsd: PREFIX_BUCKET_USD,
        },
      ],
    });
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderPanel({ session, routes: [twoPageRoute(session, [], gate)] });
    // The prefix's tool run continues through both pages, so its one tools
    // turn is priced from the detail's bucket and the page's together.
    const turnBadge = formatTraceCostPrecise(
      PREFIX_BUCKET_USD + PAGE_BUCKET_USD
    );
    const prefixOnlyBadge = formatTraceCostPrecise(PREFIX_BUCKET_USD);

    await waitFor(() =>
      expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeGreaterThan(0)
    );
    expect(screen.queryAllByText(prefixOnlyBadge)).toHaveLength(0);
    expect(screen.queryAllByText(turnBadge)).toHaveLength(0);

    release?.();
    await waitFor(() =>
      expect(screen.getAllByText(PAGE_TWO_TOOL).length).toBeGreaterThan(0)
    );
    expect(screen.getAllByText(turnBadge).length).toBeGreaterThan(0);
  });

  it("re-keys the walk when the prefix boundary moves, and keeps it when it does not", async () => {
    const session = truncatedSession();
    const requests: FixtureRequestContext[] = [];
    const view = renderPanel({
      session,
      routes: [twoPageRoute(session, requests)],
    });
    await waitFor(() =>
      expect(screen.getAllByText(PAGE_TWO_TOOL).length).toBeGreaterThan(0)
    );

    // A refetch that leaves the prefix where it was keeps the loaded pages.
    view.rerender(
      <AppCoreStoryProviders
        apiRoutes={[twoPageRoute(session, requests)]}
        enabledFlags={FLAGS}
      >
        <SessionTranscriptPanel
          fallbackItems={session.turnItems}
          session={{ ...session }}
        />
      </AppCoreStoryProviders>
    );
    expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeGreaterThan(0);
    expect(requests).toHaveLength(2);

    const moved = truncatedSession({
      events: [
        ...session.events,
        {
          externalEventId: "event-5",
          agentExternalId: "agent-main",
          eventType: "tool_use",
          toolName: "moved-boundary",
          createdAt: new Date(PREFIX_END_MS + 30_000).toISOString(),
        },
      ],
    });
    view.rerender(
      <AppCoreStoryProviders
        apiRoutes={[twoPageRoute(session, requests)]}
        enabledFlags={FLAGS}
      >
        <SessionTranscriptPanel
          fallbackItems={moved.turnItems}
          session={moved}
        />
      </AppCoreStoryProviders>
    );
    await waitFor(() =>
      expect(screen.queryAllByText(PAGE_ONE_TOOL)).toHaveLength(0)
    );
    expect(requests.at(-1)?.searchParams.get("cursor")).toBe(
      firstCursorOf(moved)
    );
  });

  it("publishes translators over the union: event rows by strong id, message rows by nearest time", async () => {
    const session = truncatedSession();
    let translators: TraceRowTranslators | undefined;
    renderPanel({
      session,
      routes: [twoPageRoute(session, [])],
      onTraceRowTranslatorChange: (next) => {
        translators = next;
      },
    });
    await waitFor(() =>
      expect(screen.getAllByText(PAGE_ONE_TOOL).length).toBeGreaterThan(0)
    );
    await waitFor(() => expect(translators?.hasRenderedRows).toBe(true));
    const sourceRows = (session.turnItems ?? []).flatMap((item) =>
      "_row" in item ? [item] : []
    );
    const eventRows = sourceRows.filter(
      (item) => "transcriptIdentity" in item && item.transcriptIdentity?.eventId
    );
    const promptRows = sourceRows.filter((item) => item.type === "prompt");
    expect(eventRows.length).toBeGreaterThan(0);
    expect(promptRows.length).toBeGreaterThan(0);
    for (const item of eventRows) {
      expect(translators?.toRendered(item._row)).toBe(item._row);
    }
    for (const item of promptRows) {
      expect(translators?.toRendered(item._row)).not.toBeNull();
    }
  });
});
