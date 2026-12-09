import { REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES } from "@repo/lib/security/transcript-line-limits";

export type TranscriptLine = string | { lineNumber: number };

const LF = 10;
const EMPTY_BYTES = new Uint8Array(0);
const TEXT_CHUNK = 64 * 1024;
const LIMIT = REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES;

export class TranscriptLineReader {
  private buffer = EMPTY_BYTES;
  private length = 0;
  private discarding = false;
  private lineNumber = 1;
  private readonly decoder = new TextDecoder("utf-8", { ignoreBOM: true });

  *splitChunkLines(chunk: Uint8Array): Generator<TranscriptLine> {
    for (let start = 0; start < chunk.length; ) {
      const newline = chunk.indexOf(LF, start);
      const end = newline < 0 ? chunk.length : newline;
      const size = end - start;
      if (this.discarding || this.length + size > LIMIT) {
        this.discarding = true;
        this.length = 0;
        this.buffer = EMPTY_BYTES;
        if (newline >= 0) {
          yield this.finishLine();
        }
      } else if (newline >= 0 && this.length === 0) {
        yield this.decode(chunk.subarray(start, end));
        this.lineNumber++;
      } else {
        this.append(chunk.subarray(start, end));
        if (newline >= 0) {
          yield this.finishLine();
        }
      }
      start = end + 1;
    }
  }

  *finish(): Generator<TranscriptLine> {
    if (this.discarding || this.length > 0) {
      yield this.finishLine();
    }
  }

  private append(bytes: Uint8Array): void {
    const needed = this.length + bytes.length;
    if (needed > this.buffer.length) {
      const next = new Uint8Array(
        Math.min(LIMIT, Math.max(needed, 1024, this.buffer.length * 2))
      );
      next.set(this.buffer.subarray(0, this.length));
      this.buffer = next;
    }
    this.buffer.set(bytes, this.length);
    this.length = needed;
  }

  private finishLine(): TranscriptLine {
    const result = this.discarding
      ? { lineNumber: this.lineNumber }
      : this.decode(this.buffer.subarray(0, this.length));
    this.discarding = false;
    this.length = 0;
    this.lineNumber++;
    return result;
  }

  private decode(bytes: Uint8Array): string {
    const text = this.decoder.decode(bytes);
    return this.lineNumber === 1 && text.charCodeAt(0) === 0xfe_ff
      ? text.slice(1)
      : text;
  }
}

export function* bufferedByteLines(
  bytes: Uint8Array
): Generator<TranscriptLine> {
  const reader = new TranscriptLineReader();
  yield* reader.splitChunkLines(bytes);
  yield* reader.finish();
}

export function* bufferedTextLines(text: string): Generator<TranscriptLine> {
  const encoder = new TextEncoder();
  const reader = new TranscriptLineReader();
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + TEXT_CHUNK, text.length);
    if (end < text.length) {
      const last = text.charCodeAt(end - 1);
      if (last >= 0xd8_00 && last <= 0xdb_ff) {
        end--;
      }
    }
    yield* reader.splitChunkLines(encoder.encode(text.slice(start, end)));
    start = end;
  }
  yield* reader.finish();
}
