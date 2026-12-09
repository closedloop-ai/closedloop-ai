import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  TranscriptAvailability,
  type TranscriptFileDescriptor,
} from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../../shared/storybook/fixture-fetch";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const SESSION_ID = "session-transcript-never-expected-web-1";
const NEVER_EXPECTED_TITLE = "Transcript stays on this machine";
const NEVER_EXPECTED_REASON = /data sync level, not a stalled upload/i;
const REMEDY_NAMES_SOURCE_MACHINE = /source machine's data sync level/i;
const REMEDY_ADDRESSES_THE_READER =
  /your data sync level|still on this machine/i;
const PENDING_TITLE = "Transcript still syncing";
const PENDING_NOTICE = /once the source machine uploads it/i;
const FLAGS = [] as const;
const SYNC_ROW_LABEL = "Sync";
const NO_TRANSCRIPT_ROW_VALUE = /^No transcript(\s|$|\s·)/;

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

function session(dataSyncLevel?: DataSyncLevel): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    ...(dataSyncLevel === undefined ? {} : { dataSyncLevel }),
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

function renderWeb(input: {
  dataSyncLevel?: DataSyncLevel;
  enabledFlags?: readonly string[];
}) {
  stubBytes();
  return render(
    <AppCoreStoryProviders
      apiRoutes={[transcriptRoute()]}
      enabledFlags={input.enabledFlags}
    >
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session(input.dataSyncLevel)}
      />
    </AppCoreStoryProviders>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web session detail — a transcript that was never queued", () => {
  it("states the settled absence, in text, for a metadata-level machine", async () => {
    renderWeb({ dataSyncLevel: DataSyncLevel.Metadata, enabledFlags: FLAGS });

    expect(await screen.findByText(NEVER_EXPECTED_TITLE)).toBeInTheDocument();
    expect(screen.getByText(NEVER_EXPECTED_REASON)).toBeInTheDocument();
    expect(screen.queryByText(PENDING_TITLE)).toBeNull();
    expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
  });

  it("points the remedy at the source machine, not at the web reader", async () => {
    renderWeb({ dataSyncLevel: DataSyncLevel.Metadata, enabledFlags: FLAGS });

    expect(
      await screen.findByText(REMEDY_NAMES_SOURCE_MACHINE)
    ).toBeInTheDocument();
    expect(screen.queryByText(REMEDY_ADDRESSES_THE_READER)).toBeNull();
  });

  it("keeps the not-yet-arrived wording for a full-level machine mid-upload", async () => {
    renderWeb({ dataSyncLevel: DataSyncLevel.Full, enabledFlags: FLAGS });

    expect(await screen.findByText(PENDING_TITLE)).toBeInTheDocument();
    expect(screen.getByText(PENDING_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_EXPECTED_TITLE)).toBeNull();
  });

  it("keeps the not-yet-arrived wording when the server reports no level at all", async () => {
    renderWeb({ enabledFlags: FLAGS });

    expect(await screen.findByText(PENDING_TITLE)).toBeInTheDocument();
    expect(screen.getByText(PENDING_NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(NEVER_EXPECTED_TITLE)).toBeNull();
  });
});

describe("web session detail — the Sync row never outranks the transcript", () => {
  it("does not say No transcript over a transcript that actually arrived", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptRoute()]}
        enabledFlags={FLAGS}
      >
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={{
            ...session(DataSyncLevel.Metadata),
            transcriptDisposition: TranscriptDisposition.Synced,
            transcripts: [
              {
                fileKey: "main",
                availability: TranscriptAvailability.Available,
                uploadedAt: "2026-08-22T12:00:00.000Z",
                permanentFailureReason: null,
              },
            ],
          }}
        />
      </AppCoreStoryProviders>
    );

    await userEvent.click(screen.getByRole("tab", { name: "Details" }));

    expect(await screen.findByText(SYNC_ROW_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(NO_TRANSCRIPT_ROW_VALUE)).toBeNull();
  });

  it("still says No transcript when the transcript really is absent", async () => {
    stubBytes();
    render(
      <AppCoreStoryProviders
        apiRoutes={[transcriptRoute()]}
        enabledFlags={FLAGS}
      >
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session(DataSyncLevel.Metadata)}
        />
      </AppCoreStoryProviders>
    );

    await userEvent.click(screen.getByRole("tab", { name: "Details" }));

    expect(await screen.findByText(SYNC_ROW_LABEL)).toBeInTheDocument();
    expect(screen.getByText(NO_TRANSCRIPT_ROW_VALUE)).toBeInTheDocument();
  });
});
