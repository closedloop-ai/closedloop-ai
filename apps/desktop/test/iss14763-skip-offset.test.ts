/**
 * @file iss14763-skip-offset.test.ts
 * @description ISS-14763: at the end of the retry ladder, an `uploaded` answer
 * to the terminal skip is judged by the archive sha256 and end the cloud names,
 * against the redacted window this attempt prepared; a server that names
 * neither keeps the row's own evidence rule. And a recorded `line_over_cap` cause
 * outlives a later failed attempt the cloud asked for bytes.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { describe, test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type { TranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { TranscriptSyncClientError } from "../src/main/transcript/desktop-transcripts-client.js";
import { TranscriptArchiveOwedCause } from "../src/main/transcript-sync/transcript-archive-owed.js";
import { createTranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import {
  redactedArchiveCursorTargetId,
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import { isUploadedBehindArchive } from "../src/main/transcript-sync/transcript-terminal-skip.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";
import {
  archivingClient,
  BEFORE_LINE,
  COMPUTE_TARGET,
  executorFor,
  type OpenedStore,
  OTHER_TARGET,
  offsetZeroSweepService,
  withRestartableStore,
} from "./helpers/iss14763-archive-fixtures.js";
import {
  fingerprint,
  type RecordingClient,
  withTempTranscript,
} from "./helpers/transcript-sync-executor-fixtures.js";
import { observeInput, T0 } from "./helpers/transcript-sync-store-fixtures.js";

const CONTENT = `${BEFORE_LINE}${JSON.stringify({ type: "assistant", marker: "whole-file" })}\n`;
/** The row one failure short of the end of its retry ladder. */
const LAST_LADDER_ATTEMPT_SQL = `UPDATE transcript_sync_state SET retry_count = ${TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 1} WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
const BACKOFF_ELAPSED_SQL = `UPDATE transcript_sync_state SET next_attempt_at = '${T0}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
const DURABLE_STALL_ORIGIN = "2026-07-08T01:00:00.000Z";
const DURABLE_STALL_SQL = `UPDATE transcript_sync_state SET lane_stalled_since = '${DURABLE_STALL_ORIGIN}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
const LINE_OVER_CAP_SQL = `UPDATE transcript_sync_state SET archive_owed_cause = '${TranscriptArchiveOwedCause.LineOverCap}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
const BEHIND_SQL = `UPDATE transcript_sync_state SET archive_owed_cause = '${TranscriptArchiveOwedCause.BehindVerifiedArchive}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
/**
 * A verified prefix recorded while another compute target was current, and a
 * cause recorded with no known target, which counts under any target.
 */
const CAUSE_UNDER_OTHER_TARGET_SQL = `UPDATE transcript_sync_state SET synced_compute_target_id = '${OTHER_TARGET}', synced_byte_offset = ${Buffer.byteLength(BEFORE_LINE)}, archive_owed_cause = '${TranscriptArchiveOwedCause.BehindVerifiedArchive}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
/** The same, with the cause's own target column naming the old target. */
const CAUSE_TARGETED_AT_OTHER_SQL = `UPDATE transcript_sync_state SET synced_compute_target_id = '${OTHER_TARGET}', synced_byte_offset = ${Buffer.byteLength(BEFORE_LINE)}, archive_owed_cause = '${TranscriptArchiveOwedCause.BehindVerifiedArchive}', archive_owed_cause_compute_target_id = '${OTHER_TARGET}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
/** A line over the cap, recorded while another compute target was current. */
const LINE_OVER_CAP_AT_OTHER_SQL = `UPDATE transcript_sync_state SET archive_owed_cause = '${TranscriptArchiveOwedCause.LineOverCap}', archive_owed_cause_compute_target_id = '${OTHER_TARGET}' WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
/** A verified prefix of earlier content, under the current compute target. */
const PREFIX_UNDER_CURRENT_TARGET_SQL = `UPDATE transcript_sync_state SET synced_compute_target_id = '${redactedArchiveCursorTargetId(COMPUTE_TARGET)}', synced_byte_offset = ${Buffer.byteLength(BEFORE_LINE)} WHERE external_session_id = 'sess-1' AND file_key = 'main'`;
/** Far past any window this suite's transcript can plan. */
const WHOLE_ARCHIVE_OFFSET = 1_000_000;

