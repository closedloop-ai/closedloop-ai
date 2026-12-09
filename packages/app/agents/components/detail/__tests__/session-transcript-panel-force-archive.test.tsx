import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { TranscriptFileDescriptor } from "@repo/api/src/types/desktop-transcripts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
import { TranscriptForceArchiveAction } from "../transcript-force-archive-action";

const SESSION_ID = "session-transcript-1";
const SIGNED_URL = "https://s3.invalid/session/main.jsonl";
const FORCE_ARCHIVE_BUTTON_NAME = /sync this transcript anyway/i;
const FORCE_ARCHIVE_FAILED_NOTICE = /syncing this transcript failed/i;
const FORCE_ARCHIVE_PERMANENT_NOTICE = /transcript can’t be synced/i;
const FORCE_ARCHIVE_IN_PROGRESS_NOTICE = /sync started/i;
const NOT_ARCHIVED_TITLE = "Transcript not archived";
const RETRIES_EXHAUSTED_NOTICE =
  /couldn’t be uploaded after repeated attempts.*may still be on the machine/i;
const LOAD_FULL_TRANSCRIPT_NAME = /load full transcript/i;
const TRANSCRIPT_BODY = `${JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/home/me/project",
  message: { role: "user", content: "cloud hello" },
})}\n${JSON.stringify({
  type: "assistant",
  timestamp: "2026-07-09T12:00:01.000Z",
  message: {
    role: "assistant",
    model: "claude-opus-4",
    content: [{ type: "text", text: "cloud reply" }],
    usage: { input_tokens: 10, output_tokens: 5 },
  },
})}\n`;

function descriptor(
  overrides: Partial<TranscriptFileDescriptor> = {}
): TranscriptFileDescriptor {
  return {
    fileKey: "main",
    availability: "available",
    url: SIGNED_URL,
    byteSize: TRANSCRIPT_BODY.length,
    rawSha256: "b".repeat(64),
    uploadedAt: "2026-07-09T12:05:00.000Z",
    lastObservedAt: "2026-07-09T12:05:00.000Z",
    permanentFailureReason: null,
    ...overrides,
  };
}

function tooLargeDescriptor(): TranscriptFileDescriptor {
  return descriptor({
    availability: "permanentlyUnavailable",
    url: null,
    byteSize: null,
    rawSha256: null,
    uploadedAt: null,
    permanentFailureReason: "too_large",
  });
}

function session(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    transcripts: [
      {
        fileKey: "main",
        availability: "available",
        uploadedAt: "2026-07-09T12:05:00.000Z",
        permanentFailureReason: null,
      },
    ],
  });
}

function stubBytes(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL | Request) =>
      String(url) === SIGNED_URL
        ? Promise.resolve(new Response(TRANSCRIPT_BODY, { status: 200 }))
        : Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
    )
  );
}

function desktopTransport(
  force: NonNullable<TranscriptBytesTransport["forceArchiveOversized"]>
): TranscriptBytesTransport {
  return {
    supportsLocalFallback: false,
    resolveFetchUrl: ({ file }) =>
      file.url
        ? Promise.resolve({ kind: "ready", url: file.url, source: "cloud" })
        : Promise.reject(new Error("not readable")),
    forceArchiveOversized: force,
  };
}

function productionDesktopTransport(
  force: NonNullable<TranscriptBytesTransport["forceArchiveOversized"]>
): TranscriptBytesTransport {
  return {
    supportsLocalFallback: true,
    resolveFetchUrl: ({ file }) =>
      file.url
        ? Promise.resolve({ kind: "ready", url: file.url, source: "cloud" })
        : Promise.reject(new Error("not readable")),
    forceArchiveOversized: force,
  };
}

