"use client";

import {
  TRANSCRIPT_ACCESS_FILE_KEY_PARAM,
  type TranscriptAccessResponse,
  type TranscriptAvailability,
  type TranscriptAvailabilitySummary,
  type TranscriptFileDescriptor,
} from "@repo/api/src/types/desktop-transcripts";
import type { ParsedTranscriptSession } from "@repo/app/shared/lib/session-trace/parsed-transcript";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApiClient } from "../../shared/api/use-api-client";
import {
  type ResolvedTranscriptFetch,
  saveWebTranscript,
  type TranscriptBytesSource,
  useTranscriptBytesTransport,
} from "../data-source/transcript-bytes-transport";
import {
  fetchAndParseTranscript,
  isCloudParseableHarness,
  type TranscriptDownloadProgress,
  TranscriptFetchError,
  TranscriptParseError,
} from "../lib/parse-transcript";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../lib/session-transcript-href";
import {
  missingTranscriptRefetchIntervalMs,
  TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS,
  TranscriptPollState,
  transcriptAccessStaleTimeMs,
  transcriptPollState,
} from "../lib/transcript-access-freshness";
import { agentSessionKeys } from "./agent-session-keys";

export const TRANSCRIPT_AUTO_LOAD_MAX_BYTES = 25 * 1024 * 1024;

const TRANSCRIPT_PARSED_STALE_MS = 60 * 60 * 1000;

function fetchTranscriptAccess(
  api: ReturnType<typeof useApiClient>,
  sessionId: string,
  fileKey: string
): Promise<TranscriptAccessResponse> {
  const query = new URLSearchParams({
    [TRANSCRIPT_ACCESS_FILE_KEY_PARAM]: fileKey,
  });
  return api.get<TranscriptAccessResponse>(
    `/agent-sessions/${sessionId}/transcript?${query.toString()}`
  );
}

function transcriptAccessQueryOptions(
  api: ReturnType<typeof useApiClient>,
  sessionId: string,
  fileKey: string
) {
  return queryOptions({
    queryKey: agentSessionKeys.transcriptAccess(sessionId, fileKey),
    queryFn: () => fetchTranscriptAccess(api, sessionId, fileKey),
    staleTime: (query) =>
      transcriptAccessStaleTimeMs(
        query.state.data,
        fileKey,
        query.state.dataUpdatedAt
      ),
  });
}

function localDescriptorFromSummary(
  summary: TranscriptAvailabilitySummary
): TranscriptFileDescriptor {
  return {
    fileKey: summary.fileKey,
    availability: summary.availability,
    url: null,
    byteSize: null,
    rawSha256: null,
    uploadedAt: summary.uploadedAt,
    lastObservedAt: null,
    permanentFailureReason: summary.permanentFailureReason,
  };
}

function resolveReadDescriptor(input: {
  cloudFiles: TranscriptFileDescriptor[] | undefined;
  fileKey: string;
  localTranscripts: readonly TranscriptAvailabilitySummary[] | undefined;
  supportsLocalFallback: boolean;
}): TranscriptFileDescriptor | undefined {
  const cloudFile = input.cloudFiles?.find(
    (entry) => entry.fileKey === input.fileKey
  );
  if (cloudFile) {
    return cloudFile;
  }
  if (input.supportsLocalFallback) {
    const summary = input.localTranscripts?.find(
      (entry) => entry.fileKey === input.fileKey
    );
    if (summary) {
      return localDescriptorFromSummary(summary);
    }
  }
  return undefined;
}

export function useTranscriptAccess(
  sessionId: string,
  options?: {
    enabled?: boolean;
    fileKey?: string;
    refetchWhileHidden?: boolean;
  }
) {
  const api = useApiClient();
  const fileKey = options?.fileKey ?? MAIN_TRANSCRIPT_FILE_KEY;
  const missingSinceRef = useRef<number | null>(null);
  return useQuery({
    ...transcriptAccessQueryOptions(api, sessionId, fileKey),
    enabled: Boolean(sessionId) && (options?.enabled ?? true),
    refetchInterval: (query) => {
      const pollState = transcriptPollState(query.state.data);
      if (pollState !== TranscriptPollState.Missing) {
        missingSinceRef.current = null;
        return pollState === TranscriptPollState.Pending
          ? TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS
          : false;
      }
      missingSinceRef.current ??= query.state.dataUpdatedAt;
      return missingTranscriptRefetchIntervalMs(
        query.state.dataUpdatedAt - missingSinceRef.current
      );
    },
    refetchIntervalInBackground: options?.refetchWhileHidden ?? false,
  });
}

