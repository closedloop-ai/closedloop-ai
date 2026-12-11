export type InlineEditFailureBehavior =
  | Readonly<{
      retainRejectedDraft: true;
      saveErrorMessage: string;
    }>
  | Readonly<{
      retainRejectedDraft?: false;
      saveErrorMessage?: never;
    }>;

export const BLANK_INLINE_EDIT_SAVE_ERROR_MESSAGE =
  "Inline edit retained-failure mode needs a non-blank `saveErrorMessage`.";

export function assertInlineEditFailureBehavior(
  retainRejectedDraft: boolean | undefined,
  saveErrorMessage: string | undefined
): void {
  if (retainRejectedDraft && (saveErrorMessage ?? "").trim().length === 0) {
    throw new Error(BLANK_INLINE_EDIT_SAVE_ERROR_MESSAGE);
  }
}
