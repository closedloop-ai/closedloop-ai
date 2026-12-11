import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionListItemFixture } from "../../components/sessions/session-list-fixtures";
import { SESSION_STATUS_FILTER_OPTIONS } from "../session-status-filters";
import {
  isSessionRowUploading,
  isSessionSyncStateFolded,
  resolveSessionSyncPresentation,
  toSessionTableRowWithSyncFold,
} from "../session-status-fold";
import { SessionSyncPresentation } from "../session-sync-presentation";

const FOLD_ON = true;
const FOLD_OFF = false;

const NOW = new Date("2026-06-01T14:45:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

function uploadingActiveItem() {
  return createAgentSessionListItemFixture({
    id: "uploading-active",
    name: "Uploading active session",
    status: SESSION_STATUS.ACTIVE,
    cloudSyncState: AgentSessionCloudSyncState.Pending,
    transcriptDisposition: TranscriptDisposition.Syncing,
  });
}

describe("isSessionRowUploading", () => {
  it("is true only for a transcript verdict of `syncing`", () => {
    expect(isSessionRowUploading(uploadingActiveItem())).toBe(true);
    expect(
      isSessionRowUploading(
        createAgentSessionListItemFixture({
          transcriptDisposition: TranscriptDisposition.Synced,
        })
      )
    ).toBe(false);
  });

  it("is FALSE for a `failedTransient` row, whose upload attempt failed (ISS-4846)", () => {
    expect(
      isSessionRowUploading(
        createAgentSessionListItemFixture({
          cloudSyncState: AgentSessionCloudSyncState.Pending,
          transcriptDisposition: TranscriptDisposition.FailedTransient,
        })
      )
    ).toBe(false);
  });

  it("is FALSE for a LOCAL-ONLY row: pending, but with no transcript verdict (ISS-4846)", () => {
    expect(
      isSessionRowUploading(
        createAgentSessionListItemFixture({
          cloudSyncState: AgentSessionCloudSyncState.Pending,
          transcriptDisposition: undefined,
        })
      )
    ).toBe(false);
  });
});

describe("isSessionSyncStateFolded", () => {
  it("folds an Active, still-uploading row when the flag is on", () => {
    expect(isSessionSyncStateFolded(uploadingActiveItem(), FOLD_ON)).toBe(true);
  });

  it("never folds while the flag is off, even for an Active uploading row", () => {
    expect(isSessionSyncStateFolded(uploadingActiveItem(), FOLD_OFF)).toBe(
      false
    );
  });

  it("never folds a non-Active DISPLAYED status, so a real outcome is never crowded out", () => {
    for (const status of [SESSION_STATUS.ERROR, SESSION_STATUS.INACTIVE]) {
      const item = createAgentSessionListItemFixture({
        status,
        cloudSyncState: AgentSessionCloudSyncState.Pending,
        transcriptDisposition: TranscriptDisposition.Syncing,
      });
      expect(isSessionSyncStateFolded(item, FOLD_ON)).toBe(false);
    }
  });

  it("ISS-10364: DOES fold a legacy 'waiting' status, now that it normalizes to Active", () => {
    const item = createAgentSessionListItemFixture({
      status: "waiting",
      cloudSyncState: AgentSessionCloudSyncState.Pending,
      transcriptDisposition: TranscriptDisposition.Syncing,
    });
    expect(isSessionSyncStateFolded(item, FOLD_ON)).toBe(true);
  });

  it("never folds a settled (non-uploading) row, so stale/failed verdicts keep their inline badge", () => {
    for (const disposition of [
      TranscriptDisposition.Stale,
      TranscriptDisposition.FailedPermanent,
    ]) {
      const item = createAgentSessionListItemFixture({
        status: SESSION_STATUS.ACTIVE,
        cloudSyncState: AgentSessionCloudSyncState.Synced,
        transcriptDisposition: disposition,
      });
      expect(isSessionSyncStateFolded(item, FOLD_ON)).toBe(false);
    }
  });
});

describe("toSessionTableRowWithSyncFold", () => {
  it("marks a folded row `syncing` without rewriting its run status", () => {
    const row = toSessionTableRowWithSyncFold(uploadingActiveItem(), FOLD_ON);

    expect(row.syncPresentation).toBe(SessionSyncPresentation.Syncing);
    expect(row.status).toBe(SESSION_STATUS.ACTIVE);
  });

  it("ISS-10364: folds an uploading row even while it is awaiting input, since Waiting is no longer projected", () => {
    const row = toSessionTableRowWithSyncFold(
      createAgentSessionListItemFixture({
        id: "uploading-awaiting",
        name: "Uploading awaiting-input session",
        status: SESSION_STATUS.ACTIVE,
        awaitingInputSince: new Date(NOW.getTime() - 60 * 1000),
        endedAt: null,
        cloudSyncState: AgentSessionCloudSyncState.Pending,
        transcriptDisposition: TranscriptDisposition.Syncing,
      }),
      FOLD_ON
    );

    expect(row.status).toBe(SESSION_STATUS.ACTIVE);
    expect(row.syncPresentation).toBe(SessionSyncPresentation.Syncing);
  });

  it("leaves `syncPresentation` unset for every non-folded row", () => {
    expect(
      toSessionTableRowWithSyncFold(uploadingActiveItem(), FOLD_OFF)
        .syncPresentation
    ).toBeUndefined();
    expect(
      toSessionTableRowWithSyncFold(
        createAgentSessionListItemFixture({
          status: SESSION_STATUS.ERROR,
          cloudSyncState: AgentSessionCloudSyncState.Pending,
          transcriptDisposition: TranscriptDisposition.Syncing,
        }),
        FOLD_ON
      ).syncPresentation
    ).toBeUndefined();
  });

  it("never writes a sync-lane value into `status` (ISS-4846)", () => {
    const facetValues = new Set(
      SESSION_STATUS_FILTER_OPTIONS.map((option) => option.value)
    );
    const foldedRow = toSessionTableRowWithSyncFold(
      uploadingActiveItem(),
      FOLD_ON
    );
    expect(facetValues.has(foldedRow.status)).toBe(true);
  });
});

describe("resolveSessionSyncPresentation — in-flight, and nothing else", () => {
  function activeItemWith(disposition: TranscriptDisposition) {
    return createAgentSessionListItemFixture({
      status: SESSION_STATUS.ACTIVE,
      cloudSyncState: AgentSessionCloudSyncState.Synced,
      transcriptDisposition: disposition,
    });
  }

  it("an in-flight upload is `Syncing` — the only state that pulses", () => {
    expect(resolveSessionSyncPresentation(uploadingActiveItem(), FOLD_ON)).toBe(
      SessionSyncPresentation.Syncing
    );
  });

  it("EVERY non-in-flight verdict yields no presentation, so the pill never restates the Name cell's badge", () => {
    for (const disposition of [
      TranscriptDisposition.Stale,
      TranscriptDisposition.FailedTransient,
      TranscriptDisposition.FailedPermanent,
      TranscriptDisposition.Synced,
      TranscriptDisposition.NeverExpected,
    ]) {
      expect(
        resolveSessionSyncPresentation(activeItemWith(disposition), FOLD_ON)
      ).toBeUndefined();
    }
  });

  it("`Syncing` is gated by the flag and by the displayed run status", () => {
    const uploading = uploadingActiveItem();
    expect(resolveSessionSyncPresentation(uploading, FOLD_OFF)).toBeUndefined();
    expect(
      resolveSessionSyncPresentation(uploading, FOLD_ON, SESSION_STATUS.ERROR)
    ).toBeUndefined();
  });

  it("an unrecognized disposition from a newer producer claims nothing", () => {
    const item = createAgentSessionListItemFixture({
      status: SESSION_STATUS.ACTIVE,
      cloudSyncState: AgentSessionCloudSyncState.Synced,
      transcriptDisposition: "someFutureVerdict" as TranscriptDisposition,
    });
    expect(resolveSessionSyncPresentation(item, FOLD_ON)).toBeUndefined();
  });

  it("a row carrying NO transcript verdict claims nothing either", () => {
    const item = createAgentSessionListItemFixture({
      status: SESSION_STATUS.ACTIVE,
      cloudSyncState: AgentSessionCloudSyncState.Synced,
      transcriptDisposition: undefined,
    });
    expect(resolveSessionSyncPresentation(item, FOLD_ON)).toBeUndefined();
  });
});
