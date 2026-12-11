import { z } from "zod";
import {
  containsLoneSurrogate,
  containsNulCharacter,
} from "./postgres-text.ts";

export const TokenSourceIdentityAvailability = {
  Available: "available",
  Unavailable: "unavailable",
} as const;
export type TokenSourceIdentityAvailability =
  (typeof TokenSourceIdentityAvailability)[keyof typeof TokenSourceIdentityAvailability];

export const TokenSourceIdentityUnavailableReason = {
  LegacyRecord: "legacy_record",
  UnsupportedSource: "unsupported_source",
  MissingSourceRecordId: "missing_source_record_id",
  Malformed: "malformed",
  Unknown: "unknown",
} as const;
export type TokenSourceIdentityUnavailableReason =
  (typeof TokenSourceIdentityUnavailableReason)[keyof typeof TokenSourceIdentityUnavailableReason];

export const TokenCostCompleteness = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
} as const;
export type TokenCostCompleteness =
  (typeof TokenCostCompleteness)[keyof typeof TokenCostCompleteness];

export const TokenCostCompletenessReason = {
  LegacyRecord: "legacy_record",
  UnsupportedSource: "unsupported_source",
  SourceIdentityUnavailable: "source_identity_unavailable",
  PricingIncomplete: "pricing_incomplete",
  ClassificationIncomplete: "classification_incomplete",
  Malformed: "malformed",
  Unknown: "unknown",
} as const;
export type TokenCostCompletenessReason =
  (typeof TokenCostCompletenessReason)[keyof typeof TokenCostCompletenessReason];

export const TokenCostBasis = {
  SubscriptionEquivalent: "subscription_equivalent",
  ApiEstimated: "api_estimated",
} as const;
export type TokenCostBasis =
  (typeof TokenCostBasis)[keyof typeof TokenCostBasis];

export const TOKEN_EVENT_TRANSPORT_ID_MAX_LENGTH = 8192;

export const tokenEventTransportIdSchema = z
  .string()
  .min(1)
  .max(TOKEN_EVENT_TRANSPORT_ID_MAX_LENGTH)
  .refine((value) => value === value.trim(), {
    message: "transport identity must already be trimmed",
  })
  .refine((value) => !containsNulCharacter(value), {
    message: "transport identity must not contain NUL characters",
  })
  .refine((value) => !containsLoneSurrogate(value), {
    message: "transport identity must not contain lone UTF-16 surrogates",
  });

export const TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS = 64;
export const TOKEN_SOURCE_IDENTITY_MAX_SCHEME_LENGTH = 256;
export const TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIER_LENGTH = 2048;
const COST_SUM_EPSILON = 1e-12;

const availableTokenSourceIdentitySchema = z
  .object({
    availability: z.literal(TokenSourceIdentityAvailability.Available),
    scheme: z
      .string()
      .min(1)
      .max(TOKEN_SOURCE_IDENTITY_MAX_SCHEME_LENGTH)
      .refine((value) => value.trim().length > 0, {
        message:
          "source identity scheme must contain a non-whitespace character",
      }),
    sourceRecordIds: z
      .array(
        z
          .string()
          .min(1)
          .max(TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIER_LENGTH)
          .refine((value) => value.trim().length > 0, {
            message:
              "source record identity must contain a non-whitespace character",
          })
      )
      .min(1)
      .max(TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIERS),
  })
  .strict();

const unavailableTokenSourceIdentitySchema = z
  .object({
    availability: z.literal(TokenSourceIdentityAvailability.Unavailable),
    reason: z.enum(TokenSourceIdentityUnavailableReason),
  })
  .strict();

export const tokenSourceIdentitySchema = z.discriminatedUnion("availability", [
  availableTokenSourceIdentitySchema,
  unavailableTokenSourceIdentitySchema,
]);
export type TokenSourceIdentity = z.infer<typeof tokenSourceIdentitySchema>;

const tokenCostSubtotalSchema = z.number().finite().nonnegative();

export const tokenCostLaneSchema = z
  .object({
    basis: z.enum(TokenCostBasis),
    subtotalUsd: tokenCostSubtotalSchema,
  })
  .strict();
export type TokenCostLane = z.infer<typeof tokenCostLaneSchema>;

const tokenCostLanesSchema = z
  .array(tokenCostLaneSchema)
  .min(1)
  .max(2)
  .optional();

const completeTokenCostSummarySchema = z
  .object({
    completeness: z.literal(TokenCostCompleteness.Complete),
    subtotalUsd: tokenCostSubtotalSchema,
    lanes: tokenCostLanesSchema,
  })
  .strict();

const partialTokenCostSummarySchema = z
  .object({
    completeness: z.literal(TokenCostCompleteness.Partial),
    reason: z.enum(TokenCostCompletenessReason),
    subtotalUsd: tokenCostSubtotalSchema,
    lanes: tokenCostLanesSchema,
  })
  .strict();

const unavailableTokenCostSummarySchema = z
  .object({
    completeness: z.literal(TokenCostCompleteness.Unavailable),
    reason: z.enum(TokenCostCompletenessReason),
  })
  .strict();

export const tokenCostSummarySchema = z
  .discriminatedUnion("completeness", [
    completeTokenCostSummarySchema,
    partialTokenCostSummarySchema,
    unavailableTokenCostSummarySchema,
  ])
  .superRefine((summary, context) => {
    if (!("lanes" in summary) || summary.lanes === undefined) {
      return;
    }
    const distinctBases = new Set(summary.lanes.map((lane) => lane.basis));
    if (distinctBases.size !== summary.lanes.length) {
      context.addIssue({
        code: "custom",
        message: "cost lanes must use distinct bases",
        path: ["lanes"],
      });
    }
    const laneSubtotal = summary.lanes.reduce(
      (total, lane) => total + lane.subtotalUsd,
      0
    );
    const tolerance =
      COST_SUM_EPSILON *
      Math.max(1, Math.abs(laneSubtotal), Math.abs(summary.subtotalUsd));
    if (Math.abs(laneSubtotal - summary.subtotalUsd) > tolerance) {
      context.addIssue({
        code: "custom",
        message: "cost lanes must add up to subtotalUsd",
        path: ["lanes"],
      });
    }
  });
export type TokenCostSummary = z.infer<typeof tokenCostSummarySchema>;

export type TokenEventProvenanceFields = {
  sourceIdentity?: TokenSourceIdentity;
  costSummary?: TokenCostSummary;
};