/** The sha256 of content other than this file's window. */
const OTHER_CONTENT_SHA256 = "a".repeat(64);

type PlannedWindow = { end: number; sha256: string };

type OffsetRow = {
  status: string;
  archive_owed_cause: string | null;
  archive_owed_cause_compute_target_id: string | null;
  cloud_uploaded_at: string | null;
};

describe("ISS-14763 the skip's archive offset decides whether an uploaded answer is behind", () => {
  test("an exhausted preparation failure retries without settling an older cloud prefix", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      const client = archivingClient();
      client.skip = (request) => {
        client.skipRequests.push(request);
        return Promise.resolve({
          status: TranscriptUploadStatus.Uploaded,
          permanentFailureReason: null,
          syncedByteOffset: Buffer.byteLength(BEFORE_LINE),
          rawSha256: OTHER_CONTENT_SHA256,
          sessionDetailId: null,
        });
      };
      const executor = createTranscriptSyncExecutor({
        store,
        client,
        getComputeTargetId: () => COMPUTE_TARGET,
        now: () => new Date().toISOString(),
        prepareUploadWindow: () => Promise.reject(new Error("scratch I/O")),
      });

      await offsetZeroSweepService(store, executor).drainOnce();

      assert.equal(client.planRequests.length, 0);
      assert.equal(client.completeRequests.length, 0);
      assert.equal(client.skipRequests.length, 0);
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Failed);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(settled.archive_owed_cause, null);
    });
  });
  test("PLN-2317 AC-3 a full window the cloud committed, whose reply was lost, settles uploaded at the ladder's end instead of dead-lettering", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      const cloud = answeringUploaded((windowEnd) => windowEnd);
      loseCompleteReply(cloud.client);

      await drain(store, cloud.client);

      assert.equal(cloud.client.completeRequests.length, 1, "it committed");
      const settled = await offsetRow(prisma);
      assert.notEqual(settled.status, TranscriptSyncStatus.Dead);
      assert.notEqual(settled.cloud_uploaded_at, null);
      assert.equal(settled.archive_owed_cause, null);
    });
  });

  test("PLN-2317 AC-3 an archive that ends before the attempt's window dead-letters with the cause, though the plan never asked for bytes", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      const cloud = answeringUploaded((windowEnd) => windowEnd - 1);
      failPlanUnanswered(cloud.client);

      await drain(store, cloud.client);

      assert.equal(
        cloud.client.skipRequests.length,
        1,
        "the ladder's end asked"
      );
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
    });
  });

  test("PLN-2317 AC-6 a server that does not send the offset keeps the evidence rule: the same lost reply dead-letters with the cause", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      const cloud = answeringUploaded(() => undefined);
      loseCompleteReply(cloud.client);

      await drain(store, cloud.client);

      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
    });
  });
});

describe("ISS-14763 a cause recorded under another compute target", () => {
  test("PLN-2317 AC-3 after a compute-target switch, a row recording a cause settles uploaded when the new target's archive covers the attempt's window", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(CAUSE_UNDER_OTHER_TARGET_SQL);
      const cloud = answeringUploaded((windowEnd) => windowEnd);
      loseCompleteReply(cloud.client);

      await drain(store, cloud.client);

      assert.equal(
        cloud.client.skipRequests.length,
        1,
        "the ladder's end asked"
      );
      const settled = await offsetRow(prisma);
      assert.notEqual(settled.status, TranscriptSyncStatus.Dead);
      assert.notEqual(settled.cloud_uploaded_at, null);
      assert.equal(settled.archive_owed_cause, null);
    });
  });

  test("PLN-2317 AC-6 after a compute-target switch, a server that does not send the offset keeps the evidence rule: the row recording a cause dead-letters", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(CAUSE_UNDER_OTHER_TARGET_SQL);
      const cloud = answeringUploaded(() => undefined);
      failPlanUnanswered(cloud.client);

      await drain(store, cloud.client);

      assert.equal(
        cloud.client.skipRequests.length,
        1,
        "the ladder's end asked"
      );
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
    });
  });
});