type ParsedTranscriptResult =
  | {
      kind: "parsed";
      session: ParsedTranscriptSession | null;
      resolved: Extract<ResolvedTranscriptFetch, { kind: "ready" }>;
    }
  | { kind: "oversized"; byteSize: number };

function deriveDescriptorReadState(
  mainFile: TranscriptFileDescriptor | undefined,
  supportsLocalFallback: boolean
): { byteSize: number | null; isReadable: boolean; isCloudOversized: boolean } {
  const byteSize = mainFile?.byteSize ?? null;
  const isCloudReadable =
    Boolean(mainFile?.url) && Boolean(mainFile?.rawSha256);
  return {
    byteSize,
    isReadable: Boolean(mainFile) && (isCloudReadable || supportsLocalFallback),
    isCloudOversized:
      byteSize != null && byteSize > TRANSCRIPT_AUTO_LOAD_MAX_BYTES,
  };
}

function classifyTranscriptError(
  error: Error | null
): "fetch" | "parse" | undefined {
  if (!error) {
    return undefined;
  }
  return error instanceof TranscriptParseError ? "parse" : "fetch";
}

async function resolveAndParseTranscript(
  input: ResolveAndParseInput
): Promise<ParsedTranscriptResult> {
  const cached = await readAccessOrLocalSeed(input, input.loadAccess);
  try {
    return await parseFromAccess(input, cached);
  } catch (error) {
    if (
      input.transport.supportsLocalFallback ||
      !(error instanceof TranscriptFetchError && error.status === 403)
    ) {
      throw error;
    }
    const reread = await readAccessOrLocalSeed(input, input.reloadAccess);
    return await parseFromAccess(input, reread);
  }
}

type ResolveAndParseInput = {
  loadAccess: () => Promise<TranscriptAccessResponse>;
  reloadAccess: () => Promise<TranscriptAccessResponse>;
  transport: ReturnType<typeof useTranscriptBytesTransport>;
  sessionId: string;
  externalSessionId: string | undefined;
  fileKey: string;
  harness: string;
  allowOversized: boolean;
  localTranscripts: readonly TranscriptAvailabilitySummary[] | undefined;
  signal: AbortSignal | undefined;
  onSource: (source: TranscriptBytesSource) => void;
  onProgress: ((progress: TranscriptDownloadProgress) => void) | undefined;
};

async function readAccessOrLocalSeed(
  input: ResolveAndParseInput,
  read: () => Promise<TranscriptAccessResponse>
): Promise<TranscriptAccessResponse> {
  return await read().catch((error): TranscriptAccessResponse => {
    if (input.transport.supportsLocalFallback) {
      return { sessionId: input.sessionId, files: [] };
    }
    throw error;
  });
}

async function parseFromAccess(
  input: ResolveAndParseInput,
  fresh: TranscriptAccessResponse
): Promise<ParsedTranscriptResult> {
  const file = resolveReadDescriptor({
    cloudFiles: fresh.files,
    fileKey: input.fileKey,
    localTranscripts: input.localTranscripts,
    supportsLocalFallback: input.transport.supportsLocalFallback,
  });
  if (!file) {
    throw new TranscriptFetchError(
      0,
      "Transcript is no longer available for reading."
    );
  }
  const resolved = await input.transport.resolveFetchUrl({
    sessionId: input.sessionId,
    externalSessionId: input.externalSessionId,
    file,
    maxAutoLoadBytes: TRANSCRIPT_AUTO_LOAD_MAX_BYTES,
    allowOversized: input.allowOversized,
    signal: input.signal,
  });
  input.onSource(resolved.source);
  if (resolved.kind === "oversized") {
    return { kind: "oversized", byteSize: resolved.byteSize };
  }
  return await fetchTranscriptWithCacheMissRetry({
    ...input,
    file,
    resolved,
  });
}

