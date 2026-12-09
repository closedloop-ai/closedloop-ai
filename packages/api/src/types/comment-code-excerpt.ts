import { z } from "zod";

export const CommentCodeExcerptStatus = {
  Found: "found",
  Unavailable: "unavailable",
} as const;
export type CommentCodeExcerptStatus =
  (typeof CommentCodeExcerptStatus)[keyof typeof CommentCodeExcerptStatus];

export type CommentCodeExcerptLine = {
  number: number;
  text: string;
  commented: boolean;
};

export type CommentCodeExcerptDto =
  | {
      status: typeof CommentCodeExcerptStatus.Found;
      repository: string;
      path: string;
      commitSha: string;
      startLine: number;
      endLine: number;
      lines: CommentCodeExcerptLine[];
    }
  | { status: typeof CommentCodeExcerptStatus.Unavailable };

export const commentCodeExcerptSchema: z.ZodType<CommentCodeExcerptDto> =
  z.discriminatedUnion("status", [
    z.object({
      status: z.literal(CommentCodeExcerptStatus.Found),
      repository: z.string(),
      path: z.string(),
      commitSha: z.string(),
      startLine: z.number().int(),
      endLine: z.number().int(),
      lines: z.array(
        z.object({
          number: z.number().int(),
          text: z.string(),
          commented: z.boolean(),
        })
      ),
    }),
    z.object({ status: z.literal(CommentCodeExcerptStatus.Unavailable) }),
  ]);
