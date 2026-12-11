import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { test } from "vitest";
import { createTranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { createDesktopTranscriptsClient } from "../src/main/transcript/desktop-transcripts-client.js";
import type { TranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import {
  TRANSCRIPT_LANE_STALL_CEILING_MS,
  TRANSCRIPT_LANE_STALL_MAX_RETRY_MS,
  TRANSCRIPT_LANE_STALL_RETRY_MS,
  TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES,
  type TranscriptFingerprint,
  transcriptLaneStallDelayMs,
  transcriptLaneStallRetryMs,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  fakeScheduler,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";
import { observeInput } from "./helpers/transcript-sync-store-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const START_MS = Date.parse("2026-07-09T00:00:00.000Z");
const SYNC_PLAN_PATH = "/desktop/transcripts/sync-plan";
const SKIP_PATH = "/desktop/transcripts/skip";
const UPLOAD_ORIGIN = "https://s3.test";
const UPLOAD_PATH = "/presigned";
const UPLOAD_URL = "https://s3.test/transcripts/part";

const CONFIG_RETRY_AFTER = "3600";
const TRANSIENT_RETRY_AFTER = "60";

type PostLog = { path: string; atMs: number };

async function drivePersistentFailure(options: {
  retryAfter: string | null;
  windowMs: number;
  tickMs: number;
  status?: number;
  skipAcked?: boolean;
  fileChangeEveryMs?: number;
  arm?: "control" | "upload" | "fullPut" | "part";
  body?: string;
  uploadSucceedsFromAttempt?: number;
  respond?: () => Promise<Response>;
  apiOrigin?: string;
  getAccessToken?: () => Promise<string | null>;
}): Promise<{
  posts: PostLog[];
  row: TranscriptFingerprint | null;
  uploadUrls: string[];
}> {
  const posts: PostLog[] = [];
  const uploadUrls: string[] = [];
  const clock = { ms: START_MS };
  const nowIso = () => new Date(clock.ms).toISOString();
  const arm = options.arm ?? "control";
  let planCount = 0;
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput({ syncClass: "live", now: nowIso() }));

    const client = createDesktopTranscriptsClient({
      fetch: ((target: URL | string) => {
        const url = new URL(String(target));
        posts.push({ path: url.pathname, atMs: clock.ms });
        if (url.pathname === SKIP_PATH && options.skipAcked !== false) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                status: TranscriptUploadStatus.Skipped,
                permanentFailureReason: null,
                sessionDetailId: null,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (
          (arm === "fullPut" || arm === "part") &&
          url.pathname === SYNC_PLAN_PATH
        ) {
          planCount += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                mode: "fullPut",
                url: `${UPLOAD_ORIGIN}${UPLOAD_PATH}/${planCount}`,
                planEndOffset: 100,
                syncedByteOffset: 0,
                storedEtag: null,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        if (url.pathname.startsWith(UPLOAD_PATH)) {
          uploadUrls.push(url.pathname);
          const succeedsFrom = options.uploadSucceedsFromAttempt;
          if (succeedsFrom !== undefined && planCount >= succeedsFrom) {
            return Promise.resolve(new Response(null, { status: 200 }));
          }
          return Promise.resolve(
            new Response(options.body ?? "upstream unavailable", {
              status: options.status ?? 503,
              headers: options.retryAfter
                ? { "Retry-After": options.retryAfter }
                : {},
            })
          );
        }
        if (options.respond) {
          return options.respond();
        }
        return Promise.resolve(
          new Response("upstream unavailable", {
            status: options.status ?? 503,
            headers: options.retryAfter
              ? { "Retry-After": options.retryAfter }
              : {},
          })
        );
      }) as unknown as typeof fetch,
      getAccessToken:
        options.getAccessToken ?? (() => Promise.resolve("token")),
      getApiOrigin: () => options.apiOrigin ?? "https://api.test",
    });

    const executor = {
      syncFile: async (fp: TranscriptFingerprint) => {
        if (arm === "upload") {
          return await client.uploadPut(
            UPLOAD_URL,
            Readable.from([Buffer.from("transcript bytes")]),
            16,
            "crc64"
          );
        }
        const plan = await client.syncPlan({
          computeTargetId: "ct-1",
          externalSessionId: fp.externalSessionId,
          fileKey: fp.fileKey,
          sourceHarness: "claude",
          sourcePathHash: fp.sourcePathHash,
          sourceMtime: 1000,
          planEndOffset: 100,
        } as never);
        if (arm === "control") {
          return plan;
        }
        const url = (plan as { url: string }).url;
        if (arm === "part") {
          await client.uploadPart(url, Readable.from(["bytes"]), 5);
        } else {
          await client.uploadPut(url, Readable.from(["bytes"]), 5, "crc64");
        }
        return { kind: "uploaded" as const, caughtUp: true };
      },
      notifyPermanentSkip: async (
        fp: TranscriptFingerprint,
        reason: string
      ) => {
        try {
          const response = await client.skip({
            computeTargetId: "ct-1",
            externalSessionId: fp.externalSessionId,
            fileKey: fp.fileKey,
            sourceHarness: "claude",
            reason,
          } as never);
          return {
            acked: true as const,
            status: response.status,
            reason: response.permanentFailureReason,
          };
        } catch {
          return { acked: false as const };
        }
      },
    } as unknown as TranscriptSyncExecutor;

    const { service } = makeService({
      store: store as never,
      executor,
      scheduler: fakeScheduler().scheduler,
      getComputeTargetId: () => "ct-1",
      now: nowIso,
    });

    const endMs = START_MS + options.windowMs;
    let lastChangeMs = START_MS;
    let grownSize = 500;
    while (clock.ms < endMs) {
      if (
        options.fileChangeEveryMs !== undefined &&
        clock.ms - lastChangeMs >= options.fileChangeEveryMs
      ) {
        lastChangeMs = clock.ms;
        grownSize += 100;
        await store.observe(
          observeInput({
            syncClass: "live",
            mtimeMs: 1000 + grownSize,
            size: grownSize,
            now: nowIso(),
          })
        );
      }
      await service.drainOnce();
      clock.ms += options.tickMs;
    }
    return { posts, row: await store.get("sess-1", "main"), uploadUrls };
  } finally {
    await close();
  }
}

const syncPlanPosts = (posts: PostLog[]) =>
  posts.filter((post) => post.path === SYNC_PLAN_PATH);

test("ISS-8689 AC: a repeated configuration 503 stops growing the request count", async () => {
  const { posts, row } = await drivePersistentFailure({
    retryAfter: CONFIG_RETRY_AFTER,
    windowMs: 2 * TRANSCRIPT_LANE_STALL_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  const plans = syncPlanPosts(posts);
  const skips = posts.filter((post) => post.path === SKIP_PATH);

  assert.ok(
    plans.every(
      (post) => post.atMs <= START_MS + TRANSCRIPT_LANE_STALL_CEILING_MS
    ),
    "the count PLATEAUS: the whole second day adds no sync-plan request at all"
  );
  assert.ok(
    plans.length <= 30,
    `a day of a permanently-broken bucket must cost tens of requests, not hundreds; got ${plans.length}`
  );
  assert.equal(
    skips.length,
    1,
    "the terminal skip is one more request, and it is counted here rather than excused"
  );
  assert.equal(
    row?.status,
    "dead",
    "and the run reaches its terminal path rather than merely going quiet"
  );
});

test("ISS-8689 AC: the count still plateaus when the terminal skip ack FAILS", async () => {
  const { posts, row } = await drivePersistentFailure({
    retryAfter: CONFIG_RETRY_AFTER,
    windowMs: 2 * TRANSCRIPT_LANE_STALL_CEILING_MS,
    tickMs: 5 * 60_000,
    skipAcked: false,
  });

  const plans = syncPlanPosts(posts);
  assert.equal(row?.status, "failed", "an unacked skip must not dead-letter");
  assert.ok(
    plans.length <= 60,
    `two days on the capped rung is ~1/hour, not a storm; got ${plans.length}`
  );
});

test("ISS-8689 AC: a live file changing every 5 minutes cannot re-open the storm", async () => {
  const { posts } = await drivePersistentFailure({
    retryAfter: CONFIG_RETRY_AFTER,
    windowMs: TRANSCRIPT_LANE_STALL_CEILING_MS,
    tickMs: 5 * 60_000,
    fileChangeEveryMs: 5 * 60_000,
  });

  const plans = syncPlanPosts(posts);
  assert.ok(
    plans.length <= 30,
    `a file changing 288 times a day must not buy 288 requests; got ${plans.length}`
  );
});

test("ISS-8689: a TRANSIENT 503 still opens on today's five-minute cadence", async () => {
  const { posts } = await drivePersistentFailure({
    retryAfter: TRANSIENT_RETRY_AFTER,
    windowMs: 30 * 60_000,
    tickMs: 60_000,
  });

  const plans = syncPlanPosts(posts);
  assert.ok(plans.length >= 2, "it must keep retrying");
  assert.equal(
    plans[1].atMs - plans[0].atMs,
    TRANSCRIPT_LANE_STALL_RETRY_MS,
    "the first retry lands on the 5-minute floor, exactly as it does today"
  );
  assert.ok(
    plans[2].atMs - plans[1].atMs > TRANSCRIPT_LANE_STALL_RETRY_MS,
    "and only then does the schedule stage up"
  );
});

test("ISS-8689: the schedule's literal rungs are 5, 10, 20, 40 then 60 minutes", () => {
  const MINUTE = 60_000;
  const rungs = [0, 5, 15, 35, 75, 24 * 60].map(
    (ageMinutes) => transcriptLaneStallRetryMs(ageMinutes * MINUTE) / MINUTE
  );

  assert.deepEqual(rungs, [5, 10, 20, 40, 60, 60]);
});

test("ISS-8689: the staged schedule doubles from the floor and stops at the cap", () => {
  assert.equal(
    transcriptLaneStallRetryMs(0),
    TRANSCRIPT_LANE_STALL_RETRY_MS,
    "a fresh stall opens on the floor"
  );
  assert.equal(
    transcriptLaneStallRetryMs(TRANSCRIPT_LANE_STALL_RETRY_MS),
    2 * TRANSCRIPT_LANE_STALL_RETRY_MS
  );
  assert.equal(
    transcriptLaneStallRetryMs(3 * TRANSCRIPT_LANE_STALL_RETRY_MS),
    4 * TRANSCRIPT_LANE_STALL_RETRY_MS
  );
  assert.equal(
    transcriptLaneStallRetryMs(TRANSCRIPT_LANE_STALL_CEILING_MS),
    TRANSCRIPT_LANE_STALL_MAX_RETRY_MS,
    "and it is pinned at the cap long before the run ends"
  );
  for (const age of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    assert.equal(
      transcriptLaneStallRetryMs(age),
      TRANSCRIPT_LANE_STALL_RETRY_MS,
      `an age of ${age} is not evidence anything should wait longer`
    );
  }
});

test("ISS-8689: Retry-After is honored as a MINIMUM, never as a ceiling on the schedule", () => {
  const lateStallMs = START_MS - 3 * TRANSCRIPT_LANE_STALL_MAX_RETRY_MS;
  assert.equal(
    transcriptLaneStallDelayMs({
      stalledSinceMs: lateStallMs,
      nowMs: START_MS,
      retryAfterMs: 60_000,
    }),
    TRANSCRIPT_LANE_STALL_MAX_RETRY_MS,
    "a short server hint cannot shorten an already-staged schedule"
  );
  assert.equal(
    transcriptLaneStallDelayMs({
      stalledSinceMs: START_MS,
      nowMs: START_MS,
      retryAfterMs: 3_600_000,
    }),
    3_600_000,
    "but a long one is honored immediately, before staging would reach it"
  );
  assert.equal(
    transcriptLaneStallDelayMs({
      stalledSinceMs: START_MS,
      nowMs: START_MS,
      retryAfterMs: undefined,
    }),
    TRANSCRIPT_LANE_STALL_RETRY_MS,
    "and an absent header leaves the schedule to decide"
  );
});

test("ISS-8689: a Retry-After longer than the whole run is clamped, not discarded", () => {
  assert.equal(
    transcriptLaneStallDelayMs({
      stalledSinceMs: START_MS - TRANSCRIPT_LANE_STALL_CEILING_MS - 1000,
      nowMs: START_MS,
      retryAfterMs: 8 * 24 * 3_600_000,
    }),
    TRANSCRIPT_LANE_STALL_CEILING_MS,
    "an eight-day hint on a spent run waits the ceiling, not eight days"
  );
});

test("ISS-8689: a delay can never be scheduled past the give-up instant", () => {
  const oneHourLeft = START_MS - (TRANSCRIPT_LANE_STALL_CEILING_MS - 3_600_000);
  assert.equal(
    transcriptLaneStallDelayMs({
      stalledSinceMs: oneHourLeft,
      nowMs: START_MS,
      retryAfterMs: 10 * 3_600_000,
    }),
    3_600_000,
    "a ten-hour hint with an hour of budget left is capped at the hour"
  );
  assert.equal(
    transcriptLaneStallDelayMs({
      stalledSinceMs: START_MS - 2 * TRANSCRIPT_LANE_STALL_CEILING_MS,
      nowMs: START_MS,
      retryAfterMs: 3_600_000,
    }),
    3_600_000,
    "a run past its ceiling keeps its schedule; the terminal is what stops it, not a zero delay"
  );
});

const HALF_CEILING_MS = TRANSCRIPT_LANE_STALL_CEILING_MS / 2;

test("ISS-9693 AC: a platform 404 defers the lane with retryCount frozen and skips nothing", async () => {
  const { posts, row } = await drivePersistentFailure({
    status: 404,
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    0,
    "a 404 charges nothing to the row: the per-row ladder never advances"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    0,
    "and no `retries_exhausted` skip is even ATTEMPTED, so the cloud is never told this row was given up on"
  );
  assert.equal(
    row?.status,
    "failed",
    "the row stays truthfully failed, not dead"
  );
  assert.ok(
    syncPlanPosts(posts).length <= 20,
    `a deferred lane polls on the staged schedule, not the 5-minute tick; got ${syncPlanPosts(posts).length}`
  );
});

test("ISS-9695 AC: a status this build has never seen inherits the environmental default", async () => {
  const { posts, row } = await drivePersistentFailure({
    status: 499,
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    0,
    "an unrecognized status must not be guessed as the item's fault"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    0,
    "and must not walk the row to an acked `retries_exhausted` skip"
  );
  assert.equal(row?.status, "failed");
});

test("ISS-9693/ISS-9695 sibling: a 400 STILL walks the ladder to an acked dead-letter", async () => {
  const { posts, row } = await drivePersistentFailure({
    status: 400,
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES,
    "a deterministic 8 KiB control body the server rejected IS attributable to the row, so it spends the budget"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    1,
    "and reaches the terminal skip exactly once"
  );
  assert.equal(
    row?.status,
    "dead",
    "which the cloud acked, so the row is dead"
  );
});

const s3Body = (code: string) =>
  `<Error><Code>${code}</Code><Message>rejected</Message></Error>`;

test("ISS-8608 AC: an expired presign leaves the row budget untouched and skips nothing", async () => {
  const { posts, row } = await drivePersistentFailure({
    arm: "fullPut",
    status: 403,
    body: s3Body("ExpiredToken"),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    0,
    "an expired URL charges nothing to the row: the per-row ladder never advances"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    0,
    "and no `retries_exhausted` skip is even ATTEMPTED"
  );
  assert.equal(
    row?.status,
    "failed",
    "the row stays truthfully failed, not dead"
  );
});

test("ISS-8608: a bucket-policy denial is treated the same as an expiry", async () => {
  const { row } = await drivePersistentFailure({
    arm: "fullPut",
    status: 403,
    body: s3Body("AccessDenied"),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(row?.retryCount, 0);
  assert.equal(row?.status, "failed");
});

test("ISS-8608: a socket that stalls MID-PART leaves the row budget untouched", async () => {
  const { posts, row } = await drivePersistentFailure({
    arm: "part",
    status: 400,
    body: s3Body("IncompleteBody"),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(row?.retryCount, 0);
  assert.equal(posts.filter((post) => post.path === SKIP_PATH).length, 0);
});

test("ISS-8608: an S3 body with no readable code leaves the row budget untouched", async () => {
  const { row } = await drivePersistentFailure({
    arm: "fullPut",
    status: 400,
    body: "not xml at all",
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(row?.retryCount, 0);
  assert.equal(row?.status, "failed");
});

test("ISS-8608: an oversize object STILL walks the ladder to an acked dead-letter", async () => {
  const { posts, row } = await drivePersistentFailure({
    arm: "fullPut",
    status: 400,
    body: s3Body("EntityTooLarge"),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES,
    "an object S3 will never accept keeps the terminal door this change must not remove"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    1,
    "and reaches the terminal skip exactly once"
  );
  assert.equal(row?.status, "dead");
});

test("ISS-8608 STATUS GATE: a 409 STILL walks the ladder, environmental-looking code and all", async () => {
  const { posts, row } = await drivePersistentFailure({
    arm: "fullPut",
    status: 409,
    body: s3Body("RequestTimeout"),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES,
    "a status the refinement is not scoped to is declined, not answered"
  );
  assert.equal(posts.filter((post) => post.path === SKIP_PATH).length, 1);
  assert.equal(row?.status, "dead");
});

test("ISS-8608 AC: an expired presign re-plans on the next attempt and succeeds", async () => {
  const { posts, row, uploadUrls } = await drivePersistentFailure({
    arm: "fullPut",
    status: 403,
    body: s3Body("ExpiredToken"),
    uploadSucceedsFromAttempt: 2,
    retryAfter: null,
    windowMs: 60 * 60_000,
    tickMs: 5 * 60_000,
  });

  assert.ok(
    syncPlanPosts(posts).length >= 2,
    `recovery requires a second plan; got ${syncPlanPosts(posts).length}`
  );
  assert.notEqual(
    uploadUrls[0],
    uploadUrls[1],
    "the second attempt uploads to a FRESH presigned URL — that is what re-planning buys"
  );
  assert.equal(
    row?.retryCount,
    0,
    "and the whole recovery cost the row's budget nothing"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    0,
    "a transcript that uploaded successfully must never have been skipped"
  );
});

test("ISS-9793 AC: an offline control POST leaves retryCount unmoved and skips nothing", async () => {
  const { posts, row } = await drivePersistentFailure({
    respond: () => Promise.reject(new Error("fetch failed")),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    0,
    "an ordinary offline period must not spend the row's budget"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    0,
    "and must not tell the cloud a healthy transcript was given up on"
  );
  assert.equal(row?.status, "failed", "the row stays truthfully failed");
  assert.ok(
    syncPlanPosts(posts).length <= 20,
    `a deferred lane polls on the staged schedule; got ${syncPlanPosts(posts).length}`
  );
});

test("ISS-9793 AC: an offline presigned upload leaves retryCount unmoved and skips nothing", async () => {
  const { posts, row } = await drivePersistentFailure({
    arm: "upload",
    respond: () => Promise.reject(new Error("socket hang up")),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.ok(
    posts.some((post) => post.path === new URL(UPLOAD_URL).pathname),
    "the upload arm was actually exercised, not silently skipped"
  );
  assert.equal(
    row?.retryCount,
    0,
    "a stalled uplink must not spend the row's budget either"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    0,
    "and must not reach an acked retries_exhausted skip"
  );
  assert.equal(row?.status, "failed");
});

test("ISS-9793: a response the schema rejects is version skew, not the row's fault", async () => {
  const { posts, row } = await drivePersistentFailure({
    respond: () =>
      Promise.resolve(
        new Response(JSON.stringify({ unrecognized: "shape" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      ),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    0,
    "one skewed deploy must not retire the corpus it cannot describe"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    0,
    "and must not record that retirement with the cloud"
  );
  assert.equal(row?.status, "failed");
});

test("ISS-9793: a signed-out desktop charges the row nothing", async () => {
  const { posts, row } = await drivePersistentFailure({
    apiOrigin: "",
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    syncPlanPosts(posts).length,
    0,
    "nothing is sent while signed out, so no server judged this row"
  );
  assert.equal(
    row?.retryCount,
    0,
    "and the row's budget is not spent on the user's absence"
  );
  assert.equal(row?.status, "failed");
});

test("ISS-9793: a REJECTED getAccessToken charges the row nothing", async () => {
  const { posts, row } = await drivePersistentFailure({
    getAccessToken: () => Promise.reject(new Error("keychain locked")),
    retryAfter: null,
    windowMs: HALF_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    syncPlanPosts(posts).length,
    0,
    "the throw precedes the request, so no server judged this row either"
  );
  assert.equal(
    row?.retryCount,
    0,
    "a credential this desktop could not read is a property of the session, not of the bytes"
  );
  assert.equal(row?.status, "failed");
});

test("ISS-9793: past the stall ceiling the freeze HOLDS and the wall clock is the terminal", async () => {
  const { posts, row } = await drivePersistentFailure({
    respond: () => Promise.reject(new Error("fetch failed")),
    retryAfter: null,
    windowMs: 2 * TRANSCRIPT_LANE_STALL_CEILING_MS,
    tickMs: 5 * 60_000,
  });

  assert.equal(
    row?.retryCount,
    0,
    "the freeze is not bounded by the ceiling: no offline tick ever spent the row's budget"
  );
  assert.equal(
    posts.filter((post) => post.path === SKIP_PATH).length,
    1,
    "the terminal is reached exactly once, and from the wall clock rather than the ladder"
  );
  assert.equal(
    row?.status,
    "dead",
    "which the cloud acked — so past the ceiling the row DOES reach dead"
  );
});
