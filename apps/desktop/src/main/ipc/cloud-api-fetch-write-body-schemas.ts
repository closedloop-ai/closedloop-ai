import type {
  ReassignAgentSessionProjectRequest,
  RenameAgentSessionRequest,
} from "@repo/api/src/types/agent-session-field-mutation";
import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import { type ApplyTagInput, TagEntityType } from "@repo/api/src/types/tag";
import { z } from "zod";

const updateArtifactPriorityBodySchema = z
  .object({
    priority: z.string().nullable(),
    expectedPriority: z.string().nullable().optional(),
    surface: z.string().optional(),
  } satisfies Record<keyof UpdateArtifactPriorityRequest, z.ZodTypeAny>)
  .strict();

const renameAgentSessionBodySchema = z
  .object({
    name: z.string(),
    expectedName: z.string().optional(),
    surface: z.string().optional(),
  } satisfies Record<keyof RenameAgentSessionRequest, z.ZodTypeAny>)
  .strict();

const reassignAgentSessionProjectBodySchema = z
  .object({
    projectId: z.string().nullable(),
    expectedProjectId: z.string().nullable().optional(),
  } satisfies Record<keyof ReassignAgentSessionProjectRequest, z.ZodTypeAny>)
  .strict();

const entityTagAttachBodySchema = z
  .object({
    tagId: z.string(),
    entityType: z.literal(TagEntityType.Artifact),
    entityId: z.string(),
    surface: z.string().optional(),
  } satisfies Record<keyof ApplyTagInput, z.ZodTypeAny>)
  .strict();

const entityTagDetachSurfaceSchema = z.string().optional();

export function admitsArtifactPatchBody(
  body: string | undefined,
  onSessionPath: boolean
): boolean {
  return (
    matchesBodySchema(body, updateArtifactPriorityBodySchema) ||
    (onSessionPath &&
      (matchesBodySchema(body, renameAgentSessionBodySchema) ||
        matchesBodySchema(body, reassignAgentSessionProjectBodySchema)))
  );
}

export function admitsArtifactEntityTagAttachBody(
  body: string | undefined
): boolean {
  return matchesBodySchema(body, entityTagAttachBodySchema);
}

export function admitsArtifactEntityTagDetachSurface(
  surface: string | null
): boolean {
  return entityTagDetachSurfaceSchema.safeParse(surface ?? undefined).success;
}

function matchesBodySchema(
  body: string | undefined,
  schema: z.ZodTypeAny
): boolean {
  if (body === undefined) {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  return schema.safeParse(parsed).success;
}
