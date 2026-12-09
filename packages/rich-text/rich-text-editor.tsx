"use client";

import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { lazy, Suspense, useEffect, useState } from "react";
import type { RichTextEditorProps } from "./types";

const TiptapEditorCore = lazy(() =>
  import("./tiptap-editor-core").then((mod) => ({
    default: mod.TiptapEditorCore,
  }))
);

export function RichTextEditor({
  value,
  onChange,
  placeholder,
  className,
  ariaLabel,
  readOnly,
  collaborationExtension,
  onEditorReady,
  scrollMode = "inner",
  externalToolbar,
  toolbarMode = "always",
  inlineImagesEnabled,
  uploadInlineImage,
  resolveInlineImages,
  validateInlineImageFile,
  onInlineImageUploadError,
  skeletonClassName,
}: Readonly<RichTextEditorProps>) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {mounted ? (
        <Suspense
          fallback={<EditorSkeleton skeletonClassName={skeletonClassName} />}
        >
          <TiptapEditorCore
            ariaLabel={ariaLabel}
            className={className}
            collaborationExtension={collaborationExtension}
            externalToolbar={externalToolbar}
            inlineImagesEnabled={inlineImagesEnabled}
            onChange={onChange}
            onEditorReady={onEditorReady}
            onInlineImageUploadError={onInlineImageUploadError}
            placeholder={placeholder}
            readOnly={readOnly}
            resolveInlineImages={resolveInlineImages}
            scrollMode={scrollMode}
            toolbarMode={toolbarMode}
            uploadInlineImage={uploadInlineImage}
            validateInlineImageFile={validateInlineImageFile}
            value={value}
          />
        </Suspense>
      ) : (
        <EditorSkeleton skeletonClassName={skeletonClassName} />
      )}
    </div>
  );
}

function EditorSkeleton({
  skeletonClassName,
}: Readonly<{ skeletonClassName?: string }>) {
  if (skeletonClassName) {
    return <Skeleton className={skeletonClassName} />;
  }
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-[calc(100vh-250px)] w-full" />
      <div className="flex justify-center">
        <Skeleton className="h-10 w-80" />
      </div>
    </div>
  );
}
