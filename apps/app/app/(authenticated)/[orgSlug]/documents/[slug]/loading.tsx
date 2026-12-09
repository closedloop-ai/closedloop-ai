import { DOCUMENT_ARTIFACT_ROUTE_CONFIG } from "@repo/app/documents/lib/document-artifact-route-config";
import { ArtifactDetailLoading } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-loading";
import { ARTIFACT_LOADING_TITLE } from "@repo/app/shared/components/artifact-detail-shell/artifact-tab";

export default function Loading() {
  return (
    <ArtifactDetailLoading
      label={ARTIFACT_LOADING_TITLE}
      route={DOCUMENT_ARTIFACT_ROUTE_CONFIG}
    />
  );
}