describe("ISS-14763 a cause speaks only for the compute target it was recorded under", () => {
  test("PLN-2317 AC-3 ISS-14818 after a compute-target switch, preparation holds the retry count and only a verified archive settles uploaded", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(CAUSE_TARGETED_AT_OTHER_SQL);
      const client = uploadedAtFixedOffset(WHOLE_ARCHIVE_OFFSET);
      const executor = executorFor(store, client, {
        prepareUploadWindow: () => Promise.reject(new Error("window failed")),
      });

      await offsetZeroSweepService(store, executor).drainOnce();

      assert.equal(client.planRequests.length, 0, "no window was planned");
      assert.equal(
        client.skipRequests.length,
        0,
        "preparation failure cannot settle the archive"
      );
      const retryable = await offsetRow(prisma);
      assert.equal(retryable.status, TranscriptSyncStatus.Failed);
      assert.equal(retryable.cloud_uploaded_at, null);
      assert.equal(
        (await store.get("sess-1", "main"))?.retryCount,
        TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 1
      );

      const archiveSha256 = createHash("sha256").update(CONTENT).digest("hex");
      client.syncPlan = (request) => {
        client.planRequests.push(request);
        assert.equal(request.sha256, archiveSha256);
        return Promise.reject(new Error("plan reply lost"));
      };
      client.skip = (request) => {
        client.skipRequests.push(request);
        return Promise.resolve({
          status: TranscriptUploadStatus.Uploaded,
          permanentFailureReason: null,
          sessionDetailId: null,
          syncedByteOffset: Buffer.byteLength(CONTENT),
          rawSha256: archiveSha256,
        });
      };
      await db.exec(BACKOFF_ELAPSED_SQL);
      await drain(store, client);

      assert.equal(client.planRequests.length, 1);
      assert.equal(client.skipRequests.length, 1);
      const settled = await offsetRow(prisma);
      assert.notEqual(settled.status, TranscriptSyncStatus.Dead);
      assert.notEqual(settled.cloud_uploaded_at, null);
    });
  });

  test("PLN-2317 AC-4 a line_over_cap cause recorded under another compute target still reads behind an uploaded answer from a server that does not send the offset", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(LINE_OVER_CAP_AT_OTHER_SQL);
      const cloud = answeringUploaded(() => undefined);
      failPlanUnanswered(cloud.client);

      await drain(store, cloud.client);

      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.LineOverCap
      );
    });
  });
});

describe("ISS-14763 an offset at or past the window proves it held only when the cloud answered this attempt's plan", () => {
  test("PLN-2317 AC-3 a plan that never reached the cloud, against an older archive ending past the new window, dead-letters a row with a verified prefix under this target", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(PREFIX_UNDER_CURRENT_TARGET_SQL);
      const client = uploadedAtFixedOffset(WHOLE_ARCHIVE_OFFSET);
      client.syncPlan = (request) => {
        client.planRequests.push(request);
        return Promise.reject(new Error("plan never reached the cloud"));
      };

      await drain(store, client);

      assert.equal(client.planRequests.length, 1, "the window was prepared");
      assert.equal(client.skipRequests.length, 1, "the ladder's end asked");
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
    });
  });
});

