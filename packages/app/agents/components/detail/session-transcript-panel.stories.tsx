import { encodeSessionEventCursor } from "@repo/api/src/types/agent-session-event-cursor";
import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import type {
  TranscriptAccessResponse,
  TranscriptAvailabilitySummary,
  TranscriptFileDescriptor,
} from "@repo/api/src/types/desktop-transcripts";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import {
  createNormalizedSession,
  type NormalizedSession,
} from "@repo/lib/harness/types";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { TRACE_END_OF_READ_NOTE } from "../../../shared/lib/trace-truncation-copy";
import type { TranscriptBytesTransport } from "../../data-source/transcript-bytes-transport";
import { TranscriptBytesTransportProvider } from "../../data-source/transcript-bytes-transport";
import { agentSessionKeys } from "../../hooks/agent-session-keys";
import { TranscriptFetchError } from "../../lib/parse-transcript";
import { buildTurnItemsFromEventUnion } from "../../lib/session-event-union-turn-items";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../lib/session-transcript-href";
import {
  createAgentSessionDetailFixture,
  truncatedEventsAgentSessionDetailFixture,
} from "./agent-session-detail-fixtures";
import { SessionTranscriptPanel } from "./session-transcript-panel";
import { LOAD_MORE_EVENTS_LABEL } from "./transcript-load-more-copy";

const SESSION_ID = "session-detail-1";
const TRANSCRIPT_ROUTE = `/agent-sessions/${SESSION_ID}/transcript`;

const TRANSCRIPT_SHA = "a".repeat(64);

const TRANSCRIPT_URL = "https://transcripts.invalid/main.jsonl";

const OVERSIZED_BYTES = 40 * 1024 * 1024;

const RETRY_BUTTON_NAME = "Retry";
const LOAD_FULL_BUTTON_NAME = "Load full transcript";
const FORCE_ARCHIVE_BUTTON_NAME = "Sync this transcript anyway";

const TRANSCRIPT_PROMPT_TEXT =
  "Reconcile the reaped lanes against the watchdog";

const uploadFailedAccessSpy = fn();

const PARSED_TRANSCRIPT: NormalizedSession = createNormalizedSession({
  sessionId: SESSION_ID,
  name: "Archived cloud transcript",
  model: "claude-opus-4-8",
  startedAt: "2026-06-10T12:00:00.000Z",
  endedAt: "2026-06-10T12:04:00.000Z",
  messages: [
    {
      role: "human",
      timestamp: "2026-06-10T12:00:00.000Z",
      text: TRANSCRIPT_PROMPT_TEXT,
    },
    {
      role: "assistant",
      timestamp: "2026-06-10T12:03:00.000Z",
      text: "All 24 reaped lanes hit the 600s watchdog; none was load-related.",
      model: "claude-opus-4-8",
    },
  ],
  toolUses: [
    {
      name: "Bash",
      timestamp: "2026-06-10T12:01:00.000Z",
      input: "rg --json 'watchdog' .closedloop-ai/runs",
      output: "24 matches across 24 run directories",
    },
  ],
});

const desktopTransport: TranscriptBytesTransport = {
  supportsLocalFallback: true,
  resolveFetchUrl: () =>
    Promise.reject(
      new TranscriptFetchError(404, "No local transcript in this story.")
    ),
};

const desktopTransportDecorator: Decorator = (Story) => (
  <TranscriptBytesTransportProvider transport={desktopTransport}>
    <Story />
  </TranscriptBytesTransportProvider>
);

function transcriptSummary(
  overrides: Partial<TranscriptAvailabilitySummary> = {}
): TranscriptAvailabilitySummary {
  return {
    fileKey: MAIN_TRANSCRIPT_FILE_KEY,
    availability: TranscriptAvailability.Available,
    uploadedAt: "2026-06-10T12:20:00.000Z",
    permanentFailureReason: null,
    ...overrides,
  };
}

function transcriptDescriptor(
  overrides: Partial<TranscriptFileDescriptor> = {}
): TranscriptFileDescriptor {
  const availability =
    overrides.availability ?? TranscriptAvailability.Available;
  const isReadable =
    availability === TranscriptAvailability.Available ||
    availability === TranscriptAvailability.Stale;
  return {
    fileKey: MAIN_TRANSCRIPT_FILE_KEY,
    availability,
    url: isReadable ? TRANSCRIPT_URL : null,
    byteSize: isReadable ? 512 * 1024 : null,
    rawSha256: isReadable ? TRANSCRIPT_SHA : null,
    uploadedAt: isReadable ? "2026-06-10T12:20:00.000Z" : null,
    lastObservedAt: "2026-06-10T12:19:00.000Z",
    permanentFailureReason: null,
    ...overrides,
  };
}

