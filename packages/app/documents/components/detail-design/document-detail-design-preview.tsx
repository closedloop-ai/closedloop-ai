// gardener-support: test and story data, not shipped
"use client";

import {
  AttachmentPurpose,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { DocumentType } from "@repo/api/src/types/document";
import type { ActivityTimelineRow } from "@repo/app/documents/components/artifact-activity/activity-timeline";
import {
  ArtifactCanvasToolbar,
  DOCUMENT_TOOLBAR_LABEL,
} from "@repo/app/documents/components/artifact-canvas-toolbar";
import { AttachmentsRowView } from "@repo/app/documents/components/attachments-row";
import { DocumentMetadataBar } from "@repo/app/documents/components/document-metadata-bar";
import { DocumentRichTextToolbar } from "@repo/app/documents/components/document-rich-text-toolbar";
import { PublishVersionButton } from "@repo/app/documents/components/version-actions-toolbar";
import { ArtifactCanvasPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-canvas-panel";
import type { GenericCommentRecord } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-comments-rail";
import { documentDetailsTabConfig } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import { DETAILS_TAB_DOCUMENT_DETAILS_TITLE } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { toast } from "@repo/design-system/components/ui/sonner";
import { LogInIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ArtifactVersionControl } from "./artifact-version-control";
import {
  DOCUMENT_DESIGN_ACTIVITY_ROWS,
  DOCUMENT_DESIGN_ARTIFACT,
  DOCUMENT_DESIGN_ATTACHMENTS,
  DOCUMENT_DESIGN_BLANK_ACTIVITY_ROWS,
  DOCUMENT_DESIGN_BLANK_ARTIFACT,
  DOCUMENT_DESIGN_BLANK_VERSIONS,
  DOCUMENT_DESIGN_BODY,
  DOCUMENT_DESIGN_COMMENTS,
  DOCUMENT_DESIGN_LATEST_CONTENT,
  DOCUMENT_DESIGN_METADATA,
  DOCUMENT_DESIGN_PASTED_IMAGE,
  DOCUMENT_DESIGN_PASTED_IMAGE_VERSION,
  DOCUMENT_DESIGN_TEXT_COMMENT,
  DOCUMENT_DESIGN_VERSIONS,
} from "./document-detail-design-fixtures";
import {
  DocumentDesignActivityPanel,
  DocumentDesignDetailsPanel,
  DocumentDesignSessionsPanel,
  type DocumentDesignTab,
  type DocumentDetailPageHeaderParts,
  DocumentFamilyDetailDesignShell,
} from "./document-detail-design-shell";

export const DOCUMENT_DESIGN_OLDER_VERSIONS = {
  current: 3,
  latest: 5,
} as const;

export const DocumentDesignState = {
  Default: "default",
  TextComment: "text-comment",
  BlankDocument: "blank-document",
  DesktopSignedOut: "desktop-signed-out",
  OlderVersion: "older-version",
  UnsavedChanges: "unsaved-changes",
} as const;
export type DocumentDesignState =
  (typeof DocumentDesignState)[keyof typeof DocumentDesignState];

export const DOCUMENT_EMPTY_BODY_PLACEHOLDER = "Start writing...";

export const DOCUMENT_UNTITLED_PLACEHOLDER = "Untitled document";

export function DocumentDetailDesignPreview({
  initialTab = ArtifactDetailTab.Artifact,
  pageHeader,
  state = DocumentDesignState.Default,
}: Readonly<{
  initialTab?: DocumentDesignTab;
  pageHeader?: (parts: DocumentDetailPageHeaderParts) => ReactNode;
  state?: DocumentDesignState;
}>) {
  if (state === DocumentDesignState.DesktopSignedOut) {
    return <DocumentSignedOutDesign />;
  }
  return (
    <DocumentDetailDesignPage
      initialTab={initialTab}
      pageHeader={pageHeader}
      state={state}
    />
  );
}

function DocumentDetailDesignPage({
  initialTab,
  pageHeader,
  state,
}: Readonly<{
  initialTab: DocumentDesignTab;
  pageHeader?: (parts: DocumentDetailPageHeaderParts) => ReactNode;
  state: DocumentDesignState;
}>) {
  const blank = state === DocumentDesignState.BlankDocument;
  const versions = useDesignVersions(
    designVersionsFor(state),
    state === DocumentDesignState.UnsavedChanges
  );
  return (
    <DocumentFamilyDetailDesignShell
      artifact={
        blank ? DOCUMENT_DESIGN_BLANK_ARTIFACT : DOCUMENT_DESIGN_ARTIFACT
      }
      comments={designComments(state)}
      initialTab={initialTab}
      key={state}
      onRestoreVersion={versions.restore}
      pageHeader={pageHeader}
      panels={({ comments }) => ({
        [ArtifactDetailTab.Artifact]: (
          <DocumentArtifactPanel
            blank={blank}
            comments={comments}
            versions={versions}
          />
        ),
        [ArtifactDetailTab.Sessions]: <DocumentSessionsDesignPanel />,
        [ArtifactDetailTab.Details]: (
          <DocumentDetailsDesignPanel
            artifact={blank ? DOCUMENT_DESIGN_BLANK_ARTIFACT : undefined}
          />
        ),
        [ArtifactDetailTab.Activity]: (
          <DocumentActivityDesignPanel
            rows={blank ? DOCUMENT_DESIGN_BLANK_ACTIVITY_ROWS : undefined}
          />
        ),
      })}
      quoteSelection={selectedDocumentBodyQuote}
      viewingOlderVersion={versions.version < versions.latest}
    />
  );
}

function designVersionsFor(state: DocumentDesignState) {
  if (state === DocumentDesignState.BlankDocument) {
    return DOCUMENT_DESIGN_BLANK_VERSIONS;
  }
  return state === DocumentDesignState.OlderVersion
    ? DOCUMENT_DESIGN_OLDER_VERSIONS
    : DOCUMENT_DESIGN_VERSIONS;
}

export type DesignVersions = Readonly<{
  version: number;
  latest: number;
  hasUnsavedChanges: boolean;
  setVersion: (version: number) => void;
  restore: () => void;
  publish: () => void;
}>;

export function useDesignVersions(
  initial: { current: number; latest: number },
  unsaved = false
): DesignVersions {
  const [version, setVersion] = useState<number>(initial.current);
  const [latest, setLatest] = useState<number>(initial.latest);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(unsaved);
  return {
    version,
    latest,
    hasUnsavedChanges,
    setVersion,
    restore: () => {
      const restored = latest + 1;
      toast.success(restoredVersionMessage(version, restored));
      setLatest(restored);
      setVersion(restored);
    },
    publish: () => {
      const published = latest + 1;
      setLatest(published);
      setVersion(published);
      setHasUnsavedChanges(false);
    },
  };
}

function designComments(
  state: DocumentDesignState
): readonly GenericCommentRecord[] {
  if (state === DocumentDesignState.TextComment) {
    return [DOCUMENT_DESIGN_TEXT_COMMENT, ...DOCUMENT_DESIGN_COMMENTS];
  }
  return state === DocumentDesignState.BlankDocument
    ? []
    : DOCUMENT_DESIGN_COMMENTS;
}

function DocumentSignedOutDesign() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState
        action={<Button type="button">Sign in</Button>}
        description="Documents live in your ClosedLoop workspace. Sign in to read, edit and comment on this one."
        icon={LogInIcon}
        title="Sign in to open this document"
      />
    </div>
  );
}