describe("ISS-14763 without a window to compare, the row's evidence still decides", () => {
  test("PLN-2317 AC-3 ISS-14818 a pre-window failure keeps a row recording the cause retryable without claiming its archive is behind", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(BEHIND_SQL);
      const client = uploadedAtFixedOffset(WHOLE_ARCHIVE_OFFSET);
      const executor = executorFor(store, client, {
        prepareUploadWindow: () => Promise.reject(new Error("window failed")),
      });

      await offsetZeroSweepService(store, executor).drainOnce();

      assert.equal(client.planRequests.length, 0, "no window was planned");
      assert.equal(
        client.skipRequests.length,
        0,
        "pre-window failure holds the count"
      );
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Failed);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
    });
  });

  test("PLN-2317 AC-4 a row recording line_over_cap is behind an uploaded answer from a server that does not send the offset", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(LINE_OVER_CAP_SQL);
      const cloud = answeringUploaded(() => undefined);
      failPlanUnanswered(cloud.client);

      await drain(store, cloud.client);

      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.LineOverCap
      );
    });
  });
});

describe("ISS-14763 a recorded cause carries the compute target it was recorded under", () => {
  test("PLN-2317 AC-3 an attempt the cloud asked for bytes that fails records behind_verified_archive under the attempt's compute target", async () => {
    await withObservedRow(async ({ store, prisma }) => {
      const client = archivingClient();
      client.uploadPut = () => Promise.reject(new Error("upload failed"));

      await drain(store, client);

      assert.equal(client.planRequests.length, 1, "the cloud asked for bytes");
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Failed);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
      assert.equal(
        settled.archive_owed_cause_compute_target_id,
        COMPUTE_TARGET
      );
    });
  });
});

describe("ISS-14763 a recorded line_over_cap cause keeps precedence", () => {
  test("PLN-2317 AC-4 a later attempt the cloud asked for bytes that fails leaves line_over_cap in place", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LINE_OVER_CAP_SQL);
      const client = archivingClient();
      client.uploadPut = () => Promise.reject(new Error("upload failed"));

      await drain(store, client);

      assert.equal(client.planRequests.length, 1, "the cloud asked for bytes");
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Failed);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.LineOverCap
      );
    });
  });
});

describe("ISS-14763 the skip's archive sha256 decides whether an uploaded answer holds this window", () => {
  test("PLN-2317 AC-3 a server naming this window's sha256 settles uploaded though the attempt failed before its plan was answered and the row records a cause", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(BEHIND_SQL);
      const cloud = answeringUploadedArchive((window) => ({
        syncedByteOffset: window.end,
        rawSha256: window.sha256,
      }));
      failPlanUnanswered(cloud.client);

      await drain(store, cloud.client);

      assert.equal(
        cloud.client.skipRequests.length,
        1,
        "the ladder's end asked"
      );
      const settled = await offsetRow(prisma);
      assert.notEqual(settled.status, TranscriptSyncStatus.Dead);
      assert.notEqual(settled.cloud_uploaded_at, null);
      assert.equal(settled.archive_owed_cause, null);
    });
  });

  test("PLN-2317 AC-3 a server naming other content's sha256 dead-letters with the cause, though its archive ends at the window and the cloud asked this attempt for bytes", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      const cloud = answeringUploadedArchive((window) => ({
        syncedByteOffset: window.end,
        rawSha256: OTHER_CONTENT_SHA256,
      }));
      loseCompleteReply(cloud.client);

      await drain(store, cloud.client);

      assert.equal(cloud.client.completeRequests.length, 1, "it committed");
      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
    });
  });

  test("PLN-2317 AC-6 a server that does not send the sha256 keeps today's rule: the row recording a cause dead-letters when the plan went unanswered", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(BEHIND_SQL);
      const cloud = answeringUploadedArchive((window) => ({
        syncedByteOffset: window.end,
      }));
      failPlanUnanswered(cloud.client);

      await drain(store, cloud.client);

      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(
        settled.archive_owed_cause,
        TranscriptArchiveOwedCause.BehindVerifiedArchive
      );
    });
  });

  test("PLN-2317 AC-3 a fresh store at cursor 0 with no cause dead-letters when the cloud holds other content past the window and the plan went unanswered", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      const cloud = answeringUploadedArchive(() => ({
        syncedByteOffset: WHOLE_ARCHIVE_OFFSET,
        rawSha256: OTHER_CONTENT_SHA256,
      }));
      failPlanUnanswered(cloud.client);

      await drain(store, cloud.client);

      const settled = await offsetRow(prisma);
      assert.equal(settled.status, TranscriptSyncStatus.Dead);
      assert.equal(settled.cloud_uploaded_at, null);
    });
  });
});