async function fetchTranscriptWithCacheMissRetry(input: {
  transport: ReturnType<typeof useTranscriptBytesTransport>;
  sessionId: string;
  externalSessionId: string | undefined;
  file: TranscriptFileDescriptor;
  harness: string;
  allowOversized: boolean;
  resolved: Extract<ResolvedTranscriptFetch, { kind: "ready" }>;
  signal: AbortSignal | undefined;
  onSource: (source: TranscriptBytesSource) => void;
  onProgress: ((progress: TranscriptDownloadProgress) => void) | undefined;
}): Promise<ParsedTranscriptResult> {
  try {
    const session = await fetchAndParseTranscript({
      url: input.resolved.url,
      sessionId: input.sessionId,
      harness: input.harness,
      signal: input.signal,
      onProgress: input.onProgress,
    });
    return { kind: "parsed", session, resolved: input.resolved };
  } catch (error) {
    if (!(error instanceof TranscriptFetchError && error.status === 404)) {
      throw error;
    }
    const reResolved = await input.transport.resolveFetchUrl({
      sessionId: input.sessionId,
      externalSessionId: input.externalSessionId,
      file: input.file,
      maxAutoLoadBytes: TRANSCRIPT_AUTO_LOAD_MAX_BYTES,
      allowOversized: input.allowOversized,
      signal: input.signal,
    });
    input.onSource(reResolved.source);
    if (reResolved.kind === "oversized") {
      return { kind: "oversized", byteSize: reResolved.byteSize };
    }
    const session = await fetchAndParseTranscript({
      url: reResolved.url,
      sessionId: input.sessionId,
      harness: input.harness,
      signal: input.signal,
      onProgress: input.onProgress,
    });
    return { kind: "parsed", session, resolved: reResolved };
  }
}

export type UseSessionTranscriptOptions = {
  harness: string;
  externalSessionId?: string;
  fileKey?: string;
  localTranscripts?: readonly TranscriptAvailabilitySummary[];
  enabled?: boolean;
};

export type SessionTranscriptState = {
  access: TranscriptAccessResponse | undefined;
  mainFile: TranscriptFileDescriptor | undefined;
  availability: TranscriptAvailability | undefined;
  session: ParsedTranscriptSession | null | undefined;
  isAccessLoading: boolean;
  isParsing: boolean;
  isReadable: boolean;
  isLocalRead: boolean;
  transcriptSource: TranscriptBytesSource | undefined;
  isOversized: boolean;
  byteSize: number | null;
  isDeferredLoadRequested: boolean;
  isDownloadProgressEnabled: boolean;
  downloadProgress: TranscriptDownloadProgress | null;
  isUnsupportedHarness: boolean;
  error: Error | null;
  errorKind: "fetch" | "parse" | undefined;
  loadFullTranscript: () => void;
  saveTranscript?: () => Promise<void>;
  cancelLoad: () => void;
  retry: () => void;
};

