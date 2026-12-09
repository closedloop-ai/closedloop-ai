import { existsSync } from "node:fs";
import {
  TRANSCRIPT_ACCESS_FILE_KEY_PARAM,
  transcriptAccessResponseSchema,
} from "@repo/api/src/types/desktop-transcripts";
import { ORG_IDENTITY_HEADER } from "@repo/api/src/types/headers";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { z } from "zod";
import {
  TRANSCRIPT_CANCEL_CHANNEL,
  TRANSCRIPT_PREPARE_CHANNEL,
  type TranscriptCancelRequest,
  type TranscriptPrepareRequest,
  type TranscriptPrepareResult,
} from "../../shared/transcript-read-contract.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  buildTranscriptAppUrl,
  DEFAULT_TRANSCRIPT_CACHE_MAX_AGE_MS,
  DEFAULT_TRANSCRIPT_CACHE_MAX_TOTAL_BYTES,
  ensureTranscriptCached,
  evictTranscriptCache,
  isValidRawSha256,
  stageLocalTranscript,
  statLocalTranscriptSize,
} from "../transcript/transcript-read-cache.js";
import { unwrapApiEnvelope } from "../util/api-response-utils.js";
import { applyDesktopClientAttribution } from "../util/desktop-client-attribution-provider.js";

const ACCESS_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;

function buildDownloadSignal(cancelSignal: AbortSignal): AbortSignal {
  return AbortSignal.any([
    AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    cancelSignal,
  ]);
}

const transcriptPrepareRequestShape = {
  sessionId: z.string().min(1),
  externalSessionId: z.string().min(1).optional(),
  fileKey: z.string().min(1),
  maxAutoLoadBytes: z.number().int().positive().optional(),
  allowOversized: z.boolean().optional(),
  restoreLocalUrl: z.url().optional(),
  requestId: z.string().min(1).optional(),
} satisfies Record<keyof TranscriptPrepareRequest, z.ZodTypeAny>;

const transcriptPrepareRequestSchema: z.ZodType<TranscriptPrepareRequest> = z
  .object(transcriptPrepareRequestShape)
  .strict();

const transcriptCancelRequestShape = {
  requestId: z.string().min(1),
} satisfies Record<keyof TranscriptCancelRequest, z.ZodTypeAny>;

const transcriptCancelRequestSchema: z.ZodType<TranscriptCancelRequest> = z
  .object(transcriptCancelRequestShape)
  .strict();

export type TranscriptReadDeps = {
  isTrustedSender: (sender: WebContents) => boolean;
  getAccessToken: () => Promise<string | null>;
  getIdentity: () => { userId: string; organizationId: string } | null;
  resolveApiOrigin: () => string;
  cacheDir: string;
  getLocalTranscriptPath?: (
    externalSessionId: string,
    fileKey: string
  ) => Promise<string | null>;
  resolveTrustedTranscriptPath?: (candidate: string) => string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxTotalBytes?: number;
  maxAgeMs?: number;
};

type IpcMainLike = {
  handle: (
    channel:
      | typeof TRANSCRIPT_PREPARE_CHANNEL
      | typeof TRANSCRIPT_CANCEL_CHANNEL,
    listener: (
      event: IpcMainInvokeEvent,
      request: unknown
    ) => Promise<TranscriptPrepareResult> | Promise<void>
  ) => void;
};

function errorResult(message: string): TranscriptPrepareResult {
  return { kind: "error", message };
}

