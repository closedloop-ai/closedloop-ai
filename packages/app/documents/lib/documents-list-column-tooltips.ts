export const DOCUMENTS_LIST_COMMENTS_TOOLTIP =
  "Comment threads on this document. Replies inside a thread are not counted.";

export const DOCUMENTS_LIST_COLUMN_TOOLTIPS: Readonly<
  Record<string, string | null>
> = {
  comments: DOCUMENTS_LIST_COMMENTS_TOOLTIP,
  owner: null,
  relatedSessions: null,
};