function renderWithTransport(
  transport: TranscriptBytesTransport,
  route: FixtureRoute
) {
  return render(
    <AppCoreStoryProviders apiRoutes={[route]}>
      <TranscriptBytesTransportProvider transport={transport}>
        <SessionTranscriptPanel session={session()} />
      </TranscriptBytesTransportProvider>
    </AppCoreStoryProviders>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SessionTranscriptPanel force-archive (FEA-3489)", () => {
  it("desktop offers an ENABLED force-archive action that uploads and refetches on success", async () => {
    stubBytes();
    let available = false;
    const descriptorRoute: FixtureRoute = {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () =>
        available
          ? { sessionId: SESSION_ID, files: [descriptor()] }
          : { sessionId: SESSION_ID, files: [tooLargeDescriptor()] },
    };
    const forceCalls: Array<{ externalSessionId: string; fileKey: string }> =
      [];
    const transport = desktopTransport((input) => {
      forceCalls.push(input);
      available = true;
      return Promise.resolve({ kind: "uploaded", caughtUp: true });
    });
    renderWithTransport(transport, descriptorRoute);

    expect(await screen.findByText(NOT_ARCHIVED_TITLE)).toBeInTheDocument();
    const forceButton = screen.getByRole("button", {
      name: FORCE_ARCHIVE_BUTTON_NAME,
    });
    expect(forceButton).toBeEnabled();

    fireEvent.click(forceButton);

    await waitFor(() =>
      expect(forceCalls).toEqual([
        { externalSessionId: "ext-session-1", fileKey: "main" },
      ])
    );
    expect(await screen.findByText("cloud hello")).toBeInTheDocument();
  });

  it("a failed force-archive surfaces a retryable error and keeps the terminal state", async () => {
    stubBytes();
    const transport = desktopTransport(() =>
      Promise.resolve({ kind: "failed", reason: "network reset" })
    );
    renderWithTransport(transport, {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () => ({ sessionId: SESSION_ID, files: [tooLargeDescriptor()] }),
    });

    const forceButton = await screen.findByRole("button", {
      name: FORCE_ARCHIVE_BUTTON_NAME,
    });
    fireEvent.click(forceButton);

    expect(
      await screen.findByText(FORCE_ARCHIVE_FAILED_NOTICE)
    ).toBeInTheDocument();
    expect(screen.getByText(NOT_ARCHIVED_TITLE)).toBeInTheDocument();
  });

  it("the PRODUCTION desktop transport (supportsLocalFallback: true) still reaches the ENABLED force action", async () => {
    stubBytes();
    const forceCalls: Array<{ externalSessionId: string; fileKey: string }> =
      [];
    const transport = productionDesktopTransport((input) => {
      forceCalls.push(input);
      return Promise.resolve({ kind: "uploaded", caughtUp: true });
    });
    renderWithTransport(transport, {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () => ({ sessionId: SESSION_ID, files: [tooLargeDescriptor()] }),
    });

    expect(await screen.findByText(NOT_ARCHIVED_TITLE)).toBeInTheDocument();
    const forceButton = await screen.findByRole("button", {
      name: FORCE_ARCHIVE_BUTTON_NAME,
    });
    expect(forceButton).toBeEnabled();
    fireEvent.click(forceButton);
    await waitFor(() =>
      expect(forceCalls).toEqual([
        { externalSessionId: "ext-session-1", fileKey: "main" },
      ])
    );
  });

  it("the terminal force action wins over the local oversized 'Load full transcript' gate", async () => {
    stubBytes();
    const forceCalls: Array<{ externalSessionId: string; fileKey: string }> =
      [];
    const transport: TranscriptBytesTransport = {
      supportsLocalFallback: true,
      resolveFetchUrl: () =>
        Promise.resolve({
          kind: "oversized",
          byteSize: 3 * 1024 * 1024 * 1024,
          source: "local",
        }),
      forceArchiveOversized: (input) => {
        forceCalls.push(input);
        return Promise.resolve({ kind: "uploaded", caughtUp: true });
      },
    };
    renderWithTransport(transport, {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () => ({ sessionId: SESSION_ID, files: [tooLargeDescriptor()] }),
    });

    expect(await screen.findByText(NOT_ARCHIVED_TITLE)).toBeInTheDocument();
    const forceButton = await screen.findByRole("button", {
      name: FORCE_ARCHIVE_BUTTON_NAME,
    });
    expect(
      screen.queryByRole("button", { name: LOAD_FULL_TRANSCRIPT_NAME })
    ).not.toBeInTheDocument();

    fireEvent.click(forceButton);
    await waitFor(() =>
      expect(forceCalls).toEqual([
        { externalSessionId: "ext-session-1", fileKey: "main" },
      ])
    );
  });

  it("a permanent result renders terminal copy with no retry invitation", async () => {
    stubBytes();
    const transport = desktopTransport(() =>
      Promise.resolve({ kind: "permanent", reason: "source gone" })
    );
    renderWithTransport(transport, {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () => ({ sessionId: SESSION_ID, files: [tooLargeDescriptor()] }),
    });

    const forceButton = await screen.findByRole("button", {
      name: FORCE_ARCHIVE_BUTTON_NAME,
    });
    fireEvent.click(forceButton);

    expect(
      await screen.findByText(FORCE_ARCHIVE_PERMANENT_NOTICE)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(FORCE_ARCHIVE_FAILED_NOTICE)
    ).not.toBeInTheDocument();
  });

  it("an in-progress (not-caught-up) upload reports that the sync started", async () => {
    stubBytes();
    const transport = desktopTransport(() =>
      Promise.resolve({ kind: "uploaded", caughtUp: false })
    );
    renderWithTransport(transport, {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () => ({ sessionId: SESSION_ID, files: [tooLargeDescriptor()] }),
    });

    const forceButton = await screen.findByRole("button", {
      name: FORCE_ARCHIVE_BUTTON_NAME,
    });
    fireEvent.click(forceButton);

    expect(
      await screen.findByText(FORCE_ARCHIVE_IN_PROGRESS_NOTICE)
    ).toBeInTheDocument();
    expect(screen.getByText(NOT_ARCHIVED_TITLE)).toBeInTheDocument();
  });

  it("shows the retries_exhausted terminal copy and never offers force-archive for it (ISS-4621)", async () => {
    stubBytes();
    const forceCalls: unknown[] = [];
    const route: FixtureRoute = {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () => ({
        sessionId: SESSION_ID,
        files: [
          descriptor({
            availability: "permanentlyUnavailable",
            url: null,
            byteSize: null,
            rawSha256: null,
            uploadedAt: null,
            permanentFailureReason: "retries_exhausted",
          }),
        ],
      }),
    };
    renderWithTransport(
      desktopTransport((input) => {
        forceCalls.push(input);
        return Promise.resolve({ kind: "uploaded", caughtUp: true });
      }),
      route
    );

    expect(await screen.findByText(NOT_ARCHIVED_TITLE)).toBeInTheDocument();
    expect(screen.getByText(RETRIES_EXHAUSTED_NOTICE)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: FORCE_ARCHIVE_BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(forceCalls.length, "force-archive must never fire").toBe(0);
  });

  it("resets a settled result when the transcript identity changes (no stale carry-over)", async () => {
    stubBytes();
    const transport = desktopTransport(() =>
      Promise.resolve({ kind: "failed", reason: "network reset" })
    );
    const renderAction = (externalSessionId: string) => (
      <AppCoreStoryProviders>
        <TranscriptBytesTransportProvider transport={transport}>
          <TranscriptForceArchiveAction
            externalSessionId={externalSessionId}
            fileKey="main"
            key={`${externalSessionId}:main`}
            onArchived={() => undefined}
          />
        </TranscriptBytesTransportProvider>
      </AppCoreStoryProviders>
    );
    const view = render(renderAction("ext-session-1"));

    fireEvent.click(
      await screen.findByRole("button", { name: FORCE_ARCHIVE_BUTTON_NAME })
    );
    expect(
      await screen.findByText(FORCE_ARCHIVE_FAILED_NOTICE)
    ).toBeInTheDocument();

    view.rerender(renderAction("ext-session-2"));
    await waitFor(() =>
      expect(
        screen.queryByText(FORCE_ARCHIVE_FAILED_NOTICE)
      ).not.toBeInTheDocument()
    );
  });
});

const STILL_SYNCING_TITLE = "Transcript still syncing";
const MATERIALIZED_UNAVAILABLE_NOTICE =
  /source wasn.t ready when it was last archived/i;

function materializedUnavailableDescriptor(): TranscriptFileDescriptor {
  return descriptor({
    availability: "permanentlyUnavailable",
    url: null,
    byteSize: null,
    rawSha256: null,
    uploadedAt: null,
    permanentFailureReason: "materialized_source_unavailable",
  });
}

function webTransport(): TranscriptBytesTransport {
  return {
    supportsLocalFallback: false,
    resolveFetchUrl: ({ file }) =>
      file.url
        ? Promise.resolve({ kind: "ready", url: file.url, source: "cloud" })
        : Promise.reject(new Error("not readable")),
  };
}

describe("SessionTranscriptPanel materialized-source-unavailable (ISS-4695 item 3)", () => {
  it("renders the RECOVERABLE 'still syncing' headline, not the dead-end 'not archived'", async () => {
    stubBytes();
    renderWithTransport(webTransport(), {
      method: "GET",
      path: `/agent-sessions/${SESSION_ID}/transcript`,
      respond: () => ({
        sessionId: SESSION_ID,
        files: [materializedUnavailableDescriptor()],
      }),
    });

    expect(await screen.findByText(STILL_SYNCING_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NOT_ARCHIVED_TITLE)).not.toBeInTheDocument();
    expect(
      screen.getByText(MATERIALIZED_UNAVAILABLE_NOTICE)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: isRetryButtonName })
    ).not.toBeInTheDocument();
  });
});

function isRetryButtonName(name: string): boolean {
  return name.toLowerCase().includes(TRANSCRIPT_RETRY_LABEL.toLowerCase());
}
