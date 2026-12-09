import { DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES } from "@/app/desktop/route-helpers";

const STREAM_CHUNK_BYTES = 16_384;

export type CountedEndlessBody = {
  body: ReadableStream<Uint8Array>;
  bytesPulled: () => number;
  cancelled: () => boolean;
};

export function countedEndlessBody(
  capBytes: number = DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES
): CountedEndlessBody {
  const safetyCeiling = capBytes * 4;
  const chunk = new Uint8Array(STREAM_CHUNK_BYTES).fill(97);
  let bytesPulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (bytesPulled >= safetyCeiling) {
        controller.close();
        return;
      }
      bytesPulled += chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });
  return { body, bytesPulled: () => bytesPulled, cancelled: () => cancelled };
}

export function streamRequest(
  url: string,
  body: ReadableStream<Uint8Array>,
  headers: Record<string, string> = {}
): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
    duplex: "half",
  } as RequestInit);
}

export function maxPullForHandshakeCap(chunksPastCap = 1): number {
  return maxPullForCap(DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES, chunksPastCap);
}

export function maxPullForCap(capBytes: number, chunksPastCap = 1): number {
  return capBytes + STREAM_CHUNK_BYTES * chunksPastCap;
}

export function erroringBody(message: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error(message));
    },
  });
}

export function closingBody(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}