function cloudSessionFixture(
  overrides: Parameters<typeof createAgentSessionDetailFixture>[0] = {}
) {
  return createAgentSessionDetailFixture({
    harness: "claude",
    model: "claude-opus-4-8",
    primaryModel: "claude-opus-4-8",
    transcripts: [transcriptSummary()],
    ...overrides,
  });
}

function accessParameters(
  files: TranscriptFileDescriptor[],
  onRequest?: () => void
) {
  const response: TranscriptAccessResponse = { sessionId: SESSION_ID, files };
  return {
    appCore: {
      queryData: [
        [
          agentSessionKeys.transcriptAccess(
            SESSION_ID,
            MAIN_TRANSCRIPT_FILE_KEY
          ),
          response,
        ] as const,
      ],
      apiRoutes: [
        {
          method: "GET",
          path: TRANSCRIPT_ROUTE,
          respond: () => {
            onRequest?.();
            return response;
          },
        },
      ],
    },
  };
}

function parsedTranscriptParameters(availability: TranscriptAvailability) {
  const base = accessParameters([transcriptDescriptor({ availability })]);
  return {
    appCore: {
      ...base.appCore,
      queryData: [
        ...base.appCore.queryData,
        [
          agentSessionKeys.transcriptFile(
            SESSION_ID,
            MAIN_TRANSCRIPT_FILE_KEY,
            TRANSCRIPT_SHA
          ),
          { kind: "parsed", session: PARSED_TRANSCRIPT },
        ] as const,
      ],
    },
  };
}

const meta = {
  title: "Surfaces v1.0/Sessions/Session Transcript Panel",
  component: SessionTranscriptPanel,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    session: cloudSessionFixture(),
  },
} satisfies Meta<typeof SessionTranscriptPanel>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: TRANSCRIPT_ROUTE,
          respond: () => new Promise<never>(() => undefined),
        },
      ],
    },
  },
  play: ({ canvasElement }) => {
    expect(canvasElement.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(canvasElement.textContent).not.toContain("No transcript");
  },
};

export const NoTranscript: Story = {
  args: { session: createAgentSessionDetailFixture({ harness: "claude" }) },
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvasElement.textContent).toContain("No transcript");
    expect(canvasElement.querySelector('[aria-busy="true"]')).toBeNull();
    expect(
      canvas.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).toBeNull();
  },
};

export const UploadPending: Story = {
  parameters: accessParameters([
    transcriptDescriptor({
      availability: TranscriptAvailability.UploadPending,
    }),
  ]),
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvasElement.textContent).toContain("Transcript still syncing");
    expect(
      canvas.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).toBeNull();
  },
};

export const UploadFailed: Story = {
  parameters: accessParameters(
    [
      transcriptDescriptor({
        availability: TranscriptAvailability.UploadFailed,
      }),
    ],
    uploadFailedAccessSpy
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvasElement.textContent).toContain("Transcript upload failed");

    const before = uploadFailedAccessSpy.mock.calls.length;
    await userEvent.click(
      canvas.getByRole("button", { name: RETRY_BUTTON_NAME })
    );
    await waitFor(() =>
      expect(uploadFailedAccessSpy.mock.calls.length).toBeGreaterThan(before)
    );
  },
};

export const PermanentlyUnavailable: Story = {
  parameters: accessParameters([
    transcriptDescriptor({
      availability: TranscriptAvailability.PermanentlyUnavailable,
      permanentFailureReason: TranscriptSkipReason.TooLarge,
    }),
  ]),
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvasElement.textContent).toContain("Transcript not archived");
    expect(canvasElement.textContent).toContain("archive size limit");
    expect(
      canvas.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).toBeNull();
    expect(
      canvas.queryByRole("button", { name: FORCE_ARCHIVE_BUTTON_NAME })
    ).toBeNull();
  },
};

export const PermanentlyUnavailableRecoverable: Story = {
  parameters: accessParameters([
    transcriptDescriptor({
      availability: TranscriptAvailability.PermanentlyUnavailable,
      permanentFailureReason:
        TranscriptSkipReason.MaterializedSourceUnavailable,
    }),
  ]),
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain("Transcript still syncing");
    expect(canvasElement.textContent).not.toContain("Transcript not archived");
  },
};

export const NeverSynced: Story = {
  parameters: accessParameters([
    transcriptDescriptor({ availability: TranscriptAvailability.Missing }),
  ]),
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain("No Claude transcript");
  },
};

export const NeverExpectedBySyncLevel: Story = {
  args: { transcriptNeverExpected: true },
  parameters: accessParameters([
    transcriptDescriptor({ availability: TranscriptAvailability.Missing }),
  ]),
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain(
      "Transcript stays on this machine"
    );
    expect(canvasElement.textContent).not.toContain("No Claude transcript");
  },
};

export const UnsupportedHarness: Story = {
  args: { session: cloudSessionFixture({ harness: "cursor" }) },
  parameters: accessParameters([transcriptDescriptor()]),
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain(
      "Transcript rendering unavailable"
    );
    expect(canvasElement.textContent).toContain("cursor");
  },
};