async function sweepTranscriptCache(
  deps: TranscriptReadDeps,
  protectedSha256?: string
): Promise<void> {
  try {
    await evictTranscriptCache({
      cacheDir: deps.cacheDir,
      maxTotalBytes:
        deps.maxTotalBytes ?? DEFAULT_TRANSCRIPT_CACHE_MAX_TOTAL_BYTES,
      maxAgeMs: deps.maxAgeMs ?? DEFAULT_TRANSCRIPT_CACHE_MAX_AGE_MS,
      now: (deps.now ?? Date.now)(),
      ...(protectedSha256 ? { protectedSha256 } : {}),
    });
  } catch (error) {
    gatewayLog.warn(
      "transcript-cache",
      `eviction sweep failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

async function tryLocalFallback(
  deps: TranscriptReadDeps,
  request: TranscriptPrepareRequest,
  cancelSignal: AbortSignal
): Promise<TranscriptPrepareResult | null> {
  const { getLocalTranscriptPath, resolveTrustedTranscriptPath } = deps;
  if (!(getLocalTranscriptPath && resolveTrustedTranscriptPath)) {
    return null;
  }
  const { externalSessionId } = request;
  if (!externalSessionId) {
    return null;
  }
  let candidate: string | null;
  try {
    candidate = await getLocalTranscriptPath(
      externalSessionId,
      request.fileKey
    );
  } catch {
    return null;
  }
  if (!candidate) {
    return null;
  }
  const trustedPath = resolveTrustedTranscriptPath(candidate);
  if (!trustedPath) {
    gatewayLog.warn("transcript-read", localFallbackRefusalMessage(candidate));
    return null;
  }
  const { maxAutoLoadBytes, allowOversized } = request;
  if (maxAutoLoadBytes != null && !allowOversized) {
    const byteSize = statLocalTranscriptSize(trustedPath);
    if (byteSize != null && byteSize > maxAutoLoadBytes) {
      return { kind: "oversized", byteSize, source: "local" };
    }
  }
  try {
    const { url, rawSha256 } = await stageLocalTranscript({
      cacheDir: deps.cacheDir,
      sourcePath: trustedPath,
      signal: buildDownloadSignal(cancelSignal),
      now: (deps.now ?? Date.now)(),
    });
    await sweepTranscriptCache(deps, rawSha256);
    if (request.restoreLocalUrl && request.restoreLocalUrl !== url) {
      return null;
    }
    return { kind: "ready", url, source: "local" };
  } catch (error) {
    gatewayLog.warn(
      "transcript-read",
      `local fallback staging failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return null;
  }
}

async function cloudFailureOrLocal(
  deps: TranscriptReadDeps,
  request: TranscriptPrepareRequest,
  cloudError: TranscriptPrepareResult,
  cancelSignal: AbortSignal
): Promise<TranscriptPrepareResult> {
  const local = await tryLocalFallback(deps, request, cancelSignal);
  return local ?? cloudError;
}

async function fetchTranscriptAccess(
  deps: TranscriptReadDeps,
  sessionId: string,
  fileKey: string,
  token: string
): Promise<z.infer<typeof transcriptAccessResponseSchema>> {
  const origin = deps.resolveApiOrigin();
  const originUrl = new URL(origin);
  const url = new URL(
    `/agent-sessions/${encodeURIComponent(sessionId)}/transcript`,
    origin
  );
  url.searchParams.set(TRANSCRIPT_ACCESS_FILE_KEY_PARAM, fileKey);
  if (url.origin !== originUrl.origin) {
    throw new Error("transcript access URL escaped the configured API origin");
  }

  const headers = new Headers();
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("accept", "application/json");
  const identity = deps.getIdentity();
  if (identity) {
    headers.set(ORG_IDENTITY_HEADER, identity.organizationId);
  }
  applyDesktopClientAttribution(headers);

  const doFetch = deps.fetchImpl ?? fetch;
  const response = await doFetch(url, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(ACCESS_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`transcript access failed (HTTP ${response.status})`);
  }
  const parsed = transcriptAccessResponseSchema.safeParse(
    unwrapApiEnvelope(await response.json())
  );
  if (!parsed.success) {
    throw new Error("transcript access response was malformed");
  }
  return parsed.data;
}

async function runPrepare(
  deps: TranscriptReadDeps,
  request: TranscriptPrepareRequest,
  cancelSignal: AbortSignal
): Promise<TranscriptPrepareResult> {
  const { sessionId, fileKey } = request;

  if (request.restoreLocalUrl) {
    return (
      (await tryLocalFallback(deps, request, cancelSignal)) ??
      errorResult("Transcript is not available for reading.")
    );
  }

  const token = await deps.getAccessToken();
  if (!token) {
    return cloudFailureOrLocal(
      deps,
      request,
      errorResult("Desktop is not signed in."),
      cancelSignal
    );
  }

  let access: z.infer<typeof transcriptAccessResponseSchema>;
  try {
    access = await fetchTranscriptAccess(deps, sessionId, fileKey, token);
  } catch (error) {
    return cloudFailureOrLocal(
      deps,
      request,
      errorResult(
        error instanceof Error
          ? error.message
          : "Failed to authorize transcript."
      ),
      cancelSignal
    );
  }

  const file = access.files.find((entry) => entry.fileKey === fileKey);
  if (!file) {
    return cloudFailureOrLocal(
      deps,
      request,
      errorResult("Transcript file not found."),
      cancelSignal
    );
  }
  if (!(file.url && file.rawSha256 && isValidRawSha256(file.rawSha256))) {
    return cloudFailureOrLocal(
      deps,
      request,
      errorResult("Transcript is not available for reading."),
      cancelSignal
    );
  }

  try {
    await ensureTranscriptCached({
      cacheDir: deps.cacheDir,
      rawSha256: file.rawSha256,
      signedUrl: file.url,
      fetchImpl: deps.fetchImpl ?? fetch,
      signal: buildDownloadSignal(cancelSignal),
      now: (deps.now ?? Date.now)(),
    });
  } catch (error) {
    return cloudFailureOrLocal(
      deps,
      request,
      errorResult(
        error instanceof Error
          ? error.message
          : "Failed to download transcript."
      ),
      cancelSignal
    );
  }

  await sweepTranscriptCache(deps, file.rawSha256);

  return {
    kind: "ready",
    url: buildTranscriptAppUrl(file.rawSha256),
    source: "cloud",
  };
}

type PrepareRegistry = Map<string, AbortController>;

async function prepareTranscript(
  deps: TranscriptReadDeps,
  rawRequest: unknown,
  registry: PrepareRegistry
): Promise<TranscriptPrepareResult> {
  const parsed = transcriptPrepareRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    return errorResult("Malformed transcript request.");
  }
  const request = parsed.data;

  const controller = new AbortController();
  const { requestId } = request;
  if (requestId) {
    registry.set(requestId, controller);
  }
  try {
    return await runPrepare(deps, request, controller.signal);
  } finally {
    if (requestId) {
      registry.delete(requestId);
    }
  }
}

function cancelTranscriptPrepare(
  registry: PrepareRegistry,
  rawRequest: unknown
): void {
  const parsed = transcriptCancelRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    return;
  }
  registry.get(parsed.data.requestId)?.abort();
}

export function registerTranscriptReadIpcHandler(
  ipcMain: IpcMainLike,
  deps: TranscriptReadDeps
): void {
  const registry: PrepareRegistry = new Map();
  ipcMain.handle(
    TRANSCRIPT_PREPARE_CHANNEL,
    (event, request): Promise<TranscriptPrepareResult> => {
      if (!deps.isTrustedSender(event.sender)) {
        throw new Error("untrusted sender");
      }
      return prepareTranscript(deps, request, registry);
    }
  );
  ipcMain.handle(TRANSCRIPT_CANCEL_CHANNEL, (event, request): Promise<void> => {
    if (!deps.isTrustedSender(event.sender)) {
      throw new Error("untrusted sender");
    }
    cancelTranscriptPrepare(registry, request);
    return Promise.resolve();
  });
}

export function localFallbackRefusalMessage(candidate: string): string {
  return existsSync(candidate)
    ? "local fallback refused: path failed the trusted-transcript-root check"
    : "local fallback skipped: the tracked transcript file is missing";
}
