"use client";

import type {
  TranscriptFileDescriptor,
  TranscriptForceArchiveResult,
} from "@repo/api/src/types/desktop-transcripts";
import { downloadBlob } from "@repo/app/shared/lib/download-utils";
import { createContext, type ReactNode, useContext } from "react";
import { TranscriptFetchError } from "../lib/parse-transcript";

export type TranscriptBytesSource = "cloud" | "local";

export type ResolvedTranscriptFetch =
  | {
      kind: "ready";
      url: string;
      source: TranscriptBytesSource;
    }
  | {
      kind: "oversized";
      byteSize: number;
      source: TranscriptBytesSource;
    };

export type ResolveFetchUrlInput = {
  sessionId: string;
  externalSessionId?: string;
  file: TranscriptFileDescriptor;
  maxAutoLoadBytes?: number;
  allowOversized?: boolean;
  signal?: AbortSignal;
};

export type ForceArchiveOversizedResult = TranscriptForceArchiveResult;

export type ForceArchiveOversizedInput = {
  externalSessionId: string;
  fileKey: string;
};

export type TranscriptBytesTransport = {
  resolveFetchUrl(
    input: ResolveFetchUrlInput
  ): Promise<ResolvedTranscriptFetch>;
  supportsLocalFallback: boolean;
  saveTranscript?: (
    input: TranscriptFileSave,
    selection: {
      sessionId: string;
      externalSessionId?: string;
      fileKey: string;
    }
  ) => Promise<void>;
  forceArchiveOversized?: (
    input: ForceArchiveOversizedInput
  ) => Promise<ForceArchiveOversizedResult>;
};

const defaultTranscriptBytesTransport: TranscriptBytesTransport = {
  supportsLocalFallback: false,
  resolveFetchUrl: ({ file }) => {
    if (!file.url) {
      return Promise.reject(
        new TranscriptFetchError(
          0,
          "Transcript is no longer available for reading."
        )
      );
    }
    return Promise.resolve({ kind: "ready", url: file.url, source: "cloud" });
  },
};

const TranscriptBytesTransportContext = createContext<TranscriptBytesTransport>(
  defaultTranscriptBytesTransport
);

export function TranscriptBytesTransportProvider({
  transport,
  children,
}: {
  transport: TranscriptBytesTransport;
  children: ReactNode;
}) {
  return (
    <TranscriptBytesTransportContext.Provider value={transport}>
      {children}
    </TranscriptBytesTransportContext.Provider>
  );
}

export function useTranscriptBytesTransport(): TranscriptBytesTransport {
  return useContext(TranscriptBytesTransportContext);
}

export type TranscriptFileSave = Extract<
  ResolvedTranscriptFetch,
  { kind: "ready" }
> & {
  filename: string;
};

export async function saveWebTranscript(
  { url, filename }: TranscriptFileSave,
  refreshUrl: () => Promise<string | null>
): Promise<void> {
  let response = await fetch(url);
  if (response.status === 403 || response.status === 404) {
    const refreshed = await refreshUrl();
    if (refreshed && refreshed !== url) {
      response = await fetch(refreshed);
    }
  }
  if (!response.ok) {
    throw new TranscriptFetchError(
      response.status,
      "Failed to download transcript."
    );
  }
  downloadBlob(await response.blob(), filename);
}
