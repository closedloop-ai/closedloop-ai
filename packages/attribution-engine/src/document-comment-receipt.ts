import { shellBody } from "./git-command.ts";
import { resultJson } from "./result-json.ts";
import { object, str } from "./transcript-fields.ts";

export function documentCommentReceipt(
  text: string,
  target: string
): string | undefined {
  const { row, repeatedKeys } = resultJson(shellBody(text));
  const data = object(row.data);
  const document = str(data.documentSlug ?? data.documentId);
  const thread = str(data.threadId);
  const comment = str(data.commentId);
  if (
    repeatedKeys ||
    row.success !== true ||
    row.error ||
    row.errors ||
    (document && document.toUpperCase() !== target)
  ) {
    return;
  }
  if (thread?.startsWith("th_") && comment?.startsWith("cm_")) {
    return comment;
  }
}