export function DocumentDesignToolbar({
  documentId = DOCUMENT_DESIGN_ARTIFACT.id,
  onFileSelected = () => undefined,
  versions,
}: Readonly<{
  documentId?: string;
  onFileSelected?: (file: File) => void;
  versions?: DesignVersions;
}>) {
  const own = useDesignVersions(DOCUMENT_DESIGN_VERSIONS);
  const { version, latest, hasUnsavedChanges, setVersion, restore, publish } =
    versions ?? own;
  const editable = version === latest;
  return (
    <ArtifactCanvasToolbar
      edgeToEdge
      editBar={
        editable ? (
          <DocumentRichTextToolbar
            className="border-0 bg-transparent p-0"
            editor={null}
            onPasteMarkdown={() => undefined}
          />
        ) : null
      }
      label={DOCUMENT_TOOLBAR_LABEL}
      left={
        <DocumentMetadataBar
          className="py-0"
          documentId={documentId}
          documentType={DocumentType.Doc}
          metadata={DOCUMENT_DESIGN_METADATA}
          onFileSelected={onFileSelected}
        />
      }
      publish={
        editable ? (
          <PublishVersionButton
            hasUnsavedChanges={hasUnsavedChanges}
            onSaveVersion={publish}
          />
        ) : null
      }
      right={
        <ArtifactVersionControl
          currentVersion={version}
          latestVersion={latest}
          onRestore={restore}
          onVersionChange={setVersion}
        />
      }
    />
  );
}

