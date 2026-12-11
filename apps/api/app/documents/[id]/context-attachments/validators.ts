import { z } from "zod";

export const importGDriveContextValidator = z.object({
  docIds: z.array(z.string().min(1)).min(1).max(100),
  projectId: z.uuid(),
});
