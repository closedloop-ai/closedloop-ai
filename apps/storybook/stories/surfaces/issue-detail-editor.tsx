import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentEditorScaffold } from "@repo/app/documents/components/document-editor-scaffold";

type StoryIssueEditorProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;
};

export function StoryIssueEditor({
  document,
  currentVersion,
  onVersionChange,
}: Readonly<StoryIssueEditorProps>) {
  const feature = document;

  return (
    <DocumentEditorScaffold
      currentVersion={currentVersion}
      deleteDialogTitle="Issue"
      document={feature}
      moveDialogTeamId={feature.project?.teams?.[0]?.id ?? null}
      onVersionChange={onVersionChange}
    />
  );
}
