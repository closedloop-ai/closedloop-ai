import { z } from "zod";

const clerkApiResponseErrorSchema = z.object({
  errors: z.array(z.object({ code: z.string().min(1) })).min(1),
});

export function readClerkErrorCode(error: unknown): string | null {
  const parsed = clerkApiResponseErrorSchema.safeParse(error);
  return parsed.success ? parsed.data.errors[0].code : null;
}
