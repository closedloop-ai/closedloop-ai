import type {
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import {
  TranscriptAvailability,
  type TranscriptFileDescriptor,
} from "@repo/api/src/types/desktop-transcripts";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../../shared/storybook/fixture-fetch";
import {
  type TranscriptBytesTransport,
  TranscriptBytesTransportProvider,
} from "../../../data-source/transcript-bytes-transport";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  SessionTranscriptPanel,
  TRANSCRIPT_RETRY_LABEL,
} from "../session-transcript-panel";

const SESSION_ID = "session-transcript-missing-1";
const NOT_SYNCED_TITLE = "Transcript still syncing";
const NOT_SYNCED_NOTICE =
  /No Claude transcript from this session has synced yet/i;
const NO_TRANSCRIPT_NOTICE = /No transcript is available/i;
const GENERIC_LOAD_ERROR_TITLE = "Couldn't load transcript";
const TITLE_CASED_CLAUDE_NOTICE = /No Claude transcript from this session/i;

function missingDescriptor(): TranscriptFileDescriptor {
  return {
    fileKey: "main",
    availability: TranscriptAvailability.Missing,
    url: null,
    byteSize: null,
    rawSha256: null,
    uploadedAt: null,
    lastObservedAt: null,
    permanentFailureReason: null,
  };
}

function transcriptFilesRoute(
  files: readonly TranscriptFileDescriptor[]
): FixtureRoute {
  return {
    method: "GET",
    path: `/agent-sessions/${SESSION_ID}/transcript`,
    respond: () => ({ sessionId: SESSION_ID, files }),
  };
}

function dbPrompt(text: string): TurnItem {
  return {
    type: "prompt",
    _row: 0,
    t: "2026-07-09T11:00:00.000Z",
    tMs: Date.parse("2026-07-09T11:00:00.000Z"),
    cum: 0,
    actor: { name: null, sessionId: SESSION_ID, human: "Ada", color: "#000" },
    text,
  };
}

function session(harness = "claude"): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness,
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Missing,
        uploadedAt: null,
        permanentFailureReason: null,
      },
    ],
  });
}

function stubBytes(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL | Request) =>
      Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
    )
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SessionTranscriptPanel — missing transcript (FEA-3634)", () => {
  it("names the not-yet-synced harness lane instead of the generic empty state", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptFilesRoute([missingDescriptor()])]}
      >
        <SessionTranscriptPanel
          fallbackItems={[dbPrompt("db fallback prompt")]}
          session={session()}
        />
      </AppCoreStoryProviders>
    );

    expect(await screen.findByText(NOT_SYNCED_TITLE)).toBeInTheDocument();
    expect(screen.getByText(NOT_SYNCED_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(NO_TRANSCRIPT_NOTICE)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: isRetryButtonName })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("db fallback prompt")).not.toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("shows the unsupported-harness state for the 'unknown' sentinel rather than the syncing state", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptFilesRoute([missingDescriptor()])]}
      >
        <SessionTranscriptPanel session={session("unknown")} />
      </AppCoreStoryProviders>
    );

    expect(
      await screen.findByText("Transcript rendering unavailable")
    ).toBeInTheDocument();
    expect(screen.queryByText(NOT_SYNCED_TITLE)).toBeNull();
  });

  it("wins over the generic error when a desktop local fallback fails on a missing file", async () => {
    const resolveFetchUrl = vi.fn(() =>
      Promise.reject(new Error("no local copy available"))
    );
    const failingLocalTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl,
    };
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptFilesRoute([missingDescriptor()])]}
      >
        <TranscriptBytesTransportProvider transport={failingLocalTransport}>
          <SessionTranscriptPanel session={session()} />
        </TranscriptBytesTransportProvider>
      </AppCoreStoryProviders>
    );

    expect(await screen.findByText(NOT_SYNCED_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(GENERIC_LOAD_ERROR_TITLE)).toBeNull();
    expect(
      screen.queryByRole("button", { name: isRetryButtonName })
    ).not.toBeInTheDocument();
    expect(resolveFetchUrl).toHaveBeenCalled();
  });

  it("still renders the desktop-local projected trace ahead of the missing state", async () => {
    const failingLocalTransport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: () =>
        Promise.reject(new Error("no local copy available")),
    };
    render(
      <AppCoreStoryProviders apiRoutes={[transcriptFilesRoute([])]}>
        <TranscriptBytesTransportProvider transport={failingLocalTransport}>
          <SessionTranscriptPanel
            fallbackItems={[dbPrompt("local projected prompt")]}
            session={session()}
          />
        </TranscriptBytesTransportProvider>
      </AppCoreStoryProviders>
    );

    expect(
      await screen.findByText("local projected prompt")
    ).toBeInTheDocument();
    expect(screen.queryByText(NOT_SYNCED_TITLE)).toBeNull();
  });

  it("keeps the projected main trace when the summary describes only sidechains", async () => {
    stubBytes();
    const sidechainOnly = createAgentSessionDetailFixture({
      id: SESSION_ID,
      harness: "claude",
      transcripts: [
        {
          fileKey: "subagent:agent-1",
          availability: TranscriptAvailability.Available,
          uploadedAt: null,
          permanentFailureReason: null,
        },
      ],
    });
    render(
      <AppCoreStoryProviders apiRoutes={[transcriptFilesRoute([])]}>
        <SessionTranscriptPanel
          fallbackItems={[dbPrompt("local projected prompt")]}
          session={sidechainOnly}
        />
      </AppCoreStoryProviders>
    );

    expect(
      await screen.findByText("local projected prompt")
    ).toBeInTheDocument();
    expect(screen.queryByText(NO_TRANSCRIPT_NOTICE)).toBeNull();
  });

  it("still shows the generic empty state when the session has no transcript descriptor at all", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders apiRoutes={[transcriptFilesRoute([])]}>
        <SessionTranscriptPanel session={session()} />
      </AppCoreStoryProviders>
    );

    expect(await screen.findByText(NO_TRANSCRIPT_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(NOT_SYNCED_TITLE)).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("shows the unsupported-harness state instead of 'still syncing' for an unsupported harness with missing availability", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptFilesRoute([missingDescriptor()])]}
      >
        <SessionTranscriptPanel session={session("cursor")} />
      </AppCoreStoryProviders>
    );

    expect(
      await screen.findByText("Transcript rendering unavailable")
    ).toBeInTheDocument();
    expect(screen.queryByText(NOT_SYNCED_TITLE)).toBeNull();
  });

  it("title-cases the harness name in the description", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptFilesRoute([missingDescriptor()])]}
      >
        <SessionTranscriptPanel session={session("claude")} />
      </AppCoreStoryProviders>
    );

    expect(await screen.findByText(NOT_SYNCED_TITLE)).toBeInTheDocument();
    expect(screen.getByText(TITLE_CASED_CLAUDE_NOTICE)).toBeInTheDocument();
  });
});

function isRetryButtonName(name: string): boolean {
  return name.toLowerCase().includes(TRANSCRIPT_RETRY_LABEL.toLowerCase());
}
