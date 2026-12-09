export const DocumentDetailActionLabel = {
  ExportMarkdown: "Export Markdown",
  CopyMarkdown: "Copy Markdown",
  RestoreVersion: "Restore Version",
  MoveToProject: "Move to Project",
  Delete: "Delete",
} as const;
export type DocumentDetailActionLabel =
  (typeof DocumentDetailActionLabel)[keyof typeof DocumentDetailActionLabel];
