import { z } from "zod";

export const batchMovePriorProjectIdsSchema = z.array(
  z.object({ artifactId: z.uuid(), projectId: z.uuid().nullable() })
);

export type BatchMovePriorProjectIds = z.infer<
  typeof batchMovePriorProjectIdsSchema
>;
