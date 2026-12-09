import type {
  ResolvedTranscriptFetch,
  TranscriptBytesTransport,
} from "@repo/app/agents/data-source/transcript-bytes-transport";
import { TranscriptBytesTransportProvider } from "@repo/app/agents/data-source/transcript-bytes-transport";
import { TranscriptFetchError } from "@repo/app/agents/lib/parse-transcript";
import type { ReactNode } from "react";
import {
  type TranscriptPrepareRequest,
  type TranscriptPrepareResult,
  TranscriptSaveResult,
} from "../../shared/transcript-read-contract.js";

function mapPrepareResult(
  result: TranscriptPrepareResult
): ResolvedTranscriptFetch {
  if (result.kind === "error") {
    throw new TranscriptFetchError(0, result.message);
  }
  if (result.kind === "oversized") {
    return {
      kind: "oversized",
      byteSize: result.byteSize,
      source: result.source,
    };
  }
  return { kind: "ready", url: result.url, source: result.source };
}

const desktopTranscriptBytesTransport: TranscriptBytesTransport = {
  supportsLocalFallback: true,
  saveTranscript: async ({ url, source }, selection) => {
    const save = window.desktopApi?.saveTranscript;
    if (typeof save !== "function") {
      throw new TranscriptFetchError(
        0,
        "The desktop transcript bridge is unavailable."
      );
    }
    if ((await save({ url })) !== TranscriptSaveResult.CacheMiss) {
      return;
    }
    const restored = await prepareDesktopTranscript({
      ...selection,
      allowOversized: true,
      ...(source === "local" ? { restoreLocalUrl: url } : {}),
    });
    if (
      restored.kind !== "ready" ||
      restored.url !== url ||
      restored.source !== source ||
      (await save({ url: restored.url })) === TranscriptSaveResult.CacheMiss
    ) {
      throw new TranscriptFetchError(
        0,
        "Transcript is not available for reading."
      );
    }
  },
  forceArchiveOversized: async (input) => {
    const force = window.desktopApi?.forceArchiveTranscript;
    if (typeof force !== "function") {
      return { kind: "unavailable" };
    }
    return await force({
      externalSessionId: input.externalSessionId,
      fileKey: input.fileKey,
    });
  },
  resolveFetchUrl: ({ file, signal, ...selection }) =>
    prepareDesktopTranscript({ ...selection, fileKey: file.fileKey }, signal),
};

export function DesktopTranscriptTransportProvider({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <TranscriptBytesTransportProvider
      transport={desktopTranscriptBytesTransport}
    >
      {children}
    </TranscriptBytesTransportProvider>
  );
}

async function prepareDesktopTranscript(
  {
    sessionId,
    externalSessionId,
    fileKey,
    maxAutoLoadBytes,
    allowOversized,
    restoreLocalUrl,
  }: Omit<TranscriptPrepareRequest, "requestId">,
  signal?: AbortSignal
): Promise<ResolvedTranscriptFetch> {
  const prepare = window.desktopApi?.prepareTranscript;
  if (typeof prepare !== "function") {
    throw new TranscriptFetchError(
      0,
      "The desktop transcript bridge is unavailable."
    );
  }
  if (signal?.aborted) {
    throw new TranscriptFetchError(0, "Transcript load was cancelled.");
  }
  const requestId = crypto.randomUUID();
  const cancel = window.desktopApi?.cancelTranscriptPrepare;
  const onAbort = () => {
    cancel?.({ requestId }).catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const result = await prepare({
      sessionId,
      requestId,
      ...(externalSessionId ? { externalSessionId } : {}),
      fileKey,
      ...(maxAutoLoadBytes == null ? {} : { maxAutoLoadBytes }),
      ...(allowOversized ? { allowOversized } : {}),
      ...(restoreLocalUrl ? { restoreLocalUrl } : {}),
    });
    return mapPrepareResult(result);
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}
