import { z } from "zod";
import { TelemetryAttribute } from "./attributes";
import { TelemetrySchemaName } from "./schema-name";
import {
  boundedText,
  hasMaxCodePointLength,
  hasNoControlCharacters,
  TELEMETRY_UUID_PATTERN,
  TelemetryDurationMsMax,
  TelemetryTextMaxLength,
} from "./schema-primitives";

const HTTP_METHOD_PATTERN = /^[A-Z][A-Z0-9!#$%&'*+.^_`|~-]{0,31}$/;
const ERROR_TYPE_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$.]*$/;
const ARTIFACT_TOKEN_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const TRACE_ID_PATTERN = /^[0-9a-f]{32}$/;
const SPAN_ID_PATTERN = /^[0-9a-f]{16}$/;
const ZERO_TRACE_ID = "00000000000000000000000000000000";
const ZERO_SPAN_ID = "0000000000000000";
export const MAX_SPAN_LINKS = 32;
export const MAX_SPAN_NAME_LENGTH = 256;
export const MAX_SPAN_STATUS_MESSAGE_LENGTH = 1024;

export const SpanKind = {
  Internal: "internal",
  Server: "server",
  Client: "client",
  Producer: "producer",
  Consumer: "consumer",
} as const;

export type SpanKind = (typeof SpanKind)[keyof typeof SpanKind];

export const SpanStatusCode = {
  Unset: "unset",
  Ok: "ok",
  Error: "error",
} as const;

export type SpanStatusCode =
  (typeof SpanStatusCode)[keyof typeof SpanStatusCode];

const isPathOnlyUrlComponent = (value: string) => {
  if (!value.startsWith("/") || value.startsWith("//")) {
    return false;
  }
  if (value.includes("://") || value.includes("?") || value.includes("#")) {
    return false;
  }
  const firstSegment = value.slice(1).split("/")[0] ?? "";
  const colonIndex = firstSegment.indexOf(":");
  const atIndex = firstSegment.indexOf("@");
  if (colonIndex !== -1 && atIndex !== -1 && colonIndex < atIndex) {
    return false;
  }
  return hasNoControlCharacters(value);
};

export const UrlPathSchema = z
  .string()
  .min(1)
  .refine(
    (value) => hasMaxCodePointLength(value, TelemetryTextMaxLength.UrlPath),
    `must contain at most ${TelemetryTextMaxLength.UrlPath} Unicode code points`
  )
  .refine(isPathOnlyUrlComponent, "must be a path-only URL component");

export const SpanErrorSource = {
  RouteHandler: "route_handler",
  AuthWrapper: "auth_wrapper",
  Unattributed: "unattributed",
} as const;

export type SpanErrorSource =
  (typeof SpanErrorSource)[keyof typeof SpanErrorSource];

export const SpanErrorTypeSchema = boundedText(
  TelemetryTextMaxLength.ErrorType
).refine(
  (value) => ERROR_TYPE_PATTERN.test(value),
  "must be an identifier-shaped exception class or error code"
);

const artifactToken = (maxLength: number) =>
  boundedText(maxLength).refine(
    (value) => ARTIFACT_TOKEN_PATTERN.test(value),
    "must be an uppercase enum token"
  );

export const SpanTelemetrySchema = z
  .object({
    [TelemetryAttribute.HttpRequestMethod]: z
      .string()
      .regex(HTTP_METHOD_PATTERN),
    [TelemetryAttribute.HttpResponseStatusCode]: z
      .number()
      .int()
      .min(100)
      .max(599),
    [TelemetryAttribute.UrlPath]: UrlPathSchema,
    [TelemetryAttribute.DurationMs]: z
      .number()
      .int()
      .min(0)
      .max(TelemetryDurationMsMax),
    [TelemetryAttribute.CodeFunctionName]: boundedText(
      TelemetryTextMaxLength.CodeFunctionName
    ).optional(),
    [TelemetryAttribute.CodeFilePath]: boundedText(
      TelemetryTextMaxLength.CodeFilePath
    ).optional(),
    [TelemetryAttribute.CodeLineNumber]: z
      .number()
      .int()
      .min(1)
      .max(1_000_000)
      .optional(),
    [TelemetryAttribute.CodeColumnNumber]: z
      .number()
      .int()
      .min(0)
      .max(1_000_000)
      .optional(),
    [TelemetryAttribute.ErrorType]: SpanErrorTypeSchema.optional(),
    [TelemetryAttribute.AppErrorSource]: z.enum(SpanErrorSource).optional(),
    [TelemetryAttribute.AppOrganizationId]: boundedText(
      TelemetryTextMaxLength.AppOrganizationId
    ).optional(),
    [TelemetryAttribute.AppInstallationId]: boundedText(
      TelemetryTextMaxLength.AppInstallationId
    ).optional(),
    [TelemetryAttribute.AppClientVersion]: boundedText(
      TelemetryTextMaxLength.AppClientVersion
    ).optional(),
    [TelemetryAttribute.UserId]: z
      .string()
      .regex(TELEMETRY_UUID_PATTERN)
      .optional(),
    [TelemetryAttribute.ArtifactType]: artifactToken(
      TelemetryTextMaxLength.ArtifactType
    ).optional(),
    [TelemetryAttribute.ArtifactStatus]: artifactToken(
      TelemetryTextMaxLength.ArtifactStatus
    ).optional(),
    [TelemetryAttribute.SyncBatchId]: z
      .string()
      .regex(TELEMETRY_UUID_PATTERN)
      .optional(),
  })
  .strict();

export type SpanTelemetry = z.infer<typeof SpanTelemetrySchema>;

export const TraceIdSchema = z
  .string()
  .regex(TRACE_ID_PATTERN)
  .refine((value) => value !== ZERO_TRACE_ID, "must not be all zeroes");

export const SpanIdSchema = z
  .string()
  .regex(SPAN_ID_PATTERN)
  .refine((value) => value !== ZERO_SPAN_ID, "must not be all zeroes");

export const SpanLinkSchema = z
  .object({
    trace_id: TraceIdSchema,
    span_id: SpanIdSchema,
  })
  .strict();

export const SpanStatusSchema = z
  .object({
    code: z.enum(SpanStatusCode),
    message: boundedText(MAX_SPAN_STATUS_MESSAGE_LENGTH).optional(),
  })
  .strict();

export const SpanEnvelopeSchema = z
  .object({
    trace_id: TraceIdSchema,
    span_id: SpanIdSchema,
    parent_span_id: SpanIdSchema.optional(),
    name: boundedText(MAX_SPAN_NAME_LENGTH),
    kind: z.enum(SpanKind),
    status: SpanStatusSchema,
    duration_ms: z.number().int().min(0).max(TelemetryDurationMsMax),
    links: z.array(SpanLinkSchema).max(MAX_SPAN_LINKS).optional(),
    schema_name: z.enum(TelemetrySchemaName),
    attributes: z.record(z.string(), z.unknown()),
  })
  .strict();

export type SpanEnvelope = z.infer<typeof SpanEnvelopeSchema>;
