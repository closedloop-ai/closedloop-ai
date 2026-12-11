import type { Duplex } from "node:stream";
import type {
  onAuthenticatePayload,
  onUpgradePayload,
} from "@hocuspocus/server";
import { log } from "@repo/observability/log";
import { DESKTOP_RENDERER_ORIGIN } from "@repo/realtime-contract/desktop-renderer-origin";
import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import type { Revocations } from "@repo/realtime-contract/revocations";
import type { RealtimeTokenPublicKeys } from "@repo/realtime-contract/token";
import { z } from "zod";
import {
  authorizeConnection,
  DocSyncAuthError,
  type DocSyncAuthErrorCode,
} from "./authorize";

export const DOC_SYNC_AUTH_REFUSED_EVENT = "doc_sync.auth_refused";
export const DOC_SYNC_AUTH_REFUSED_SUPPRESSED_EVENT =
  "doc_sync.auth_refused_suppressed";

export const docSyncConnectionContextSchema = z.object({
  userId: z.string(),
  orgId: z.string(),
  tokenIssuedAt: z.number(),
});
export type DocSyncConnectionContext = z.infer<
  typeof docSyncConnectionContextSchema
>;

export function authenticateWithToken(
  publicKeys: RealtimeTokenPublicKeys,
  {
    revocations,
    refusalLogLimit = DEFAULT_REFUSAL_LOG_LIMIT,
    now = Date.now,
    isDeleted = () => Promise.resolve(false),
  }: {
    revocations: Pick<Revocations, "covers">;
    refusalLogLimit?: RefusalLogLimit;
    now?: () => number;
    isDeleted?: (documentName: string) => Promise<boolean>;
  }
) {
  const logRefusal = rateLimitedRefusalLog(refusalLogLimit, now);
  return async ({
    token,
    documentName,
    connectionConfig,
  }: Pick<
    onAuthenticatePayload,
    "token" | "documentName" | "connectionConfig"
  >): Promise<DocSyncConnectionContext> => {
    try {
      const principal = await authorizeConnection(
        token,
        documentName,
        publicKeys,
        revocations
      );
      if (await isDeleted(documentName)) {
        throw new DocSyncAuthError(RealtimeErrorCode.Unauthorized);
      }
      connectionConfig.readOnly = principal.readOnly;
      return {
        userId: principal.userId,
        orgId: principal.orgId,
        tokenIssuedAt: principal.tokenIssuedAt,
      };
    } catch (error) {
      if (error instanceof DocSyncAuthError) {
        logRefusal(documentName, error.code);
      }
      throw error;
    }
  };
}

export function refuseDisallowedOrigin(allowedOrigins: readonly string[]) {
  return ({
    request,
    socket,
  }: Pick<onUpgradePayload, "request" | "socket">): Promise<void> => {
    const origin = request.headers.origin;
    if (
      origin === undefined ||
      origin === DESKTOP_RENDERER_ORIGIN ||
      allowedOrigins.includes(origin)
    ) {
      return Promise.resolve();
    }
    answerUpgrade(socket, FORBIDDEN_UPGRADE_RESPONSE);
    return Promise.reject();
  };
}

const FORBIDDEN_UPGRADE_RESPONSE =
  "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";

type RefusalLogLimit = { maxPerWindow: number; windowMs: number };

const DEFAULT_REFUSAL_LOG_LIMIT: RefusalLogLimit = {
  maxPerWindow: 20,
  windowMs: 60_000,
};

function rateLimitedRefusalLog(
  { maxPerWindow, windowMs }: RefusalLogLimit,
  now: () => number
): (documentName: string, code: DocSyncAuthErrorCode) => void {
  let windowStart = Number.NEGATIVE_INFINITY;
  let logged = 0;
  let suppressed = 0;
  let summaryTimer: ReturnType<typeof setTimeout> | undefined;

  const endWindow = () => {
    clearTimeout(summaryTimer);
    summaryTimer = undefined;
    if (suppressed > 0) {
      log.info("Doc sync connection refusals suppressed", {
        event: DOC_SYNC_AUTH_REFUSED_SUPPRESSED_EVENT,
        suppressedCount: suppressed,
        windowMs,
      });
    }
    windowStart = Number.NEGATIVE_INFINITY;
    logged = 0;
    suppressed = 0;
  };

  return (documentName, code) => {
    const at = now();
    if (at - windowStart >= windowMs) {
      endWindow();
      windowStart = at;
    }
    if (logged < maxPerWindow) {
      logged += 1;
      log.info("Doc sync connection refused", {
        event: DOC_SYNC_AUTH_REFUSED_EVENT,
        documentName,
        code,
      });
      return;
    }
    suppressed += 1;
    summaryTimer ??= setTimeout(endWindow, windowStart + windowMs - at).unref();
  };
}

export function answerUpgrade(socket: Duplex, response: string): void {
  socket.on("error", () => socket.destroy());
  socket.end(response, () => socket.destroy());
}
