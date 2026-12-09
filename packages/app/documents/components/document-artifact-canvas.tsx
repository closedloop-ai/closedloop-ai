"use client";

import {
  ArtifactCanvasToolbar,
  DOCUMENT_TOOLBAR_LABEL,
  ToolbarSlug,
} from "@repo/app/documents/components/artifact-canvas-toolbar";
import { AttachmentsRow } from "@repo/app/documents/components/attachments-row";
import { CollaborativeEditorBody } from "@repo/app/documents/components/collaborative-editor-body";
import { ArtifactVersionControl } from "@repo/app/documents/components/detail-design/artifact-version-control";
import { DocumentMetadataBar } from "@repo/app/documents/components/document-metadata-bar";
import { DocumentRichTextToolbar } from "@repo/app/documents/components/document-rich-text-toolbar";
import { EditableDocumentTitle } from "@repo/app/documents/components/editor/editable-document-title";
import {
  EditorBodyStatusRegion,
  editorBodyClassName,
} from "@repo/app/documents/components/editor-body-status-region";
import { VersionActionsToolbar } from "@repo/app/documents/components/version-actions-toolbar";
import { bodyLeadsWithTitleHeading } from "@repo/app/documents/lib/leading-title-heading";
import { useArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import { documentTypeIcon } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-icons";
import { InlinePresence } from "@repo/collaboration/client/presence";
import { InlineEditEditorShell } from "@repo/design-system/components/ui/inline-edit-editor-shell";
import { cn } from "@repo/design-system/lib/utils";
import {
  getLatestContentForAttachmentWarnings,
  getSelectedContentForAttachmentVisibility,
} from "./document-editor-scaffold-helpers";
import type {
  ArtifactCanvasToolbarParts,
  DocumentEditorScaffoldProps,
  ScaffoldSlotContext,
} from "./document-editor-scaffold-types";

export function DocumentArtifactCanvas({
  active,
  artifactCanvas,
  ctx,
  editorContextFailed,
  editorContextSettled,
  editorUsesRoomContent,
  emptyContentPlaceholder,
  isPending,
  onShowActivity,
  onVersionChange,
}: Readonly<{
  active: boolean;
  artifactCanvas?: DocumentEditorScaffoldProps["artifactCanvas"];
  ctx: ScaffoldSlotContext;
  editorContextFailed: boolean;
  editorContextSettled: boolean;
  editorUsesRoomContent: boolean;
  emptyContentPlaceholder: string;
  isPending: boolean;
  onShowActivity: () => void;
  onVersionChange: (version: number) => void;
}>) {
  const {
    contentController,
    currentVersion,
    document,
    editMode,
    metadata,
    session,
  } = ctx;
  const isLatestVersion = currentVersion === document.latestVersion;

  const hideLeadingTitleHeading =
    !editMode.isEditing &&
    bodyLeadsWithTitleHeading(contentController.content, document.title);

  const latestContentForAttachmentWarnings =
    getLatestContentForAttachmentWarnings({
      currentVersion,
      document,
      isEditorReady: session.isEditorReady,
      latestDraftContent: contentController.content,
    });
  const hasEditorFailed = session.hasEditorReadyTimedOut || editorContextFailed;
  const selectedContentForAttachmentVisibility =
    getSelectedContentForAttachmentVisibility({
      currentVersion,
      document,
      hasEditorFailed,
      isEditorReady: session.isEditorReady,
      latestDraftContent: contentController.content,
    });

  const hiddenUntilEditorReady = editorBodyClassName(session.isEditorReady);
  const contentOnly = useArtifactDetailContentOnly();
  const textControls = (
    <DocumentRichTextToolbar
      className="border-0 bg-transparent p-0"
      editor={session.editor}
      onPasteMarkdown={session.setEditorContent}
    />
  );
  const versionControls = (
    <>
      {editorUsesRoomContent && <InlinePresence />}
      <ArtifactVersionControl
        currentVersion={currentVersion}
        isRestoring={isPending}
        latestVersion={document.latestVersion}
        onRestore={contentController.restoreVersion}
        onVersionChange={onVersionChange}
      />
      {isLatestVersion ? (
        <VersionActionsToolbar
          canRestoreVersion={true}
          canSaveVersion={true}
          confirmRestore={true}
          hasUnsavedChanges={contentController.hasUnsavedChanges}
          isRestoring={isPending}
          isSaving={contentController.isSaving}
          onRestoreVersion={contentController.restoreVersion}
          onSaveVersion={() => contentController.saveContent()}
        />
      ) : null}
    </>
  );
  const toolbarParts: ArtifactCanvasToolbarParts = {
    editBar: editMode.isEditing ? textControls : null,
    editBarClassName: hiddenUntilEditorReady,
    right: (
      <div className={cn("flex items-center gap-2", hiddenUntilEditorReady)}>
        {versionControls}
      </div>
    ),
  };

  return (
    <div className="min-w-0 flex-1">
      <InlineEditEditorShell
        expanded
        toolbar={
          artifactCanvas?.lead ? (
            artifactCanvas.lead(ctx, toolbarParts)
          ) : (
            <ArtifactCanvasToolbar
              className="mx-0 mt-0"
              editBar={toolbarParts.editBar}
              editBarClassName={toolbarParts.editBarClassName}
              label={DOCUMENT_TOOLBAR_LABEL}
              left={
                contentOnly ? null : (
                  <DocumentMetadataBar
                    className="py-0"
                    documentId={document.id}
                    documentType={document.type}
                    leading={
                      <ToolbarSlug
                        icon={documentTypeIcon(document.type)}
                        slug={document.slug}
                      />
                    }
                    metadata={metadata}
                  />
                )
              }
              right={toolbarParts.right}
            />
          )
        }
      >
        <AttachmentsRow
          active={active}
          className="px-5 pt-4"
          documentId={document.id}
          latestContent={latestContentForAttachmentWarnings}
          renderedContent={selectedContentForAttachmentVisibility}
        />
      </InlineEditEditorShell>

      <EditorBodyStatusRegion
        hasTimedOut={hasEditorFailed}
        isEditorReady={session.isEditorReady}
      />

      <div className={hiddenUntilEditorReady}>
        {editorContextSettled && (
          <CollaborativeEditorBody
            documentId={document.id}
            editorUsesRoomContent={editorUsesRoomContent}
            externalToolbar
            headerContent={
              <div className="space-y-4 px-5 pt-10">
                <EditableDocumentTitle
                  documentId={document.id}
                  initialTitle={document.title}
                />
                {artifactCanvas?.underTitle?.(ctx)}
              </div>
            }
            hideLeadingTitleHeading={hideLeadingTitleHeading}
            key={currentVersion}
            onChange={contentController.updateContent}
            onContentReady={session.handleEditorReady}
            onEditorInstance={session.handleEditorInstance}
            placeholder={emptyContentPlaceholder}
            readOnly={!editMode.isEditing}
            value={contentController.content}
          />
        )}
      </div>
      {artifactCanvas?.sections?.(ctx, onShowActivity)}
    </div>
  );
}
