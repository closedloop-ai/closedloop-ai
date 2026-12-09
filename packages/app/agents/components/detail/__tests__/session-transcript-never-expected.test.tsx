import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  TranscriptAvailability,
  type TranscriptFileDescriptor,
} from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../../shared/storybook/fixture-fetch";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { SessionTranscriptPanel } from "../session-transcript-panel";

const SESSION_ID = "session-transcript-never-expected-1";
const NEVER_EXPECTED_TITLE = "Transcript stays on this machine";
const NEVER_EXPECTED_REASON = /data sync level, not a stalled upload/i;
const PENDING_TITLE = "Transcript still syncing";
const PENDING_NOTICE = /once the source machine uploads it/i;
const FLAGS = [] as const;
const SYNC_ROW_LABEL = "Sync";
const SYNCING_ROW_VALUE = /^Syncing(\s|$|\s·)/;
const NO_TRANSCRIPT_ROW_VALUE = /^No transcript(\s|$|\s·)/;
const SYNCED_ROW_VALUE = /^Synced(\s|$|\s·)/;
const UPLOADED_AT = "2026-08-01T00:00:00.000Z";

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

function transcriptRoute(): FixtureRoute {
  return {
    method: "GET",
    path: `/agent-sessions/${SESSION_ID}/transcript`,
    respond: () => ({ sessionId: SESSION_ID, files: [missingDescriptor()] }),
  };
}

function syncingSession(): AgentSessionDetail {
  return {
    ...session(),
    transcriptDisposition: TranscriptDisposition.Syncing,
  };
}

function archivedDescriptor(): TranscriptFileDescriptor {
  return {
    fileKey: "main",
    availability: TranscriptAvailability.Available,
    url: null,
    byteSize: null,
    rawSha256: null,
    uploadedAt: UPLOADED_AT,
    lastObservedAt: null,
    permanentFailureReason: null,
  };
}

function archivedTranscriptRoute(): FixtureRoute {
  return {
    method: "GET",
    path: `/agent-sessions/${SESSION_ID}/transcript`,
    respond: () => ({ sessionId: SESSION_ID, files: [archivedDescriptor()] }),
  };
}

function previouslySyncedSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    transcriptDisposition: TranscriptDisposition.Synced,
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: UPLOADED_AT,
        permanentFailureReason: null,
      },
    ],
  });
}

function session(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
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

function getSyncRow(label: HTMLElement): HTMLElement {
  const row = label.parentElement;
  if (!row) {
    throw new Error("Sync row label is not inside a property row");
  }
  return row;
}

function stubBytes(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string | URL | Request) =>
      Promise.reject(new Error(`Unexpected fetch: ${String(url)}`))
    )
  );
}

function renderPanel(input: {
  transcriptNeverExpected?: boolean;
  enabledFlags?: readonly string[];
}) {
  stubBytes();
  return render(
    <AppCoreStoryProviders
      apiRoutes={[transcriptRoute()]}
      enabledFlags={input.enabledFlags}
    >
      <SessionTranscriptPanel
        session={session()}
        transcriptNeverExpected={input.transcriptNeverExpected}
      />
    </AppCoreStoryProviders>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SessionTranscriptPanel — never-expected vs not-yet-arrived", () => {
  it("states the settled absence, in text, when the surface reports the transcript is never expected", async () => {
    renderPanel({ enabledFlags: FLAGS, transcriptNeverExpected: true });

    expect(await screen.findByText(NEVER_EXPECTED_TITLE)).toBeInTheDocument();
    expect(screen.getByText(NEVER_EXPECTED_REASON)).toBeInTheDocument();
    expect(screen.queryByText(PENDING_TITLE)).toBeNull();
    expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
  });

  it("keeps the not-yet-arrived wording for a machine whose level does carry transcripts", async () => {
    renderPanel({ enabledFlags: FLAGS, transcriptNeverExpected: false });

    expect(await screen.findByText(PENDING_TITLE)).toBeInTheDocument();
    expect(screen.getByText(PENDING_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_EXPECTED_TITLE)).toBeNull();
  });

  it("keeps the not-yet-arrived wording when the surface cannot answer at all", async () => {
    renderPanel({ enabledFlags: FLAGS });

    expect(await screen.findByText(PENDING_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_EXPECTED_TITLE)).toBeNull();
  });
});

describe("AgentSessionShellView — the Sync row agrees with the panel", () => {
  it("stops the Properties Sync row saying Syncing beside a panel saying it is not coming", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptRoute()]}
        enabledFlags={FLAGS}
      >
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={syncingSession()}
          transcriptNeverExpected={true}
        />
      </AppCoreStoryProviders>
    );

    await screen.findByText(NEVER_EXPECTED_TITLE);
    await userEvent.click(screen.getByRole("tab", { name: "Details" }));

    expect(await screen.findByText(SYNC_ROW_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(SYNCING_ROW_VALUE)).toBeNull();
    expect(screen.getByText(NO_TRANSCRIPT_ROW_VALUE)).toBeInTheDocument();
  });

  it("keeps a historically-synced session's real disposition when the tier changed AFTER it uploaded", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[archivedTranscriptRoute()]}
        enabledFlags={FLAGS}
      >
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={previouslySyncedSession()}
          transcriptNeverExpected={true}
        />
      </AppCoreStoryProviders>
    );

    await userEvent.click(screen.getByRole("tab", { name: "Details" }));

    const syncRow = within(getSyncRow(await screen.findByText(SYNC_ROW_LABEL)));
    expect(syncRow.getByText(SYNCED_ROW_VALUE)).toBeInTheDocument();
    expect(syncRow.queryByText(NO_TRANSCRIPT_ROW_VALUE)).toBeNull();
    expect(screen.queryByText(NEVER_EXPECTED_TITLE)).toBeNull();
  });

  it("leaves the Sync row alone when the transcript really is still on its way", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptRoute()]}
        enabledFlags={FLAGS}
      >
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={syncingSession()}
          transcriptNeverExpected={false}
        />
      </AppCoreStoryProviders>
    );

    await screen.findByText(PENDING_TITLE);
    await userEvent.click(screen.getByRole("tab", { name: "Details" }));

    expect(await screen.findByText(SYNC_ROW_LABEL)).toBeInTheDocument();
    expect(screen.getByText(SYNCING_ROW_VALUE)).toBeInTheDocument();
    expect(screen.queryByText(NO_TRANSCRIPT_ROW_VALUE)).toBeNull();
  });
});

describe("AgentSessionShellView — never-expected verdict reaches the panel", () => {
  it("forwards the shell's verdict through the composed view the shells actually mount", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptRoute()]}
        enabledFlags={FLAGS}
      >
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session()}
          transcriptNeverExpected={true}
        />
      </AppCoreStoryProviders>
    );

    expect(await screen.findByText(NEVER_EXPECTED_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(PENDING_TITLE)).toBeNull();
  });

  it("renders the pending state through the same composite when the shell says otherwise", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptRoute()]}
        enabledFlags={FLAGS}
      >
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session()}
          transcriptNeverExpected={false}
        />
      </AppCoreStoryProviders>
    );

    expect(await screen.findByText(PENDING_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_EXPECTED_TITLE)).toBeNull();
  });
});
