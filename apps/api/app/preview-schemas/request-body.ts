import "server-only";

import type { z } from "zod";
import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";
import { type ParseBodyResult, parseBody } from "@/lib/route-utils";
import { PREVIEW_SCHEMA_REQUEST_MAX_BYTES } from "./constants";

export const PREVIEW_SCHEMA_REQUEST_BODY_OVER_CAP_EVENT =
  "preview_schemas_request_body_over_cap";

const overCapEvent = createThrottledMonitoredEvent();

export const previewSchemaRequestBodyOverCapThrottle = overCapEvent.throttle;

const PAYLOAD_TOO_LARGE_STATUS = 413;

export async function parsePreviewSchemaRequestBody<T extends z.ZodType>(
  request: Request,
  validator: T,
  maxBytes: number = PREVIEW_SCHEMA_REQUEST_MAX_BYTES
): Promise<ParseBodyResult<z.infer<T>>> {
  const result = await parseBody(request, validator, { maxBytes });
  overCapEvent.drainExpired(Date.now());
  if (result.errorResponse?.status === PAYLOAD_TOO_LARGE_STATUS) {
    const route = new URL(request.url).pathname;
    overCapEvent.report(
      route,
      {
        event: PREVIEW_SCHEMA_REQUEST_BODY_OVER_CAP_EVENT,
        payload: { route, maxBytes },
      },
      {}
    );
  }
  return result;
}
