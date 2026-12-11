import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  TAG_LIST_MAX_LIMIT,
  TAG_LIST_MAX_OFFSET,
  TAG_NAME_MAX_LENGTH,
  TAG_NAME_PATTERN,
  TAG_NAME_RULE_MESSAGE,
  TagColor,
  TagEntityType,
} from "@repo/api/src/types/tag";
import { z } from "zod";
import { optionalSingleArtifactEditSurface } from "@/lib/single-artifact-edit-surface";

const tagColorEnum = z.enum(TagColor);
const tagEntityTypeEnum = z.enum([
  TagEntityType.Project,
  TagEntityType.Artifact,
]);

const tagNameSchema = z
  .string()
  .min(1)
  .max(TAG_NAME_MAX_LENGTH)
  .regex(TAG_NAME_PATTERN, TAG_NAME_RULE_MESSAGE);

export const createTagValidator = z.object({
  name: tagNameSchema,
  color: tagColorEnum.optional(),
});

export const updateTagValidator = z.object({
  name: tagNameSchema.optional(),
  color: tagColorEnum.optional(),
});

export const entityTagValidator = z.object({
  tagId: z.uuid(),
  entityType: tagEntityTypeEnum,
  entityId: z.uuid(),
  surface: optionalSingleArtifactEditSurface,
});

export const batchEntityTagValidator = z.object({
  tagId: z.uuid().overwrite((value) => value.toLowerCase()),
  entityType: z.literal(TagEntityType.Artifact),
  entityIds: z
    .array(z.uuid().overwrite((value) => value.toLowerCase()))
    .min(1, "At least one entity ID required")
    .max(BATCH_MUTATION_ENTITY_LIMIT),
});

const tagListQueryFields = z
  .object({
    limit: z.coerce.number().int().min(1).max(TAG_LIST_MAX_LIMIT).optional(),
    offset: z.coerce.number().int().min(0).max(TAG_LIST_MAX_OFFSET).optional(),
    search: z.string().trim().min(1).optional(),
    name: z.string().min(1).optional(),
    includeTotal: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),
    projectId: z.string().optional(),
  })
  .strict()
  .refine((query) => query.offset === undefined || query.limit !== undefined, {
    message: "offset requires limit",
    path: ["offset"],
  })
  .refine((query) => query.search === undefined || query.limit !== undefined, {
    message: "search requires limit",
    path: ["search"],
  })
  .refine(
    (query) =>
      !query.includeTotal ||
      query.limit !== undefined ||
      query.name !== undefined,
    {
      message: "includeTotal requires limit or name",
      path: ["includeTotal"],
    }
  )
  .refine(
    (query) =>
      query.name === undefined ||
      (query.limit === undefined &&
        query.offset === undefined &&
        query.search === undefined),
    {
      message: "name cannot be combined with limit, offset, or search",
      path: ["name"],
    }
  );

export const tagListQuerySchema = tagListQueryFields.transform(
  ({ projectId: _ignoredCompatibilityParam, ...query }) => query
);

export type TagListQuery = z.infer<typeof tagListQuerySchema>;

export const TAG_LIST_QUERY_PARAM_NAMES = Object.keys(tagListQueryFields.shape);
