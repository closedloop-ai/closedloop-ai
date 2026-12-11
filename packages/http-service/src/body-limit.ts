import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { errorResponse, HttpServiceErrorCode } from "./errors";

export function internalBodyLimit({
  maxBytes,
  status = HTTP_PAYLOAD_TOO_LARGE,
  code = HttpServiceErrorCode.PayloadTooLarge,
}: {
  maxBytes: number;
  status?: ContentfulStatusCode;
  code?: string | null;
}): MiddlewareHandler {
  const limit = bodyLimit({
    maxSize: maxBytes,
    onError: (c) => errorResponse(c, status, code),
  });
  return (c, next) => {
    const { raw } = c.req;
    if (raw.body) {
      const init: RequestInit & { duplex: "half" } = {
        method: raw.method,
        headers: raw.headers,
        body: raw.body,
        signal: raw.signal,
        duplex: "half",
      };
      c.req.raw = new Request(raw.url, init);
    }
    return limit(c, next);
  };
}

const HTTP_PAYLOAD_TOO_LARGE = 413;