describe("ISS-14763 a cause with no recorded target, once this attempt's plan was answered", () => {
  test("PLN-2317 AC-3 under the same compute target, a cause with no recorded target does not hold a row the offset shows caught up after the cloud asked this attempt for bytes", async () => {
    await withObservedRow(async ({ store, prisma, db }) => {
      await db.exec(LAST_LADDER_ATTEMPT_SQL);
      await db.exec(BEHIND_SQL);
      const cloud = answeringUploaded((windowEnd) => windowEnd);
      loseCompleteReply(cloud.client);

      await drain(store, cloud.client);

      assert.equal(cloud.client.completeRequests.length, 1, "it committed");
      const settled = await offsetRow(prisma);
      assert.notEqual(settled.status, TranscriptSyncStatus.Dead);
      assert.notEqual(settled.cloud_uploaded_at, null);
      assert.equal(settled.archive_owed_cause, null);
    });
  });
});

describe("ISS-14763 isUploadedBehindArchive: an offset at or past the window holds once this attempt's plan was answered, in any mode", () => {
  const WINDOW_END = 512;
  const answer = { kind: "uploaded", syncedByteOffset: WINDOW_END } as const;
  const noopAnswered = {
    bytesRequested: false,
    planAnswered: true,
    planEndOffset: WINDOW_END,
  };

  test("PLN-2317 AC-3 a plan answered noop holds the row against a cause with no recorded target", () => {
    const fp = fingerprint({
      archiveOwedCause: TranscriptArchiveOwedCause.BehindVerifiedArchive,
      archiveOwedCauseComputeTargetId: null,
    });

    assert.equal(
      isUploadedBehindArchive(answer, fp, COMPUTE_TARGET, noopAnswered),
      false
    );
  });

  test("PLN-2317 AC-3 a plan answered noop holds the row against a cause recorded under the same compute target", () => {
    const fp = fingerprint({
      archiveOwedCause: TranscriptArchiveOwedCause.BehindVerifiedArchive,
      archiveOwedCauseComputeTargetId: COMPUTE_TARGET,
    });

    assert.equal(
      isUploadedBehindArchive(answer, fp, COMPUTE_TARGET, noopAnswered),
      false
    );
  });

  test("PLN-2317 AC-3 an unanswered plan leaves the row to its recorded cause, though the archive ends at the window", () => {
    const fp = fingerprint({
      archiveOwedCause: TranscriptArchiveOwedCause.BehindVerifiedArchive,
      archiveOwedCauseComputeTargetId: COMPUTE_TARGET,
    });

    assert.equal(
      isUploadedBehindArchive(answer, fp, COMPUTE_TARGET, {
        bytesRequested: false,
        planAnswered: false,
        planEndOffset: WINDOW_END,
      }),
      true
    );
  });
});

/** A cursor-0 row observed for a transcript with no line over the ceiling. */
async function withObservedRow(
  run: (opened: OpenedStore) => Promise<void>
): Promise<void> {
  await withTempTranscript("whole.jsonl", CONTENT, async (sourcePath) => {
    await withRestartableStore(async (open) => {
      const opened = await open();
      await opened.store.observe(
        observeInput({ sourcePath, size: Buffer.byteLength(CONTENT) })
      );
      await run(opened);
    });
  });
}

async function drain(
  store: TranscriptSyncStore,
  client: RecordingClient
): Promise<void> {
  await offsetZeroSweepService(store, executorFor(store, client)).drainOnce();
}

/**
 * A cloud whose terminal skip answers `uploaded`, with the archive offset
 * `offsetFor` gives for the window this attempt planned (`undefined`: the
 * field is absent, as from a server that predates it).
 */
