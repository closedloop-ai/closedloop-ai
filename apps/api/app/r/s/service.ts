import { gunzipSync, gzipSync } from "node:zlib";
import { keys as analyticsKeys } from "@repo/analytics/keys";
import { isUuidV4 } from "@repo/api/src/types/onboarding-analytics";
import { isDesktopSessionToken } from "@repo/auth/desktop-session-jwt";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { resolveDesktopSessionContext } from "@/lib/auth/desktop-session-auth";
import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";

export const DESKTOP_REPLAY_REQUEST_MAX_BYTES = 4 * 1024 * 1024;

export const DESKTOP_REPLAY_DECODED_MAX_BYTES = 64 * 1024 * 1024;

export const POSTHOG_GZIP_COMPRESSION = "gzip-js";

export const DesktopReplayRejection = {
  OverCap: "over_cap",
  DecodedOverCap: "decoded_over_cap",
  UnsupportedCompression: "unsupported_compression",
  Undecodable: "undecodable",
  InvalidBatch: "invalid_batch",
  OverBudget: "over_budget",
} as const;
export type DesktopReplayRejection =
  (typeof DesktopReplayRejection)[keyof typeof DesktopReplayRejection];

export type DesktopReplaySnapshotMeasurement = {
  wireBytes: number;
  decodedBytes: number;
  compression: string;
  events: number;
  snapshotItems: number;
  replaySessionId: string;
  sessionCount: number;
  firstEventAt: number | null;
  lastEventAt: number | null;
};

const snapshotEventSchema = z.object({
  event: z.literal("$snapshot"),
  uuid: z.string().optional(),
  timestamp: z.string().optional(),
  offset: z.number().optional(),
  properties: z.looseObject({
    distinct_id: z.string().refine(isUuidV4),
    $session_id: z.string().min(1).max(128),
    $snapshot_data: z.array(
      z.looseObject({ timestamp: z.number().optional() })
    ),
  }),
});

const snapshotBatchSchema = z
  .array(snapshotEventSchema)
  .min(1)
  .refine((batch) =>
    batch.every(
      ({ properties }) =>
        properties.distinct_id === batch[0].properties.distinct_id
    )
  );

export type DesktopReplaySnapshotBatch = z.infer<typeof snapshotBatchSchema>;

export const desktopReplaySnapshotService = {
  measure(
    body: Buffer,
    compression: string | null
  ):
    | {
        ok: true;
        batch: DesktopReplaySnapshotBatch;
        measurement: DesktopReplaySnapshotMeasurement;
      }
    | { ok: false; reason: DesktopReplayRejection } {
    const decoded = decodeBatch(body, compression);
    if (!decoded.ok) {
      return decoded;
    }
    let parsed: DesktopReplaySnapshotBatch;
    try {
      const result = snapshotBatchSchema.safeParse(JSON.parse(decoded.text));
      if (!result.success) {
        return { ok: false, reason: DesktopReplayRejection.InvalidBatch };
      }
      parsed = result.data;
    } catch {
      return { ok: false, reason: DesktopReplayRejection.Undecodable };
    }
    return {
      ok: true,
      batch: parsed,
      measurement: {
        wireBytes: body.byteLength,
        decodedBytes: Buffer.byteLength(decoded.text),
        compression: compression ?? "none",
        ...summarizeBatch(parsed),
      },
    };
  },

  consumeInstallBudget(
    distinctId: string,
    wireBytes: number,
    now = Date.now()
  ): boolean {
    return (
      desktopReplayInstallRequestBudget.attempt(distinctId, now) &&
      desktopReplayInstallByteBudget.attempt(distinctId, now, wireBytes)
    );
  },

  async resolveSignedInDistinctId(
    bearerToken: string | null
  ): Promise<string | null> {
    if (!(bearerToken && isDesktopSessionToken(bearerToken))) {
      return null;
    }
    try {
      const resolved = await resolveDesktopSessionContext(bearerToken);
      return resolved?.user.clerkId || null;
    } catch (error) {
      log.warn(DESKTOP_REPLAY_IDENTITY_UNRESOLVED_EVENT, {
        error: parseError(error),
      });
      return null;
    }
  },

  async forward(
    batch: DesktopReplaySnapshotBatch,
    signedInDistinctId: string | null
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        reason: DesktopReplayForwardFailure;
        error: unknown;
        upstreamStatus?: number;
      }
  > {
    const { NEXT_PUBLIC_POSTHOG_KEY: token, NEXT_PUBLIC_POSTHOG_HOST: host } =
      analyticsKeys();
    if (!token) {
      return {
        ok: false,
        reason: DesktopReplayForwardFailure.Unconfigured,
        error: new Error("NEXT_PUBLIC_POSTHOG_KEY is unset"),
      };
    }
    const tokened = batch.map((event) => ({
      ...event,
      properties: {
        ...event.properties,
        token,
        ...(signedInDistinctId ? { distinct_id: signedInDistinctId } : {}),
      },
    }));
    const base = (host ?? POSTHOG_DEFAULT_INGEST_HOST).replace(
      TRAILING_SLASHES,
      ""
    );
    try {
      const response = await fetch(
        `${base}/s/?compression=${POSTHOG_GZIP_COMPRESSION}`,
        {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: new Uint8Array(gzipSync(JSON.stringify(tokened))),
          signal: AbortSignal.timeout(POSTHOG_FORWARD_TIMEOUT_MS),
        }
      );
      return response.ok
        ? { ok: true }
        : {
            ok: false,
            reason: DesktopReplayForwardFailure.Refused,
            error: new Error(`PostHog answered ${response.status}`),
            upstreamStatus: response.status,
          };
    } catch (error) {
      return {
        ok: false,
        reason: DesktopReplayForwardFailure.Unreachable,
        error,
      };
    }
  },
};

