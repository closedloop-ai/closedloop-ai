export const CommentAnchorKind = {
  Artifact: "artifact",
  Text: "text",
  Trace: "trace",
  Code: "code",
  Prototype: "prototype",
} as const;
export type CommentAnchorKind =
  (typeof CommentAnchorKind)[keyof typeof CommentAnchorKind];