export function restoredVersionMessage(from: number, to: number): string {
  return `v${from} restored as v${to}`;
}

export function DocumentArtifactPanel({
  blank = false,
  comments = DOCUMENT_DESIGN_COMMENTS,
  versions,
}: Readonly<{
  blank?: boolean;
  versions?: DesignVersions;
  comments?: readonly GenericCommentRecord[];
}>) {
  const highlights = documentCommentHighlights(comments);
  const documentId = blank
    ? DOCUMENT_DESIGN_BLANK_ARTIFACT.id
    : DOCUMENT_DESIGN_ARTIFACT.id;
  const [files, setFiles] = useState<FileAttachment[]>(() =>
    blank ? [] : [...DOCUMENT_DESIGN_DOCUMENT_ATTACHMENTS]
  );
  const showsPastedImage =
    !blank &&
    (versions?.version ?? DOCUMENT_DESIGN_VERSIONS.latest) >=
      DOCUMENT_DESIGN_PASTED_IMAGE_VERSION &&
    files.some(({ id }) => id === DOCUMENT_DESIGN_PASTED_IMAGE.id);
  return (
    <ArtifactCanvasPanel label="Document">
      <DocumentDesignToolbar
        documentId={documentId}
        onFileSelected={(file) =>
          setFiles((current) => [
            ...current,
            designAttachmentFrom(file, documentId),
          ])
        }
        versions={versions}
      />
      <AttachmentsRowView
        attachments={files}
        className="pt-4"
        latestContent={DOCUMENT_DESIGN_LATEST_CONTENT}
        onDelete={(attachment) =>
          setFiles((current) =>
            current.filter(({ id }) => id !== attachment.id)
          )
        }
        onDownload={() => undefined}
        renderedContent={showsPastedImage ? DOCUMENT_DESIGN_LATEST_CONTENT : ""}
      />
      <article
        className="space-y-6 pt-6"
        {...{ [DOCUMENT_BODY_ATTRIBUTE]: "" }}
      >
        {blank ? (
          <h2 className="font-semibold text-2xl text-muted-foreground">
            {DOCUMENT_UNTITLED_PLACEHOLDER}
          </h2>
        ) : (
          <h2 className="font-semibold text-2xl">
            {DOCUMENT_DESIGN_ARTIFACT.title}
          </h2>
        )}
        {blank ? (
          <textarea
            aria-label="Document body"
            className="min-h-40 w-full resize-none border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground"
            placeholder={DOCUMENT_EMPTY_BODY_PLACEHOLDER}
          />
        ) : (
          DOCUMENT_DESIGN_BODY.map((section, index) => (
            <section className="space-y-3" key={section.heading}>
              <h3 className="font-semibold text-lg">{section.heading}</h3>
              {section.paragraphs.map((paragraph) => (
                <p className="text-sm leading-relaxed" key={paragraph}>
                  <HighlightedText highlights={highlights} text={paragraph} />
                </p>
              ))}
              {index === PASTED_IMAGE_SECTION && showsPastedImage ? (
                // biome-ignore lint/performance/noImgElement: a fixture data URI, as the attachment chips draw it
                <img
                  alt={DOCUMENT_DESIGN_PASTED_IMAGE.filename}
                  className="h-40 w-64 rounded-md border object-cover"
                  height={160}
                  src={DOCUMENT_DESIGN_PASTED_IMAGE.previewUrl}
                  width={256}
                />
              ) : null}
            </section>
          ))
        )}
      </article>
    </ArtifactCanvasPanel>
  );
}

