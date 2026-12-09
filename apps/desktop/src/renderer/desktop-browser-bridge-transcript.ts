import { z } from "zod";
import type {
  TranscriptPrepareRequest,
  TranscriptPrepareResult,
} from "../shared/transcript-read-contract.js";
import { base64ToBytes, bytesToBase64 } from "./shared/bytes-base64";

export function projectTranscriptPrepare(
  prepare: (request: unknown) => unknown,
  fetchPrepared: (url: string) => Promise<Response> = (url) =>
    globalThis.fetch(url)
): (request: unknown, onChunk: unknown) => Promise<BridgedTranscriptResult> {
  return async (request, onChunk) => {
    if (typeof onChunk !== "function") {
      throw new Error("Desktop browser bridge transcript read is invalid");
    }
    const prepared = hostPrepareResultSchema.safeParse(await prepare(request));
    if (!prepared.success) {
      throw new Error("Desktop browser bridge transcript result is invalid");
    }
    if (prepared.data.kind !== "ready") {
      return prepared.data;
    }
    const response = await fetchPrepared(prepared.data.url);
    if (!response.ok) {
      throw new Error(
        `Desktop browser bridge could not read the prepared transcript (HTTP ${response.status})`
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    for (
      let offset = 0;
      offset < bytes.byteLength;
      offset += TRANSCRIPT_CHUNK_BYTES
    ) {
      onChunk(
        bytesToBase64(bytes.subarray(offset, offset + TRANSCRIPT_CHUNK_BYTES))
      );
    }
    return {
      byteLength: bytes.byteLength,
      kind: "ready",
      source: prepared.data.source,
    };
  };
}

export function applyBrowserClientTranscriptApi(
  desktopApi: Record<string, unknown>
): void {
  const bridged = desktopApi.prepareTranscript;
  if (typeof bridged !== "function") {
    return;
  }
  const liveUrls: string[] = [];
  desktopApi.prepareTranscript = async (
    request: TranscriptPrepareRequest
  ): Promise<TranscriptPrepareResult> => {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const answer = bridgedResultSchema.safeParse(
      await bridged(request, (chunk: unknown) => {
        if (typeof chunk === "string") {
          chunks.push(base64ToBytes(chunk));
        }
      })
    );
    if (!answer.success) {
      throw new Error("Desktop browser bridge transcript result is invalid");
    }
    if (answer.data.kind !== "ready") {
      return answer.data;
    }
    const blob = new Blob(chunks);
    if (blob.size !== answer.data.byteLength) {
      throw new Error("Desktop browser bridge transcript arrived incomplete");
    }
    const url = globalThis.URL.createObjectURL(blob);
    retainObjectUrl(liveUrls, url);
    return { kind: "ready", source: answer.data.source, url };
  };
}

function retainObjectUrl(liveUrls: string[], url: string): void {
  liveUrls.push(url);
  while (liveUrls.length > LIVE_TRANSCRIPT_URL_LIMIT) {
    const expired = liveUrls.shift();
    if (expired) {
      globalThis.URL.revokeObjectURL(expired);
    }
  }
}

const TRANSCRIPT_CHUNK_BYTES = 1024 * 1024;
const LIVE_TRANSCRIPT_URL_LIMIT = 16;

const sourceSchema = z.enum(["cloud", "local"]);
const oversizedSchema = z.object({
  byteSize: z.number().int().nonnegative(),
  kind: z.literal("oversized"),
  source: sourceSchema,
});
const errorSchema = z.object({
  kind: z.literal("error"),
  message: z.string(),
});
const hostPrepareResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready"), source: sourceSchema, url: z.string() }),
  oversizedSchema,
  errorSchema,
]);
const bridgedResultSchema = z.discriminatedUnion("kind", [
  z.object({
    byteLength: z.number().int().nonnegative(),
    kind: z.literal("ready"),
    source: sourceSchema,
  }),
  oversizedSchema,
  errorSchema,
]);

type BridgedTranscriptResult = z.infer<typeof bridgedResultSchema>;
