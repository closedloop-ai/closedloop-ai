export const InlineEditSubject = {
  DocumentTitle: "document-title",
  ProjectTitle: "project-title",
} as const;
export type InlineEditSubject =
  (typeof InlineEditSubject)[keyof typeof InlineEditSubject];

const INLINE_EDIT_EMPTY_VALUE_MESSAGE: Readonly<
  Record<InlineEditSubject, string>
> = Object.freeze({
  [InlineEditSubject.DocumentTitle]: "Title cannot be empty",
  [InlineEditSubject.ProjectTitle]: "Project title cannot be empty",
});

export function inlineEditEmptyValueMessage(
  subject: InlineEditSubject
): string {
  return INLINE_EDIT_EMPTY_VALUE_MESSAGE[subject];
}
