import { EventEmitter } from "node:events";
import type http from "node:http";
import { Readable } from "node:stream";
import type { GatewayRouter } from "../src/server/router.js";

export class TestResponse extends EventEmitter {
  statusCode = 200;
  finished = false;
  readonly headers = new Map<string, string | number | readonly string[]>();
  readonly chunks: Buffer[] = [];

  headersSent = false;

  setHeader(name: string, value: string | number | readonly string[]): void {
    this.headers.set(name.toLowerCase(), value);
  }

  destroy(): this {
    this.emit("close");
    return this;
  }

  end(
    chunk?: unknown,
    encodingOrCallback?: BufferEncoding | (() => void),
    callback?: () => void
  ): this {
    if (chunk != null && typeof chunk !== "function") {
      this.appendChunk(chunk, encodingOrCallback);
    }
    this.finished = true;
    this.emit("finish");
    endCallbackOf(chunk, encodingOrCallback, callback)?.();
    return this;
  }

  text(): string {
    return Buffer.concat(this.chunks).toString("utf-8");
  }

  json(): Record<string, unknown> {
    return JSON.parse(this.text()) as Record<string, unknown>;
  }

  private appendChunk(
    chunk: unknown,
    encodingOrCallback?: BufferEncoding | (() => void)
  ): void {
    if (typeof chunk === "string") {
      this.chunks.push(
        Buffer.from(
          chunk,
          typeof encodingOrCallback === "string" ? encodingOrCallback : "utf8"
        )
      );
      return;
    }
    if (Buffer.isBuffer(chunk)) {
      this.chunks.push(chunk);
      return;
    }
    if (chunk instanceof Uint8Array) {
      this.chunks.push(Buffer.from(chunk));
    }
  }
}

function endCallbackOf(
  chunk: unknown,
  encodingOrCallback: BufferEncoding | (() => void) | undefined,
  callback: (() => void) | undefined
): (() => void) | null {
  if (typeof chunk === "function") {
    return chunk as () => void;
  }
  if (typeof encodingOrCallback === "function") {
    return encodingOrCallback;
  }
  if (typeof callback === "function") {
    return callback;
  }
  return null;
}

export async function dispatchMockRequest(input: {
  router: GatewayRouter;
  method?: string;
  path: string;
  headers?: http.IncomingHttpHeaders;
  chunks?: Array<string | Buffer>;
  remoteAddress?: string;
}): Promise<TestResponse> {
  const request = Readable.from(input.chunks ?? []) as Readable & {
    method?: string;
    url?: string;
    headers: http.IncomingHttpHeaders;
    socket: { remoteAddress?: string };
  };
  request.method = input.method ?? "POST";
  request.url = input.path;
  request.headers = input.headers ?? {};
  request.socket = { remoteAddress: input.remoteAddress ?? "127.0.0.1" };

  const response = new TestResponse();
  await input.router.handle(
    request as unknown as http.IncomingMessage,
    response as unknown as http.ServerResponse
  );
  if (!response.finished) {
    await new Promise<void>((resolve) =>
      response.once("finish", () => resolve())
    );
  }
  return response;
}
