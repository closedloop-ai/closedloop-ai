"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  DocumentDetailErrorBoundary,
  type DocumentDetailExceptionReporter,
  documentNotFound,
} from "@repo/app/documents/components/document-detail-error-boundary";
import {
  useReadLatestKnownDocumentVersion,
  useSeedLatestDocumentBySlug,
} from "@repo/app/documents/hooks/use-document-version-cache";
import {
  type SelectVersion,
  useDocumentVersionParam,
} from "@repo/app/documents/hooks/use-document-version-param";
import {
  useDocumentBySlug,
  useEnsureDocumentBySlug,
} from "@repo/app/documents/hooks/use-documents";
import { DOCUMENT_ARTIFACT_ROUTE_CONFIG } from "@repo/app/documents/lib/document-artifact-route-config";
import { ApiError } from "@repo/app/shared/api/api-error";
import { ArtifactDetailLoading } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-loading";
import { ARTIFACT_LOADING_TITLE } from "@repo/app/shared/components/artifact-detail-shell/artifact-tab";

import { type ComponentType, useEffect, useRef } from "react";

export type VersionedDocumentEditorProps = {
  currentVersion: number;
  document: DocumentDetail;
  onVersionChange: (version: number) => void;
};

type VersionedDocumentEditorContainerProps = {
  editor: ComponentType<VersionedDocumentEditorProps>;
  slug: string;
  reportException?: DocumentDetailExceptionReporter;
};

export function VersionedDocumentEditorContainer({
  editor,
  slug,
  reportException,
}: Readonly<VersionedDocumentEditorContainerProps>) {
  const { version: selectedVersion, selectVersion } = useDocumentVersionParam();
  return (
    <DocumentDetailErrorBoundary
      reportException={reportException}
      resetKey={selectedVersion}
    >
      <VersionedDocumentEditorContent
        editor={editor}
        selectedVersion={selectedVersion}
        selectVersion={selectVersion}
        slug={slug}
      />
    </DocumentDetailErrorBoundary>
  );
}

function VersionedDocumentEditorContent({
  editor: Editor,
  selectedVersion,
  selectVersion,
  slug,
}: Readonly<{
  editor: ComponentType<VersionedDocumentEditorProps>;
  selectedVersion: number | undefined;
  selectVersion: SelectVersion;
  slug: string;
}>) {
  const lastPickedVersionRef = useRef<number | undefined>(undefined);
  const pushedVersionsRef = useRef<(number | undefined)[]>([]);
  const ensureDocumentBySlug = useEnsureDocumentBySlug();
  const seedLatestDocumentBySlug = useSeedLatestDocumentBySlug();
  const readLatestKnownVersion = useReadLatestKnownDocumentVersion();
  const {
    data: document,
    isLoading,
    error,
  } = useDocumentBySlug(slug, selectedVersion);
  useEffect(() => {
    const landedAt = pushedVersionsRef.current.indexOf(selectedVersion);
    if (landedAt === -1) {
      pushedVersionsRef.current = [];
      lastPickedVersionRef.current = undefined;
      return;
    }
    pushedVersionsRef.current = pushedVersionsRef.current.slice(landedAt + 1);
  }, [selectedVersion]);
  useEffect(
    () => () => {
      lastPickedVersionRef.current = undefined;
    },
    []
  );

  if (isLoading) {
    return (
      <ArtifactDetailLoading
        label={ARTIFACT_LOADING_TITLE}
        route={DOCUMENT_ARTIFACT_ROUTE_CONFIG}
      />
    );
  }

  if (error instanceof ApiError && error.isNotFound()) {
    return documentNotFound();
  }

  if (!document) {
    if (error) {
      throw error;
    }
    return documentNotFound();
  }

  const currentVersion = document.version.version;
  const handleVersionChange = (version: number) => {
    lastPickedVersionRef.current = version;
    if (version === currentVersion && selectedVersion === undefined) {
      return;
    }
    ensureDocumentBySlug(slug, version).then(
      (resolved) => {
        if (lastPickedVersionRef.current !== version) {
          return;
        }
        const isLatest =
          resolved.version.version === readLatestKnownVersion(slug);
        if (isLatest) {
          seedLatestDocumentBySlug(slug, resolved);
        }
        if (selectVersion(version, { isLatest })) {
          pushedVersionsRef.current.push(isLatest ? undefined : version);
        }
      },
      () => undefined
    );
  };

  return (
    <Editor
      currentVersion={currentVersion}
      document={document}
      onVersionChange={handleVersionChange}
    />
  );
}
