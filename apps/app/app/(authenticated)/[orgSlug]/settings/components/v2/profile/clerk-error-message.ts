import { getErrorMessage } from "@repo/app/shared/api/api-error";
import { z } from "zod";

const clerkApiResponseSchema = z.object({
  errors: z
    .array(
      z.object({
        longMessage: z.string().optional(),
        message: z.string().optional(),
      })
    )
    .nonempty(),
});

export function describeClerkError(error: unknown): string {
  const parsed = clerkApiResponseSchema.safeParse(error);
  if (parsed.success) {
    const [first] = parsed.data.errors;
    const sentence = first.longMessage || first.message;
    if (sentence) {
      return sentence;
    }
  }
  return getErrorMessage(error);
}