function answeringUploaded(
  offsetFor: (windowEnd: number) => number | undefined
): { client: RecordingClient } {
  return answeringUploadedArchive((window) => {
    const offset = offsetFor(window.end);
    return offset === undefined ? {} : { syncedByteOffset: offset };
  });
}

/**
 * A cloud whose terminal skip answers `uploaded` with the archive facts
 * `factsFor` gives for the window (end and sha256) this attempt planned.
 */
function answeringUploadedArchive(
  factsFor: (window: PlannedWindow) => {
    syncedByteOffset?: number;
    rawSha256?: string;
  }
): { client: RecordingClient } {
  const client = archivingClient();
  let window: PlannedWindow | null = null;
  const planned = client.syncPlan;
  client.syncPlan = (request) => {
    window = { end: request.planEndOffset, sha256: request.sha256 };
    return planned(request);
  };
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    if (window === null) {
      throw new Error("precondition: the attempt planned a window");
    }
    return Promise.resolve({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: null,
      sessionDetailId: null,
      ...factsFor(window),
    });
  };
  return { client };
}

/** Makes the cloud's plan call fail after it saw the request, unanswered. */
function failPlanUnanswered(client: RecordingClient): void {
  const planned = client.syncPlan;
  client.syncPlan = async (request) => {
    await planned(request);
    throw new Error("plan failed");
  };
}

/** Makes the cloud commit the upload and then lose its reply. */
function loseCompleteReply(client: RecordingClient): void {
  client.complete = (request) => {
    client.completeRequests.push(request);
    return Promise.reject(new Error("reply lost after commit"));
  };
}

async function offsetRow(prisma: DesktopPrisma): Promise<OffsetRow> {
  const [found] = await prisma.client.$queryRawUnsafe<OffsetRow[]>(
    "SELECT status, archive_owed_cause, archive_owed_cause_compute_target_id, cloud_uploaded_at FROM transcript_sync_state WHERE external_session_id = 'sess-1' AND file_key = 'main'"
  );
  if (!found) {
    throw new Error("precondition: the transcript row exists");
  }
  return found;
}

/** A cloud whose terminal skip answers `uploaded` with a fixed archive offset. */
function uploadedAtFixedOffset(offset: number): RecordingClient {
  const client = archivingClient();
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    return Promise.resolve({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: null,
      sessionDetailId: null,
      syncedByteOffset: offset,
    });
  };
  return client;
}

describe("ISS-14818 pre-window retries", () => {
  for (const recordedCause of [false, true]) {
    test(`keeps the count and cloud status unknown with recorded cause ${recordedCause}`, async () => {
      await withObservedRow(async ({ store, prisma, db }) => {
        await db.exec(LAST_LADDER_ATTEMPT_SQL);
        if (recordedCause) {
          await db.exec(BEHIND_SQL);
        }
        const client = uploadedAtFixedOffset(WHOLE_ARCHIVE_OFFSET);
        const executor = executorFor(store, client, {
          prepareUploadWindow: () => Promise.reject(new Error("window failed")),
        });
        await offsetZeroSweepService(store, executor).drainOnce();
        const row = await store.get("sess-1", "main");
        assert.equal(
          row?.retryCount,
          TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 1
        );
        assert.equal(row?.status, TranscriptSyncStatus.Failed);
        assert.notEqual(row?.laneStalledSince, null);
        assert.equal(client.skipRequests.length, 0);
        assert.equal((await offsetRow(prisma)).cloud_uploaded_at, null);
      });
    });
  }

  test("a pre-window failure still reaches the terminal skip at the durable 24-hour ceiling", async () => {
    await withObservedRow(async ({ store, db }) => {
      await db.exec(DURABLE_STALL_SQL);
      const client = archivingClient();
      const executor = executorFor(store, client, {
        prepareUploadWindow: () => Promise.reject(new Error("window failed")),
      });
      await offsetZeroSweepService(store, executor).drainOnce();
      assert.equal(client.skipRequests.length, 1);
      const row = await store.get("sess-1", "main");
      assert.equal(row?.status, TranscriptSyncStatus.Dead);
      assert.equal(row?.retryCount, 0);
      assert.deepEqual(client.skipRequests[0], {
        computeTargetId: COMPUTE_TARGET,
        externalSessionId: "sess-1",
        fileKey: "main",
        sourceHarness: "claude",
        reason: TranscriptSkipReason.EnvironmentUnavailable,
      });
    });
  });

  for (const recordedCause of [false, true]) {
    test(`keeps an unverified archive retryable after the deadline with recorded cause ${recordedCause}`, async () => {
      await withObservedRow(async ({ store, prisma, db }) => {
        await db.exec(DURABLE_STALL_SQL);
        await db.exec(LAST_LADDER_ATTEMPT_SQL);
        if (recordedCause) {
          await db.exec(BEHIND_SQL);
        }
        const client = uploadedAtFixedOffset(WHOLE_ARCHIVE_OFFSET);
        const executor = executorFor(store, client, {
          prepareUploadWindow: () => Promise.reject(new Error("window failed")),
        });
        await offsetZeroSweepService(store, executor).drainOnce();

        assert.equal(client.skipRequests.length, 1);
        const row = await store.get("sess-1", "main");
        assert.equal(row?.status, TranscriptSyncStatus.Failed);
        assert.equal(
          row?.retryCount,
          TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES - 1
        );
        assert.equal(row?.laneStalledSince, DURABLE_STALL_ORIGIN);
        const offset = await offsetRow(prisma);
        assert.equal(offset.cloud_uploaded_at, null);
        assert.equal(
          offset.archive_owed_cause,
          recordedCause
            ? TranscriptArchiveOwedCause.BehindVerifiedArchive
            : null
        );
      });
    });
  }
});