export const FetchFailed: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          method: "GET",
          path: TRANSCRIPT_ROUTE,
          respond: () => ({}),
          status: 500,
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("button", { name: RETRY_BUTTON_NAME });
    expect(canvasElement.textContent).toContain("Couldn't load transcript");
    expect(canvasElement.textContent).not.toContain("couldn't be parsed");
  },
};

export const OversizedGate: Story = {
  parameters: accessParameters([
    transcriptDescriptor({ byteSize: OVERSIZED_BYTES }),
  ]),
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvasElement.textContent).toContain("40 MB");
    expect(
      canvas.getByRole("button", { name: LOAD_FULL_BUTTON_NAME })
    ).toBeVisible();
  },
};

export const LoadedTranscript: Story = {
  args: { session: cloudSessionFixture({ eventsTruncated: true }) },
  parameters: parsedTranscriptParameters(TranscriptAvailability.Available),
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain(TRANSCRIPT_PROMPT_TEXT);
    expect(canvasElement.textContent).not.toContain(TRACE_END_OF_READ_NOTE);
    expect(canvasElement.querySelector('[aria-busy="true"]')).toBeNull();
  },
};

export const StaleTranscript: Story = {
  parameters: parsedTranscriptParameters(TranscriptAvailability.Stale),
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvas.getByRole("alert").textContent).toContain(
      "newer local activity has not synced yet"
    );
    expect(canvasElement.textContent).toContain(TRANSCRIPT_PROMPT_TEXT);
  },
};

export const LocalProjectionTruncated: Story = {
  args: {
    session: truncatedEventsAgentSessionDetailFixture,
    fallbackItems: truncatedEventsAgentSessionDetailFixture.turnItems,
  },
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain(TRACE_END_OF_READ_NOTE);
    expect(canvasElement.querySelector(".st-msg")).not.toBeNull();
  },
};

export const DesktopLocalCopy: Story = {
  args: {
    session: cloudSessionFixture({
      transcripts: [
        transcriptSummary({
          availability: TranscriptAvailability.UploadPending,
        }),
      ],
    }),
    fallbackItems: truncatedEventsAgentSessionDetailFixture.turnItems,
  },
  decorators: [desktopTransportDecorator],
  parameters: accessParameters([]),
  play: ({ canvasElement }) => {
    expect(canvasElement.textContent).toContain(
      "showing the last recorded trace"
    );
    expect(canvasElement.querySelector(".st-msg")).not.toBeNull();
  },
};

const LOADED_PAGE_TOOL = "loaded-page-tool";

const truncatedProjectorSession = (() => {
  const base = {
    ...truncatedEventsAgentSessionDetailFixture,
    metadata: {
      messages: [
        {
          role: "human",
          timestamp: "2026-06-10T12:01:00.000Z",
          text: "Please inspect the shared session detail screen.",
        },
      ],
    },
  };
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
})();

function loadMorePageRoute() {
  const last = truncatedEventsAgentSessionDetailFixture.events.at(-1);
  const firstCursor = last
    ? encodeSessionEventCursor({
        createdAt: last.createdAt,
        externalEventId: last.externalEventId,
      })
    : null;
  const pageOneAt = Date.parse(last?.createdAt ?? "2026-06-10T12:17:00.000Z");
  const pageOne: AgentSessionEventsPage = {
    events: [
      {
        externalEventId: "loaded-1",
        agentExternalId: "agent-main",
        eventType: "tool_use",
        toolName: LOADED_PAGE_TOOL,
        createdAt: new Date(pageOneAt + 60_000).toISOString(),
      },
    ],
    nextCursor: "page-two",
  };
  const pageTwo: AgentSessionEventsPage = { events: [] };
  return {
    method: "GET",
    path: `/agent-sessions/${truncatedEventsAgentSessionDetailFixture.id}/events`,
    respond: ({ searchParams }: { searchParams: URLSearchParams }) =>
      searchParams.get("cursor") === firstCursor ? pageOne : pageTwo,
  };
}

/**
 * ISS-9857: the same truncated projection as {@link LocalProjectionTruncated},
 * with the flag on and a source that can page. ISS-14591: the panel walks both
 * pages with no click; once the last lands the rows are the whole stream, so
 * the end-of-read note and the control go.
 */
export const TruncatedWithLoadMore: Story = {
  args: {
    session: truncatedProjectorSession,
    fallbackItems: truncatedProjectorSession.turnItems,
  },
  parameters: {
    appCore: {
      apiRoutes: [loadMorePageRoute()],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvasElement.textContent).toContain(LOADED_PAGE_TOOL)
    );
    await waitFor(() =>
      expect(canvasElement.textContent).not.toContain(TRACE_END_OF_READ_NOTE)
    );
    expect(
      canvas.queryByRole("button", { name: LOAD_MORE_EVENTS_LABEL })
    ).toBeNull();
  },
};
