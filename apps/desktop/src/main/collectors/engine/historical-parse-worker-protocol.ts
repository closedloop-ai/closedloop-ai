import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import { z } from "zod";
import { safeStorageTokenCountSchema } from "../../cost/token-counts.js";
import {
  type ParsePolicy,
  parsePolicySchema,
} from "../../parse-policy/parse-policy.js";
import type {
  OpencodeWithheldSubagentReport,
  OpencodeWithheldSubagentRoot,
} from "../opencode/opencode-withheld-subagents.js";
import {
  deriveEndedOnUnrecoveredError,
  type Harness,
  HarnessValues,
  type NormalizedSession,
} from "../types.js";
import type { HistoricalParseResult } from "./historical-parse-source.js";
import {
  boundedDiagnosticText,
  summarizeHistoricalWorkerResponseIssues,
} from "./historical-parse-worker-diagnostics.js";
import { HistoricalParseWorkerLimits } from "./historical-parse-worker-limits-and-clamping.js";
import {
  type ClampedWorkerSessions,
  clampSessionsForWorkerResponse,
  summarizeWorkerResponsePayload,
} from "./historical-parse-worker-response-budget.js";
import {
  assertWorkerSchemaKeysCovered,
  normalizedSessionSchema,
  nullableShortTextSchema,
  parseQualitySchema,
} from "./historical-parse-worker-session-schema.js";

const MAX_WORKER_SESSIONS_PER_SOURCE =
  HistoricalParseWorkerLimits.maxWorkerSessionsPerSource;
const MAX_SESSION_ARRAY_ITEMS =
  HistoricalParseWorkerLimits.maxSessionArrayItems;
const MAX_SHORT_TEXT_LENGTH = HistoricalParseWorkerLimits.maxShortTextLength;
const MAX_LONG_TEXT_LENGTH = HistoricalParseWorkerLimits.maxLongTextLength;
const WORKER_INVALID_RESPONSE_MESSAGE_PREFIX =
  "historical parse worker sent an invalid response";
const workerMessageRequestIdSchema = z
  .object({
    requestId: z.string().min(1),
  })
  .passthrough();

export const historicalParseWorkerResumePointSchema = z
  .object({
    sessionIndex: z.number().int().positive(),
    sessionId: z
      .string()
      .min(1)
      .max(HistoricalParseWorkerLimits.maxShortTextLength),
  })
  .strict();

export type HistoricalParseWorkerResumePoint = z.infer<
  typeof historicalParseWorkerResumePointSchema
>;

export const HistoricalParseWorkerRequestType = {
  ParseSource: "parseSource",
} as const;

export type HistoricalParseWorkerRequestType =
  (typeof HistoricalParseWorkerRequestType)[keyof typeof HistoricalParseWorkerRequestType];

export const historicalParseWorkerRequestSchema = z.object({
  type: z.literal(HistoricalParseWorkerRequestType.ParseSource),
  requestId: z.string().min(1),
  collectorKey: z.enum(HarnessValues),
  source: z.string().min(1),
  resumeAfter: historicalParseWorkerResumePointSchema.optional(),
  parsePolicy: parsePolicySchema.optional(),
} satisfies Record<keyof HistoricalParseWorkerRequestFields, z.ZodTypeAny>);

export type HistoricalParseWorkerRequest = z.infer<
  typeof historicalParseWorkerRequestSchema
>;

export function resolveHistoricalParseResumeOffset(
  sessions: readonly NormalizedSession[],
  resumeAfter: HistoricalParseWorkerResumePoint | undefined
): number {
  if (!resumeAfter) {
    return 0;
  }
  const lastDelivered = sessions[resumeAfter.sessionIndex - 1];
  return lastDelivered?.sessionId === resumeAfter.sessionId
    ? resumeAfter.sessionIndex
    : 0;
}

type HistoricalParseWorkerRequestFields = {
  type: HistoricalParseWorkerRequestType;
  requestId: string;
  collectorKey: Harness;
  source: string;
  resumeAfter?: HistoricalParseWorkerResumePoint;
  parsePolicy?: ParsePolicy;
};

export const HistoricalParseWorkerResponseType = {
  Parsed: "parsed",
  Failed: "failed",
} as const;

export type HistoricalParseWorkerResponseType =
  (typeof HistoricalParseWorkerResponseType)[keyof typeof HistoricalParseWorkerResponseType];

export type HistoricalParseWorkerResponse = z.infer<
  typeof historicalParseWorkerResponseSchema
>;

export type HistoricalParseWorkerFailureKind =
  | "parser_output_validation"
  | "worker_failure";

export class HistoricalParseWorkerFailureError extends Error {
  readonly kind: HistoricalParseWorkerFailureKind;
  readonly diagnostic?: string;

