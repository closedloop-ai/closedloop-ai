"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import type { InboxArtifactTarget } from "@repo/app/inbox/components/inbox-v2-host";
import { useDocumentSlug } from "@repo/app/inbox/hooks/use-document-slug";
import { BranchDetailContent } from "../branches/[branchId]/branch-detail-content";
import { DocumentEditorContainer } from "../documents/[slug]/document-editor-container";
import { SessionDetailContent } from "../sessions/[id]/session-detail-content";

export function InboxArtifactEmbed({
  target,
}: {
  target: InboxArtifactTarget;
}) {
  switch (target.type) {
    case ArtifactType.Document:
      return <DocumentEmbed documentId={target.id} key={target.id} />;
    case ArtifactType.Branch:
      return (
        <BranchDetailContent branchId={target.id} embedded key={target.id} />
      );
    case ArtifactType.Session:
      return (
        <SessionDetailContent embedded key={target.id} sessionId={target.id} />
      );
    default:
      return null;
  }
}

function DocumentEmbed({ documentId }: { documentId: string }) {
  const slug = useDocumentSlug(documentId);
  return slug ? <DocumentEditorContainer slug={slug} /> : null;
}
