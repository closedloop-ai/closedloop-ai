import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import { Priority } from "@repo/api/src/types/common";
import { z } from "zod";
import { optionalSingleArtifactPriorityEditSurface } from "@/app/documents/validators";

const updateBranchPriorityShape = {
  priority: z.enum(Priority).nullable(),
  expectedPriority: z.enum(Priority).nullable().optional(),
  surface: optionalSingleArtifactPriorityEditSurface,
} satisfies Record<keyof UpdateArtifactPriorityRequest, z.ZodTypeAny>;

export const updateBranchPriorityBodySchema = z
  .object(updateBranchPriorityShape)
  .strict();