  constructor(
    message: string,
    kind: HistoricalParseWorkerFailureKind,
    diagnostic?: string
  ) {
    super(message);
    this.name = "HistoricalParseWorkerFailureError";
    this.kind = kind;
    this.diagnostic = diagnostic;
  }
}

const withheldSubagentRootSchema = z
  .object({
    rootRawId: z.string().max(MAX_SHORT_TEXT_LENGTH),
    withheldCount: z.number().int().nonnegative(),
    reason: z.string().max(MAX_SHORT_TEXT_LENGTH),
    withheldTokens: safeStorageTokenCountSchema.nullable(),
    withheldCacheTokens: safeStorageTokenCountSchema.nullable(),
    earliestChildStartedAt: nullableShortTextSchema,
    latestChildEndedAt: nullableShortTextSchema,
    windowPartial: z.boolean(),
  })
  .strict();
assertWorkerSchemaKeysCovered<OpencodeWithheldSubagentRoot>(
  withheldSubagentRootSchema.shape
);

const withheldSubagentReportSchema = z
  .object({
    sourcePath: z.string().max(MAX_LONG_TEXT_LENGTH),
    roots: z.array(withheldSubagentRootSchema).max(MAX_SESSION_ARRAY_ITEMS),
  })
  .strict();
assertWorkerSchemaKeysCovered<OpencodeWithheldSubagentReport>(
  withheldSubagentReportSchema.shape
);

const parsedResponseObjectSchema = z.object({
  type: z.literal(HistoricalParseWorkerResponseType.Parsed),
  requestId: z.string().min(1),
  sessions: z
    .array(normalizedSessionSchema)
    .max(MAX_WORKER_SESSIONS_PER_SOURCE),
  withheldOpencodeSubagents: withheldSubagentReportSchema.optional(),
  droppedSessions: z.number().int().min(1).optional(),
  resumeAfter: historicalParseWorkerResumePointSchema.optional(),
  unreadableParseQuality: parseQualitySchema.optional(),
  collectorLog: z
    .array(z.string().max(MAX_SHORT_TEXT_LENGTH))
    .max(HistoricalParseWorkerLimits.maxWorkerCollectorLogLines)
    .optional(),
});

type ParsedResponseEnvelopeKeys = "type" | "requestId";
function assertParsedResponseKeysCovered(
  _shape: Record<
    keyof HistoricalParseResult | ParsedResponseEnvelopeKeys,
    z.ZodTypeAny
  >
): void {}
assertParsedResponseKeysCovered(parsedResponseObjectSchema.shape);

export const historicalParseWorkerResponseSchema = z.union([
  parsedResponseObjectSchema.superRefine((response, context) => {
    if (response.resumeAfter && response.droppedSessions === undefined) {
      context.addIssue({
        code: "custom",
        message:
          "resumeAfter is only meaningful beside droppedSessions: a response that left nothing behind has nothing to resume from",
        path: ["resumeAfter"],
      });
    }
    const summary = summarizeWorkerResponsePayload(response.sessions);
    if (
      summary.arrayItems >
      HistoricalParseWorkerLimits.maxWorkerResponseArrayItems
    ) {
      context.addIssue({
        code: z.ZodIssueCode.too_big,
        maximum: HistoricalParseWorkerLimits.maxWorkerResponseArrayItems,
        origin: "array",
        inclusive: true,
        message: "historical parse worker response has too many rows",
      });
    }
    if (
      summary.textBytes > HistoricalParseWorkerLimits.maxWorkerResponseTextBytes
    ) {
      context.addIssue({
        code: z.ZodIssueCode.too_big,
        maximum: HistoricalParseWorkerLimits.maxWorkerResponseTextBytes,
        origin: "string",
        inclusive: true,
        message: "historical parse worker response text payload is too large",
      });
    }
  }),
  z.object({
    type: z.literal(HistoricalParseWorkerResponseType.Failed),
    requestId: z.string().min(1),
    message: z.string().max(MAX_LONG_TEXT_LENGTH),
    fatal: z.literal(true).optional(),
    diagnostic: z.string().max(MAX_LONG_TEXT_LENGTH).optional(),
  }),
]);

