import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import type { Prisma } from "@repo/database";

export function githubMarkdownCommentBodyFields(markdown: string): {
  body: Prisma.InputJsonObject;
  bodyFormat: typeof CommentBodyFormat.Markdown;
} {
  return {
    body: { type: "github_markdown", markdown },
    bodyFormat: CommentBodyFormat.Markdown,
  };
}
