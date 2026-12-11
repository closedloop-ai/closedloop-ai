import { z } from "zod";
import { gitHubProjectSourceSchema } from "./github-issue-sync.ts";

export const gitHubProjectSourcePageSchema = z
  .object({
    project: gitHubProjectSourceSchema,
    facts: z.record(z.string(), z.json()),
    fields: z.array(z.record(z.string(), z.json())),
    fieldBindings: z
      .record(z.string(), z.object({ customFieldId: z.uuid() }))
      .optional(),
    hasMore: z.boolean(),
    nextFieldId: z.string().min(1).optional(),
  })
  .refine((page) => !page.hasMore || Boolean(page.nextFieldId), {
    path: ["nextFieldId"],
    message: "A continuation requires its cursor",
  });
export type GitHubProjectSourcePage = z.infer<
  typeof gitHubProjectSourcePageSchema
>;
