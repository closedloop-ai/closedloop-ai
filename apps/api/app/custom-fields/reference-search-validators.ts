import {
  REFERENCE_RESOLVE_MAX_IDS,
  REFERENCE_SEARCH_DEFAULT_LIMIT,
  REFERENCE_SEARCH_MAX_LIMIT,
} from "@repo/api/src/types/custom-field";
import { LIST_QUERY_MAX_VALUES_PER_CLAUSE } from "@repo/api/src/types/list-query-expression";
import { z } from "zod";
import { isArtifactId } from "./reference-targets";
import {
  MAX_REFERENCE_TARGET_SOURCES,
  referenceTargetSourceEnum,
} from "./validators";

export const MAX_SEARCH_QUERY_LENGTH = 256;

const artifactIdSchema = z
  .string()
  .refine(isArtifactId, "must be an artifact id");

const sourcesSchema = z
  .union([
    referenceTargetSourceEnum,
    z.array(referenceTargetSourceEnum).max(MAX_REFERENCE_TARGET_SOURCES),
  ])
  .transform((value) => (Array.isArray(value) ? value : [value]))
  .optional();

export const referenceFieldIdValidator = z.uuid();

export const referenceTargetSearchValidator = z
  .object({
    query: z.string().max(MAX_SEARCH_QUERY_LENGTH).optional(),
    sources: sourcesSchema,
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(REFERENCE_SEARCH_MAX_LIMIT)
      .default(REFERENCE_SEARCH_DEFAULT_LIMIT),
    excludeEntityId: artifactIdSchema.optional(),
  })
  .strict();

export const referenceTargetResolveValidator = z
  .object({
    targetIds: z.array(artifactIdSchema).max(REFERENCE_RESOLVE_MAX_IDS),
    fieldId: referenceFieldIdValidator.optional(),
    labels: z
      .array(z.string().min(1).max(MAX_SEARCH_QUERY_LENGTH))
      .max(LIST_QUERY_MAX_VALUES_PER_CLAUSE)
      .optional(),
  })
  .refine((body) => body.labels === undefined || body.fieldId !== undefined, {
    message: "fieldId is required when resolving labels",
  });
