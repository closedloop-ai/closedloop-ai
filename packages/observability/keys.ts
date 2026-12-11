import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";
import { logMinLevelSchema, logSampleRateSchema } from "./log-emit-rule";

export const keys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    server: {
      DD_API_KEY: z.string().min(1).optional(),
      DD_SITE: z.string().min(1).optional(),
      DD_SERVICE: z.string().min(1).optional(),
      DD_ENV: z.string().min(1).optional(),
      DD_LOGS_MIN_LEVEL: logMinLevelSchema.optional(),
      DD_LOGS_SAMPLE_RATE: logSampleRateSchema.optional(),
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: otlpTracesEndpointSchema.optional(),
      OTEL_EXPORTER_OTLP_TRACES_HEADERS: otlpTracesHeadersSchema.optional(),
    },
    client: {},
    runtimeEnv: {
      DD_API_KEY: process.env.DD_API_KEY,
      DD_SITE: process.env.DD_SITE,
      DD_SERVICE: process.env.DD_SERVICE,
      DD_ENV: process.env.DD_ENV,
      DD_LOGS_MIN_LEVEL: process.env.DD_LOGS_MIN_LEVEL,
      DD_LOGS_SAMPLE_RATE: process.env.DD_LOGS_SAMPLE_RATE,
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
        process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
      OTEL_EXPORTER_OTLP_TRACES_HEADERS:
        process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS,
    },
  });

const HTTP_PROTOCOL = /^https?$/;
// RFC 9110 `token`, the characters an HTTP field name may hold.
const HTTP_FIELD_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Outside RFC 9110 field-value octets; Node refuses to send such a header.
const HTTP_FIELD_VALUE_INVALID = /[^\t\x20-\x7e\x80-\xff]/;

/** ISS-14430: a generic OTLP/HTTP traces destination (tracing/config.ts). */
export const otlpTracesEndpointSchema = z.url({ protocol: HTTP_PROTOCOL });

/**
 * ISS-14430: the OpenTelemetry headers format, `name=value` pairs joined by
 * commas with percent-encoded values (e.g. `Authorization=Basic%20<base64>`).
 * A pair with no name or no value is refused rather than skipped, because
 * dropping the credential would only show up as an export the destination
 * rejects. Issues never echo the value: it is a credential.
 */
export const otlpTracesHeadersSchema = z.string().transform((raw, ctx) => {
  const pairs: [string, string][] = [];
  for (const entry of raw.split(",")) {
    const separator = entry.indexOf("=");
    const name = entry.slice(0, separator).trim();
    const value = decodeHeaderValue(entry.slice(separator + 1).trim());
    if (
      separator === -1 ||
      !HTTP_FIELD_NAME.test(name) ||
      !value ||
      HTTP_FIELD_VALUE_INVALID.test(value)
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "each header must be name=value, with a valid name and a non-empty percent-encoded value",
      });
      return z.NEVER;
    }
    pairs.push([name, value]);
  }
  // fromEntries defines own properties, so a `__proto__` name cannot reach
  // the prototype.
  return Object.fromEntries(pairs);
});

function decodeHeaderValue(encoded: string): string | undefined {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return;
  }
}