test("ISS-14818 mixed local, row and environmental failures preserve one durable deadline", async () => {
  await withObservedRow(async ({ store, db }) => {
    const origin = "2026-07-08T12:00:00.000Z";
    await db.exec(
      "UPDATE transcript_sync_state SET lane_stalled_since = '2026-07-08T12:00:00.000Z' WHERE external_session_id = 'sess-1' AND file_key = 'main'"
    );
    const client = archivingClient();
    for (const status of [undefined, 400, 503, undefined]) {
      await db.exec(
        "UPDATE transcript_sync_state SET next_attempt_at = '2026-01-01T00:00:00.000Z' WHERE external_session_id = 'sess-1' AND file_key = 'main'"
      );
      client.syncPlan = () =>
        Promise.reject(new TranscriptSyncClientError("plan failed", status));
      const executor = executorFor(
        store,
        client,
        status === undefined
          ? {
              prepareUploadWindow: () =>
                Promise.reject(new Error("window failed")),
            }
          : {}
      );
      await offsetZeroSweepService(store, executor).drainOnce();
      const row = await store.get("sess-1", "main");
      assert.equal(row?.laneStalledSince, origin);
    }
    const row = await store.get("sess-1", "main");
    assert.equal(
      row?.retryCount,
      1,
      "only the answered row rejection spent a count"
    );
    assert.equal(row?.status, TranscriptSyncStatus.Failed);
    assert.equal(client.skipRequests.length, 0);
  });
});

test("ISS-14818 force-sync uses the same held pre-window retry budget", async () => {
  await withObservedRow(async ({ store, db }) => {
    await db.exec(
      `UPDATE transcript_sync_state SET status = '${TranscriptSyncStatus.Dead}', last_error = '${TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX} test' WHERE external_session_id = 'sess-1' AND file_key = 'main'`
    );
    const client = archivingClient();
    const executor = executorFor(store, client, {
      prepareUploadWindow: () => Promise.reject(new Error("window failed")),
    });
    const service = offsetZeroSweepService(store, executor);
    await service.forceSyncOversized("sess-1", "main");
    const row = await store.get("sess-1", "main");
    assert.equal(row?.retryCount, 0);
    assert.equal(row?.status, TranscriptSyncStatus.Failed);
    assert.notEqual(row?.laneStalledSince, null);
    assert.equal(client.skipRequests.length, 0);
  });
});