const DOCUMENT_BODY_ATTRIBUTE = "data-document-body";

const HIGHLIGHT_CLASS = "rounded-xs bg-highlight text-inherit";

export function documentCommentHighlights(
  comments: readonly GenericCommentRecord[]
): string[] {
  return comments.flatMap((comment) => {
    if (
      comment.status === "resolved" ||
      comment.parentId !== undefined ||
      comment.anchor?.kind !== CommentAnchorKind.Text
    ) {
      return [];
    }
    const quote = comment.anchor.quote?.exact ?? comment.anchorPreview;
    return quote ? [quote] : [];
  });
}

function HighlightedText({
  highlights,
  text,
}: Readonly<{ highlights: readonly string[]; text: string }>) {
  let first: { index: number; quote: string } | null = null;
  for (const quote of highlights) {
    const index = quote ? text.indexOf(quote) : -1;
    if (index >= 0 && (first === null || index < first.index)) {
      first = { index, quote };
    }
  }
  if (first === null) {
    return text;
  }
  const end = first.index + first.quote.length;
  return (
    <>
      {text.slice(0, first.index)}
      <mark className={HIGHLIGHT_CLASS}>{first.quote}</mark>
      <HighlightedText highlights={highlights} text={text.slice(end)} />
    </>
  );
}

export function selectedDocumentBodyQuote(root: HTMLElement): string | null {
  const selection = globalThis.getSelection?.();
  if (!selection || selection.isCollapsed) {
    return null;
  }
  const body = documentBodyOf(selection.anchorNode);
  if (
    !(
      body &&
      root.contains(body) &&
      documentBodyOf(selection.focusNode) === body
    )
  ) {
    return null;
  }
  const quote = selection.toString().trim();
  return quote === "" ? null : quote;
}

function documentBodyOf(node: Node | null): Element | null {
  const element =
    node instanceof Element ? node : (node?.parentElement ?? null);
  return element?.closest(`[${DOCUMENT_BODY_ATTRIBUTE}]`) ?? null;
}

export function DocumentSessionsDesignPanel() {
  return <DocumentDesignSessionsPanel />;
}

export function DocumentDetailsDesignPanel({
  artifact = DOCUMENT_DESIGN_ARTIFACT,
}: Readonly<{ artifact?: GenericArtifact }>) {
  return (
    <DocumentDesignDetailsPanel
      config={(host) => documentDetailsTabConfig(host, artifact)}
      label={DETAILS_TAB_DOCUMENT_DETAILS_TITLE}
    />
  );
}

const DOCUMENT_DESIGN_DOCUMENT_ATTACHMENTS: readonly FileAttachment[] = [
  ...DOCUMENT_DESIGN_ATTACHMENTS,
  DOCUMENT_DESIGN_PASTED_IMAGE,
];

const PASTED_IMAGE_SECTION = 1;

function designAttachmentFrom(file: File, documentId: string): FileAttachment {
  return {
    id: globalThis.crypto.randomUUID(),
    artifactId: documentId,
    filename: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    createdAt: new Date().toISOString(),
    createdById: "design-viewer",
    purpose: AttachmentPurpose.Context,
    previewUrl:
      file.type.startsWith("image/") &&
      typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(file)
        : undefined,
  };
}

export function DocumentActivityDesignPanel({
  rows = DOCUMENT_DESIGN_ACTIVITY_ROWS,
}: Readonly<{ rows?: readonly ActivityTimelineRow[] }>) {
  return <DocumentDesignActivityPanel label="Document activity" rows={rows} />;
}
