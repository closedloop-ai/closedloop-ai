import { z } from "zod";

export const documentSlugMetaSchema = z.object({
  title: z.string(),
  type: z.string().nullable(),
  status: z.string().optional(),
});

export type DocumentSlugMeta = z.infer<typeof documentSlugMetaSchema>;