export function createHistoricalParseWorkerFailedResponse(
  requestId: string,
  message: string,
  options?: {
    diagnostic?: string;
    fatal?: boolean;
  }
): HistoricalParseWorkerResponse {
  const safeRequestId = requestId.trim() || "unknown-request";
  const safeMessage = boundedDiagnosticText(message);
  const safeDiagnostic = options?.diagnostic
    ? boundedDiagnosticText(options.diagnostic)
    : undefined;
  const response = {
    type: HistoricalParseWorkerResponseType.Failed,
    requestId: safeRequestId,
    message: safeMessage || "historical parse worker failed",
  };
  const responseWithOptionalFields = {
    ...response,
    ...(options?.fatal ? { fatal: true as const } : {}),
    ...(safeDiagnostic ? { diagnostic: safeDiagnostic } : {}),
  };
  const parsed = historicalParseWorkerResponseSchema.safeParse(response);
  const parsedWithOptionalFields =
    historicalParseWorkerResponseSchema.safeParse(responseWithOptionalFields);
  if (parsedWithOptionalFields.success) {
    return parsedWithOptionalFields.data;
  }
  if (parsed.success) {
    return parsed.data;
  }
  const fallback = {
    type: HistoricalParseWorkerResponseType.Failed,
    requestId: safeRequestId,
    message: "historical parse worker failed",
  };
  return options?.fatal ? { ...fallback, fatal: true } : fallback;
}

export function isHistoricalParseWorkerParserOutputError(
  error: unknown
): boolean {
  return (
    error instanceof HistoricalParseWorkerFailureError &&
    error.kind === "parser_output_validation"
  );
}

export function errorFromHistoricalParseWorkerFailure(
  response: Extract<
    HistoricalParseWorkerResponse,
    { type: typeof HistoricalParseWorkerResponseType.Failed }
  >
): HistoricalParseWorkerFailureError {
  return new HistoricalParseWorkerFailureError(
    response.message,
    response.message.startsWith(WORKER_INVALID_RESPONSE_MESSAGE_PREFIX)
      ? "parser_output_validation"
      : "worker_failure",
    response.diagnostic
  );
}

export function requestIdFromWorkerMessage(message: unknown): string | null {
  const parsedMessage = workerMessageRequestIdSchema.safeParse(message);
  return parsedMessage.success ? parsedMessage.data.requestId : null;
}
export function createHistoricalParseWorkerParsedResponse(
  requestId: string,
  sessions: NormalizedSession[],
  withheldOpencodeSubagents?: OpencodeWithheldSubagentReport,
  resumeFromSessionIndex?: number,
  unreadableParseQuality?: NormalizedParseQuality,
  collectorLog?: string[]
): HistoricalParseWorkerResponse {
  const offset = Math.min(
    Math.max(0, Math.trunc(resumeFromSessionIndex ?? 0)),
    sessions.length
  );
  const signaledSessions = (
    offset === 0 ? sessions : sessions.slice(offset)
  ).map((session) => ({
    ...session,
    endedOnUnrecoveredError:
      session.endedOnUnrecoveredError === true ||
      deriveEndedOnUnrecoveredError(session),
  }));
  let clamped: ClampedWorkerSessions;
  try {
    clamped = clampSessionsForWorkerResponse(signaledSessions);
  } catch (error) {
    return createHistoricalParseWorkerFailedResponse(
      requestId,
      invalidResponseMessage(requestId),
      {
        diagnostic: error instanceof Error ? error.message : String(error),
      }
    );
  }

  const droppedSessions = signaledSessions.length - clamped.sessions.length;
  const resumeAfter = resumePointFor(offset, clamped);
  const response = {
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId,
    sessions: clamped.sessions,
    ...(withheldOpencodeSubagents ? { withheldOpencodeSubagents } : {}),
    ...(droppedSessions > 0 ? { droppedSessions } : {}),
    ...(resumeAfter ? { resumeAfter } : {}),
    ...(unreadableParseQuality ? { unreadableParseQuality } : {}),
    ...(collectorLog?.length ? { collectorLog } : {}),
  };
  const parsedResponse =
    historicalParseWorkerResponseSchema.safeParse(response);
  if (parsedResponse.success) {
    return parsedResponse.data;
  }

  const sessionsResult = z
    .object({ sessions: z.array(normalizedSessionSchema) })
    .safeParse({ sessions: clamped.sessions });
  const diagnostic = sessionsResult.success
    ? summarizeHistoricalWorkerResponseIssues(parsedResponse.error)
    : summarizeHistoricalWorkerResponseIssues(sessionsResult.error);

  return createHistoricalParseWorkerFailedResponse(
    requestId,
    invalidResponseMessage(requestId),
    {
      diagnostic,
    }
  );
}

function resumePointFor(
  offset: number,
  clamped: ClampedWorkerSessions
): HistoricalParseWorkerResumePoint | undefined {
  const lastDelivered = clamped.sessions.at(-1);
  if (clamped.resumeFromIndex === undefined || !lastDelivered) {
    return undefined;
  }
  return {
    sessionIndex: offset + clamped.resumeFromIndex,
    sessionId: lastDelivered.sessionId,
  };
}

function invalidResponseMessage(requestId: string): string {
  return `${WORKER_INVALID_RESPONSE_MESSAGE_PREFIX} for ${requestId}`;
}
