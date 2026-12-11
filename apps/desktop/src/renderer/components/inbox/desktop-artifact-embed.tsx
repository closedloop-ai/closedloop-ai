import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import type { InboxArtifactTarget } from "@repo/app/inbox/components/inbox-v2-host";
import { useDocumentSlug } from "@repo/app/inbox/hooks/use-document-slug";
import { BranchDetailView } from "../branches/branch-detail-view";
import { DesktopDocumentDetailView } from "../documents/desktop-document-detail-view";
import { SessionDetailView } from "../sessions/SessionDetailView";

export function renderDesktopArtifact(
  target: InboxArtifactTarget,
  backHref: string
) {
  switch (target.type) {
    case ArtifactType.Document:
      return <DocumentEmbed documentId={target.id} key={target.id} />;
    case ArtifactType.Branch:
      return (
        <BranchDetailView
          backHref={backHref}
          backLabel={BranchBackLabel.Branches}
          branchId={target.id}
          key={target.id}
        />
      );
    case ArtifactType.Session:
      return (
        <SessionDetailView
          backHref={backHref}
          key={target.id}
          sessionId={target.id}
        />
      );
    default:
      return null;
  }
}

function DocumentEmbed({ documentId }: { documentId: string }) {
  const slug = useDocumentSlug(documentId);
  return slug ? <DesktopDocumentDetailView slug={slug} /> : null;
}
