import type { Env, MiddlewareHandler } from "hono";
import type { z } from "zod";
import { errorResponse, HttpServiceErrorCode } from "./errors";

export function jsonBody<S extends z.ZodType<object>>(
  schema: S,
  {
    anyContentType = false,
    code = HttpServiceErrorCode.InvalidBody,
  }: { anyContentType?: boolean; code?: string | null } = {}
): MiddlewareHandler<
  Env,
  string,
  { in: { json: z.input<S> }; out: { json: z.output<S> } }
> {
  return async (c, next) => {
    if (!(anyContentType || isJsonContentType(c.req.header("content-type")))) {
      return errorResponse(c, HTTP_BAD_REQUEST, code);
    }
    const parsed = schema.safeParse(parseJson(await c.req.text()));
    if (!parsed.success) {
      return errorResponse(c, HTTP_BAD_REQUEST, code);
    }
    c.req.addValidatedData("json", parsed.data);
    await next();
  };
}

function isJsonContentType(contentType: string | undefined): boolean {
  return contentType !== undefined && JSON_CONTENT_TYPE.test(contentType);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const JSON_CONTENT_TYPE =
  /^application\/([a-z-.]+\+)?json(;\s*[a-zA-Z0-9-]+=([^;]+))*$/;
const HTTP_BAD_REQUEST = 400;
