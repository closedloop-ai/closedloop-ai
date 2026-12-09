"use client";

import {
  IMAGE_MIME_TYPES,
  isImageMimeType,
  MAX_ATTACHMENT_FILE_SIZE_BYTES,
} from "@repo/api/src/types/attachment";
import { useDocSyncExtension } from "@repo/collaboration/client/doc-sync-extension";
import {
  type DocSyncRoomHandle,
  useDocSyncIsSynced,
  useDocSyncRoom,
} from "@repo/collaboration/client/doc-sync-room";
import { toast } from "@repo/design-system/components/ui/sonner";
import { cn } from "@repo/design-system/lib/utils";
import type { RichTextEditorProps, TiptapEditor } from "@repo/rich-text";
import { RichTextEditor } from "@repo/rich-text";
import { type AnyExtension, Extension } from "@tiptap/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useResolveInlineImages,
  useUploadInlineImage,
} from "../hooks/use-attachments";

type RichTextEditorHostProps = {
  documentId?: string;
  value: string;
  onChange: (value: string) => void;
  editorUsesRoomContent: boolean;
  onEditorReady?: (editor: TiptapEditor | null) => void;
  onContentReady?: () => void;
  placeholder?: string;
  readOnly?: boolean;
  className?: string;
  scrollMode?: "inner" | "outer";
  externalToolbar?: boolean;
  commentMarkExtension?: AnyExtension;
};

type InlineImageEditorOptions = Pick<
  RichTextEditorProps,
  | "inlineImagesEnabled"
  | "onInlineImageUploadError"
  | "resolveInlineImages"
  | "uploadInlineImage"
  | "validateInlineImageFile"
>;

export function useInlineImageEditorOptions(
  documentId?: string
): InlineImageEditorOptions {
  const uploadInlineImage = useUploadInlineImage(documentId ?? "");
  const resolveInlineImages = useResolveInlineImages(documentId ?? "");
  const canUseInlineImages = !!documentId;

  const validateInlineImageFile = useCallback((file: File) => {
    if (!isImageMimeType(file.type)) {
      return `Inline images must be ${IMAGE_MIME_TYPES.join(", ")}`;
    }
    if (file.size > MAX_ATTACHMENT_FILE_SIZE_BYTES) {
      return "Inline images must be 10 MiB or smaller";
    }
    return null;
  }, []);

  return useMemo(
    () => ({
      inlineImagesEnabled: canUseInlineImages,
      onInlineImageUploadError: (message: string) => {
        uploadInlineImage.reset();
        toast.error(message);
      },
      resolveInlineImages: canUseInlineImages
        ? (attachmentIds: string[]) => {
            return resolveInlineImages.mutateAsync(attachmentIds);
          }
        : undefined,
      uploadInlineImage: canUseInlineImages
        ? (file: File) => uploadInlineImage.mutateAsync(file)
        : undefined,
      validateInlineImageFile: canUseInlineImages
        ? validateInlineImageFile
        : undefined,
    }),
    [
      canUseInlineImages,
      resolveInlineImages.mutateAsync,
      uploadInlineImage.mutateAsync,
      uploadInlineImage.reset,
      validateInlineImageFile,
    ]
  );
}

export function RichTextEditorHost({
  documentId,
  value,
  onChange,
  editorUsesRoomContent,
  onEditorReady,
  onContentReady,
  placeholder,
  readOnly,
  className,
  scrollMode = "inner",
  externalToolbar,
  commentMarkExtension,
}: Readonly<RichTextEditorHostProps>) {
  const inlineImageOptions = useInlineImageEditorOptions(documentId);

  if (!editorUsesRoomContent) {
    return (
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          scrollMode !== "outer" && "overflow-hidden",
          className
        )}
      >
        <RichTextEditor
          externalToolbar={externalToolbar}
          {...inlineImageOptions}
          onChange={onChange}
          onEditorReady={onEditorReady}
          placeholder={placeholder}
          readOnly={readOnly}
          scrollMode={scrollMode}
          value={value}
        />
      </div>
    );
  }

  return (
    <RichTextEditorHostWithDocSync
      className={className}
      commentMarkExtension={commentMarkExtension}
      externalToolbar={externalToolbar}
      inlineImageOptions={inlineImageOptions}
      onChange={onChange}
      onContentReady={onContentReady}
      onEditorReady={onEditorReady}
      placeholder={placeholder}
      readOnly={readOnly}
      scrollMode={scrollMode}
      value={value}
    />
  );
}

type DocSyncEditorProps = Omit<
  RichTextEditorHostProps,
  "editorUsesRoomContent" | "documentId"
> & {
  inlineImageOptions: InlineImageEditorOptions;
};

function RichTextEditorHostWithDocSync({
  className,
  scrollMode = "inner",
  ...editorProps
}: Readonly<DocSyncEditorProps>) {
  const room = useDocSyncRoom()?.room ?? null;
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        scrollMode !== "outer" && "overflow-hidden",
        className
      )}
    >
      {room ? (
        <DocSyncRichTextEditor
          {...editorProps}
          key={docSyncRoomKey(room)}
          scrollMode={scrollMode}
        />
      ) : null}
    </div>
  );
}

function DocSyncRichTextEditor({
  value,
  onChange,
  onEditorReady,
  onContentReady,
  placeholder,
  readOnly,
  scrollMode,
  externalToolbar,
  inlineImageOptions,
  commentMarkExtension,
}: Readonly<Omit<DocSyncEditorProps, "className">>) {
  const docSyncExtension = useDocSyncExtension();
  const extension = useMemo(
    () =>
      docSyncExtension && commentMarkExtension
        ? Extension.create({
            name: "docSyncWithCommentMarks",
            addExtensions: () => [docSyncExtension, commentMarkExtension],
          })
        : docSyncExtension,
    [docSyncExtension, commentMarkExtension]
  );
  const isSynced = useDocSyncIsSynced();
  const [hasEditor, setHasEditor] = useState(false);
  const handleEditorReady = useCallback(
    (editor: TiptapEditor | null) => {
      setHasEditor(editor !== null);
      onEditorReady?.(editor);
    },
    [onEditorReady]
  );

  const hasSignalledReady = useRef(false);
  useEffect(() => {
    if (isSynced && hasEditor && !hasSignalledReady.current) {
      hasSignalledReady.current = true;
      onContentReady?.();
    }
  }, [isSynced, hasEditor, onContentReady]);

  if (!extension) {
    return null;
  }
  return (
    <RichTextEditor
      externalToolbar={externalToolbar}
      {...inlineImageOptions}
      collaborationExtension={extension}
      onChange={onChange}
      onEditorReady={handleEditorReady}
      placeholder={placeholder}
      readOnly={readOnly}
      scrollMode={scrollMode}
      value={value}
    />
  );
}

function docSyncRoomKey(room: DocSyncRoomHandle): number {
  let key = docSyncRoomKeys.get(room.provider);
  if (key === undefined) {
    nextDocSyncRoomKey += 1;
    key = nextDocSyncRoomKey;
    docSyncRoomKeys.set(room.provider, key);
  }
  return key;
}

const docSyncRoomKeys = new WeakMap<object, number>();
let nextDocSyncRoomKey = 0;
