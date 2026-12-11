import type { DocumentDetail } from "@repo/api/src/types/document";
import type { BreadcrumbEntry } from "@repo/app/documents/editors/shared/header";
import type { useDocumentActions } from "@repo/app/documents/hooks/use-document-actions";
import type { useDocumentContent } from "@repo/app/documents/hooks/use-document-content";
import type { useDocumentMetadata } from "@repo/app/documents/hooks/use-document-metadata";
import type { useEditorChrome } from "@repo/app/documents/hooks/use-editor-chrome";
import type { useEditorSession } from "@repo/app/documents/hooks/use-editor-session";
import type { useInlineEditMode } from "@repo/app/documents/hooks/use-inline-edit-mode";
import type { ReactNode } from "react";
import type { ResolvedLinksRead } from "./resolved-linked-artifact-groups-scope";

export type ArtifactCanvasToolbarParts = {
  editBar: ReactNode | null;
  editBarClassName?: string;
  right: ReactNode;
};

export type ScaffoldSlotContext = {
  document: DocumentDetail;
  session: ReturnType<typeof useEditorSession>;
  contentController: ReturnType<typeof useDocumentContent>;
  metadata: ReturnType<typeof useDocumentMetadata>;
  actions: ReturnType<typeof useDocumentActions>;
  editMode: ReturnType<typeof useInlineEditMode>;
  chrome: ReturnType<typeof useEditorChrome>;
  isDetailsActive: boolean;
  currentVersion: number;
};

export type DocumentEditorScaffoldProps = {
  document: DocumentDetail;
  currentVersion: number;
  onVersionChange: (version: number) => void;

  deleteDialogTitle: string;

  moveDialogTeamId?: string | null;

  focusBodyWhenEmpty?: boolean;

  emptyContentPlaceholder?: string;

  breadcrumbRoot?: BreadcrumbEntry;

  artifactCanvas?: {
    lead?: (
      ctx: ScaffoldSlotContext,
      toolbar: ArtifactCanvasToolbarParts
    ) => ReactNode;
    underTitle?: (ctx: ScaffoldSlotContext) => ReactNode;
    sections?: (
      ctx: ScaffoldSlotContext,
      showActivity: () => void
    ) => ReactNode;
    linksRead?: ResolvedLinksRead;
  };
};
