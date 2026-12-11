import { redactSecrets } from "./redact-secrets";
import { REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES as transcriptLineLimit } from "./transcript-line-limits";
import {
  streamRedactedTranscript,
  type TranscriptStreamingOptions,
} from "./transcript-redaction-stream";

const NEWLINE = "\n";

export const REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES = transcriptLineLimit;

export type RedactedJsonlTranscriptByteAdapterOptions = {
  maxLineBytes?: number;
};

export type RedactedJsonlTranscriptFlushResult = {
  chunks: Uint8Array[];
  droppedPartial: boolean;
};

export class RedactedJsonlTranscriptLineTooLongError extends RangeError {
  readonly chunks: Uint8Array[];

  constructor(chunks: Uint8Array[] = []) {
    super("JSONL transcript line exceeds maximum byte length");
    this.name = "RedactedJsonlTranscriptLineTooLongError";
    this.chunks = chunks;
  }
}

export class RedactedJsonlTranscriptByteAdapter {
  private readonly decoder = new TextDecoder();
  private readonly encoder = new TextEncoder();
  private readonly maxLineBytes: number;
  private pendingByteLength = 0;
  private pendingText = "";

  constructor(options: RedactedJsonlTranscriptByteAdapterOptions = {}) {
    this.maxLineBytes =
      options.maxLineBytes ?? REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES;
    if (!Number.isSafeInteger(this.maxLineBytes) || this.maxLineBytes < 1) {
      throw new RangeError("Maximum JSONL transcript line bytes must be >= 1");
    }
  }

  write(chunk: Uint8Array): Uint8Array[] {
    return this.consumeText(this.decoder.decode(chunk, { stream: true }));
  }

  flush(): RedactedJsonlTranscriptFlushResult {
    const finalText = this.decoder.decode();
    const chunks = finalText ? this.consumeText(finalText) : [];
    const droppedPartial = this.pendingText.length > 0;
    this.pendingText = "";
    return { chunks, droppedPartial };
  }

  private consumeText(text: string): Uint8Array[] {
    if (!text) {
      return [];
    }

    this.pendingText += text;
    this.pendingByteLength += this.encoder.encode(text).byteLength;
    const chunks: Uint8Array[] = [];
    let lineStart = 0;
    let newlineIndex = this.pendingText.indexOf(NEWLINE, lineStart);

    while (newlineIndex !== -1) {
      const lineEnd = newlineIndex + 1;
      const completeLine = this.pendingText.slice(lineStart, lineEnd);
      const completeLineByteLength =
        this.encoder.encode(completeLine).byteLength;
      if (completeLineByteLength > this.maxLineBytes) {
        this.pendingText = "";
        this.pendingByteLength = 0;
        throw new RedactedJsonlTranscriptLineTooLongError(chunks);
      }
      chunks.push(this.encoder.encode(redactSecrets(completeLine)));
      this.pendingByteLength -= completeLineByteLength;
      lineStart = lineEnd;
      newlineIndex = this.pendingText.indexOf(NEWLINE, lineStart);
    }

    this.pendingText = this.pendingText.slice(lineStart);
    if (this.pendingByteLength > this.maxLineBytes) {
      this.pendingText = "";
      this.pendingByteLength = 0;
      throw new RedactedJsonlTranscriptLineTooLongError(chunks);
    }
    return chunks;
  }
}

export async function* redactJsonlTranscriptByteChunks(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  streaming?: TranscriptStreamingOptions
): AsyncGenerator<Uint8Array> {
  if (streaming) {
    yield* streamRedactedTranscript(chunks, streaming);
    return;
  }
  const adapter = new RedactedJsonlTranscriptByteAdapter();
  for await (const chunk of chunks) {
    yield* adapter.write(chunk);
  }
  yield* adapter.flush().chunks;
}