function decodeBatch(
  body: Buffer,
  compression: string | null
): { ok: true; text: string } | { ok: false; reason: DesktopReplayRejection } {
  if (compression === null) {
    return { ok: true, text: body.toString("utf8") };
  }
  if (compression !== POSTHOG_GZIP_COMPRESSION) {
    return { ok: false, reason: DesktopReplayRejection.UnsupportedCompression };
  }
  try {
    return {
      ok: true,
      text: gunzipSync(body, {
        maxOutputLength: DESKTOP_REPLAY_DECODED_MAX_BYTES,
      }).toString("utf8"),
    };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof RangeError
          ? DesktopReplayRejection.DecodedOverCap
          : DesktopReplayRejection.Undecodable,
    };
  }
}

function summarizeBatch(
  batch: DesktopReplaySnapshotBatch
): Pick<
  DesktopReplaySnapshotMeasurement,
  | "events"
  | "snapshotItems"
  | "replaySessionId"
  | "sessionCount"
  | "firstEventAt"
  | "lastEventAt"
> {
  const sessionIds = new Set<string>();
  let snapshotItems = 0;
  let firstEventAt: number | null = null;
  let lastEventAt: number | null = null;
  for (const { properties } of batch) {
    sessionIds.add(properties.$session_id);
    snapshotItems += properties.$snapshot_data.length;
    for (const { timestamp } of properties.$snapshot_data) {
      if (timestamp === undefined) {
        continue;
      }
      firstEventAt = Math.min(firstEventAt ?? timestamp, timestamp);
      lastEventAt = Math.max(lastEventAt ?? timestamp, timestamp);
    }
  }
  return {
    events: batch.length,
    snapshotItems,
    replaySessionId: batch[0].properties.$session_id,
    sessionCount: sessionIds.size,
    firstEventAt,
    lastEventAt,
  };
}

export const DESKTOP_REPLAY_INSTALL_MAX_BYTES_PER_WINDOW =
  DESKTOP_REPLAY_REQUEST_MAX_BYTES;

export const DESKTOP_REPLAY_INSTALL_MAX_REQUESTS_PER_WINDOW = 40;

export const POSTHOG_DEFAULT_INGEST_HOST = "https://us.i.posthog.com";

export const POSTHOG_FORWARD_TIMEOUT_MS = 10_000;

export const DesktopReplayForwardFailure = {
  Unconfigured: "posthog_unconfigured",
  Refused: "posthog_refused",
  Unreachable: "posthog_unreachable",
} as const;
export type DesktopReplayForwardFailure =
  (typeof DesktopReplayForwardFailure)[keyof typeof DesktopReplayForwardFailure];

export const desktopReplayInstallRequestBudget = new FixedWindowRateLimiter({
  maxRequests: DESKTOP_REPLAY_INSTALL_MAX_REQUESTS_PER_WINDOW,
});
export const desktopReplayInstallByteBudget = new FixedWindowRateLimiter({
  maxRequests: DESKTOP_REPLAY_INSTALL_MAX_BYTES_PER_WINDOW,
});

const TRAILING_SLASHES = /\/+$/;

export const DESKTOP_REPLAY_IDENTITY_UNRESOLVED_EVENT =
  "desktop_replay_identity_unresolved";
