import {
  LinkDirection,
  LinkQueryMode,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  ArtifactLinkErrorCode,
  SELF_ARTIFACT_LINK_MESSAGE,
} from "@repo/api/src/types/artifact-link-messages";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  REFERENCE_SEARCH_DEFAULT_LIMIT,
  REFERENCE_SEARCH_MAX_LIMIT,
} from "@repo/api/src/types/custom-field";
import { z } from "zod";
import { MAX_SEARCH_QUERY_LENGTH } from "@/app/custom-fields/reference-search-validators";
import { uuidOrSlug } from "@/lib/identifier-utils";
import { optionalArtifactEditSurface } from "@/lib/single-artifact-edit-surface";
import { jsonObjectValidator } from "@/lib/validators/json";
import { ARTIFACT_LINK_PAGE_SIZE } from "./resolved-page";

const linkTypeEnum = z.enum(LinkType);
const MAX_PARENT_TARGET_IDS = 100;

export const createArtifactLinkValidator = z
  .object({
    sourceId: uuidOrSlug(),
    targetId: uuidOrSlug(),
    linkType: linkTypeEnum,
    metadata: jsonObjectValidator.nullable().optional(),
  })
  .refine((data) => data.sourceId !== data.targetId, {
    message: SELF_ARTIFACT_LINK_MESSAGE,
    params: { code: ArtifactLinkErrorCode.SelfLink },
    path: ["targetId"],
  });

const artifactLinkQueryShape = {
  artifactId: uuidOrSlug(),
  linkType: linkTypeEnum.optional(),
  direction: z.enum(LinkDirection).optional().default(LinkDirection.Both),
  mode: z.enum(LinkQueryMode).optional().default(LinkQueryMode.Direct),
  maxDepth: z.coerce.number().int().min(1).max(50).optional().default(10),
};

const PAGINATION_UNSUPPORTED_MESSAGE =
  "paginated and cursor are only supported on /artifact-links/resolved";

export const findArtifactLinksQueryValidator = z.object({
  ...artifactLinkQueryShape,
  paginated: z.undefined({ error: PAGINATION_UNSUPPORTED_MESSAGE }).optional(),
  cursor: z.undefined({ error: PAGINATION_UNSUPPORTED_MESSAGE }).optional(),
});

export const findResolvedArtifactLinksQueryValidator = z
  .object({
    ...artifactLinkQueryShape,
    paginated: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    snapshotId: z.uuid().optional(),
    branchMeasurements: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    cursor: z.coerce
      .number()
      .int()
      .min(0)
      .refine((value) => value % ARTIFACT_LINK_PAGE_SIZE === 0, {
        error: "cursor must be a value returned by this endpoint",
      })
      .optional(),
  })
  .refine(
    (query) =>
      query.snapshotId === undefined || query.mode === LinkQueryMode.Tree,
    {
      message: "snapshotId is only supported in tree mode",
      path: ["snapshotId"],
    }
  )
  .refine(
    (query) => !query.branchMeasurements || query.mode !== LinkQueryMode.Tree,
    {
      message: "branchMeasurements is only supported in direct mode",
      path: ["branchMeasurements"],
    }
  );

export const findArtifactParentsQueryValidator = z.object({
  targetIds: z.preprocess(
    (value) => (typeof value === "string" ? [value] : value),
    z
      .array(z.uuid({ error: "targetIds must contain UUIDs only" }))
      .min(1, "targetIds must contain at least one id")
      .max(
        MAX_PARENT_TARGET_IDS,
        `targetIds must contain at most ${MAX_PARENT_TARGET_IDS} ids`
      )
  ),
  linkType: linkTypeEnum.optional().default(LinkType.Produces),
});

export const batchMoveArtifactsValidator = z.object({
  artifactId: z.uuid(),
  additionalArtifactIds: z
    .array(z.uuid())
    .max(BATCH_MUTATION_ENTITY_LIMIT - 1)
    .optional(),
  targetProjectId: z.uuid().nullable(),
  includeDownstream: z.boolean(),
  expectedProjectId: z.uuid().nullable().optional(),
  expectedProjectIdById: z
    .record(z.uuid(), z.uuid().nullable())
    .refine(
      (guards) => Object.keys(guards).length <= BATCH_MUTATION_ENTITY_LIMIT
    )
    .optional(),
  surface: optionalArtifactEditSurface.prefault(ArtifactStatusEditSurface.Bulk),
});

export const findArtifactLinkCandidatesQueryValidator = z
  .object({
    artifactId: uuidOrSlug(),
    query: z.string().max(MAX_SEARCH_QUERY_LENGTH).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(REFERENCE_SEARCH_MAX_LIMIT)
      .default(REFERENCE_SEARCH_DEFAULT_LIMIT),
  })
  .strict();