export function useSessionTranscript(
  sessionId: string,
  options: UseSessionTranscriptOptions
): SessionTranscriptState {
  const api = useApiClient();
  const transport = useTranscriptBytesTransport();
  const queryClient = useQueryClient();

  const enabled = options.enabled ?? true;
  const fileKey = options.fileKey ?? MAIN_TRANSCRIPT_FILE_KEY;
  const [isDeferredLoadRequested, setDeferredLoadRequested] = useState(false);
  const { downloadProgress, reportProgress, resetProgress } =
    useThrottledDownloadProgress();

  const previousFileKeyRef = useRef(fileKey);
  if (previousFileKeyRef.current !== fileKey && isDeferredLoadRequested) {
    setDeferredLoadRequested(false);
  }
  previousFileKeyRef.current = fileKey;

  const access = useTranscriptAccess(sessionId, {
    enabled,
    fileKey,
    refetchWhileHidden: transport.supportsLocalFallback,
  });
  const mainFile = resolveReadDescriptor({
    cloudFiles: access.data?.files,
    fileKey,
    localTranscripts: options.localTranscripts,
    supportsLocalFallback: transport.supportsLocalFallback,
  });
  const availability = mainFile?.availability;
  const rawSha256 = mainFile?.rawSha256 ?? null;
  const isLocalRead =
    Boolean(mainFile) && rawSha256 === null && transport.supportsLocalFallback;
  const { byteSize, isReadable, isCloudOversized } = deriveDescriptorReadState(
    mainFile,
    transport.supportsLocalFallback
  );
  const isUnsupportedHarness = !isCloudParseableHarness(options.harness);

  const [transcriptSource, setTranscriptSource] = useState<
    TranscriptBytesSource | undefined
  >(undefined);

  const shouldParse =
    enabled &&
    isReadable &&
    !isUnsupportedHarness &&
    (!isCloudOversized || isDeferredLoadRequested);

  const parsedStaleTime = rawSha256 ? TRANSCRIPT_PARSED_STALE_MS : 0;

  const parsed = useQuery({
    queryKey: agentSessionKeys.transcriptFile(
      sessionId,
      fileKey,
      rawSha256 ?? ""
    ),
    queryFn: ({ signal }): Promise<ParsedTranscriptResult> =>
      resolveAndParseTranscript({
        loadAccess: () =>
          queryClient.fetchQuery(
            transcriptAccessQueryOptions(api, sessionId, fileKey)
          ),
        reloadAccess: () =>
          queryClient.fetchQuery({
            ...transcriptAccessQueryOptions(api, sessionId, fileKey),
            staleTime: 0,
          }),
        transport,
        sessionId,
        externalSessionId: options.externalSessionId,
        fileKey,
        harness: options.harness,
        allowOversized: isDeferredLoadRequested,
        localTranscripts: options.localTranscripts,
        signal,
        onSource: setTranscriptSource,
        onProgress: reportProgress,
      }),
    enabled: shouldParse,
    staleTime: parsedStaleTime,
    gcTime: 0,
    retry: false,
  });

  const parsedResult = parsed.data;
  const localOversizedBytes =
    parsedResult?.kind === "oversized" ? parsedResult.byteSize : null;
  const parsedSession =
    parsedResult?.kind === "parsed" ? parsedResult.session : undefined;
  const isOversized = isCloudOversized || localOversizedBytes != null;
  const effectiveByteSize = byteSize ?? localOversizedBytes;

  const refetchAccess = access.refetch;
  const refetchParsed = parsed.refetch;
  const parseWithoutAccess = transport.supportsLocalFallback;
  const retry = useCallback(() => {
    refetchAccess()
      .then((result) => {
        if (!result.isError || parseWithoutAccess) {
          return refetchParsed();
        }
      })
      .catch(() => undefined);
  }, [parseWithoutAccess, refetchAccess, refetchParsed]);

  const loadFullTranscript = useCallback(() => {
    resetProgress();
    setDeferredLoadRequested(true);
  }, [resetProgress]);

  const cancelLoad = useCallback(() => {
    queryClient
      .cancelQueries({
        queryKey: agentSessionKeys.transcriptFile(
          sessionId,
          fileKey,
          rawSha256 ?? ""
        ),
      })
      .catch(() => undefined);
    resetProgress();
    setDeferredLoadRequested(false);
  }, [queryClient, sessionId, fileKey, rawSha256, resetProgress]);

  const error =
    (access.error as Error | null) ?? (parsed.error as Error | null);
  const errorKind = classifyTranscriptError(error);

  const hasGatedLocalOversize =
    localOversizedBytes != null && isDeferredLoadRequested;
  useEffect(() => {
    if (hasGatedLocalOversize) {
      refetchParsed().catch(() => undefined);
    }
  }, [hasGatedLocalOversize, refetchParsed]);

  return {
    access: access.data,
    mainFile,
    availability,
    session: parsedSession,
    isAccessLoading: access.isLoading,
    isParsing: shouldParse && parsed.isFetching,
    isReadable,
    isLocalRead,
    transcriptSource: parsedSession ? transcriptSource : undefined,
    isOversized,
    byteSize: effectiveByteSize,
    isDeferredLoadRequested,
    isDownloadProgressEnabled: true,
    downloadProgress,
    isUnsupportedHarness,
    error,
    errorKind,
    loadFullTranscript,
    saveTranscript:
      parsedResult?.kind === "parsed" && parsedResult.resolved
        ? () => {
            const file = {
              ...parsedResult.resolved,
              filename: "transcript.jsonl",
            };
            if (transport.saveTranscript) {
              return transport.saveTranscript(file, {
                sessionId,
                externalSessionId: options.externalSessionId,
                fileKey,
              });
            }
            return saveWebTranscript(file, async () => {
              const refreshed = await refetchAccess();
              const archive = refreshed.data?.files.find(
                (candidate) => candidate.fileKey === fileKey
              );
              return rawSha256 && archive?.rawSha256 === rawSha256
                ? archive.url
                : null;
            });
          }
        : undefined,
    cancelLoad,
    retry,
  };
}

function progressBucket(progress: TranscriptDownloadProgress): number {
  return progress.total == null
    ? Math.floor(progress.loaded / (256 * 1024))
    : Math.floor((progress.loaded / progress.total) * 100);
}

function useThrottledDownloadProgress(): {
  downloadProgress: TranscriptDownloadProgress | null;
  reportProgress: (progress: TranscriptDownloadProgress) => void;
  resetProgress: () => void;
} {
  const [downloadProgress, setDownloadProgress] =
    useState<TranscriptDownloadProgress | null>(null);
  const bucketRef = useRef(-1);
  const reportProgress = useCallback((progress: TranscriptDownloadProgress) => {
    const isComplete =
      progress.total != null && progress.loaded >= progress.total;
    const bucket = progressBucket(progress);
    if (!isComplete && bucket === bucketRef.current) {
      return;
    }
    bucketRef.current = bucket;
    setDownloadProgress(progress);
  }, []);
  const resetProgress = useCallback(() => {
    bucketRef.current = -1;
    setDownloadProgress(null);
  }, []);
  return { downloadProgress, reportProgress, resetProgress };
}
