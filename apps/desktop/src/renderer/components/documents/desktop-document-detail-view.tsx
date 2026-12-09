import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { CollaborationProviderWrapper } from "@repo/app/documents/components/collaboration-provider-wrapper";
import { documentNotFound } from "@repo/app/documents/components/document-detail-error-boundary";
import { DocumentHostProvider } from "@repo/app/documents/components/document-host-context";
import {
  VersionedDocumentEditorContainer,
  type VersionedDocumentEditorProps,
} from "@repo/app/documents/components/versioned-document-editor-container";
import { DocumentDetailEditor } from "@repo/app/documents/editors/document-detail-editor";
import {
  documentPageCrumbLabel,
  documentProjectCrumbs,
} from "@repo/app/documents/lib/document-breadcrumbs";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { DesktopAuthStatus } from "../../../shared/contracts";
import {
  detailTitleKey,
  usePublishDetailTitle,
} from "../../navigation/detail-title-context";
import { hrefForNavId, NavId } from "../../navigation/route-table";
import { useRendererExceptionReporter } from "../../renderer-exception-reporter";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { DocumentDetailRouteFallback } from "../route-fallbacks";

type DesktopDocumentDetailViewProps = {
  slug: string;
};

export function DesktopDocumentDetailView({
  slug,
}: DesktopDocumentDetailViewProps) {
  const reportException = useRendererExceptionReporter();
  const { state, beginSignIn } = useDesktopAuth();
  if (state.status === DesktopAuthStatus.Loading) {
    return <DocumentDetailRouteFallback />;
  }
  if (
    !(state.status === DesktopAuthStatus.Authenticated && state.organizationId)
  ) {
    return (
      <div className="flex h-full items-center justify-center">
        <Button onClick={() => beginSignIn()}>Sign in</Button>
      </div>
    );
  }
  return (
    <DocumentHostProvider
      deleteRedirectPath={hrefForNavId(NavId.Documents)}
      hideHeaderBreadcrumbs
    >
      <CollaborationProviderWrapper>
        <VersionedDocumentEditorContainer
          editor={DesktopDocumentEditor}
          reportException={reportException}
          slug={slug}
        />
      </CollaborationProviderWrapper>
    </DocumentHostProvider>
  );
}

function DesktopDocumentEditor(props: VersionedDocumentEditorProps) {
  const { document } = props;
  const buildOrgPath = useOrgPath();
  usePublishDetailTitle(
    detailTitleKey("document", document.slug),
    documentPageCrumbLabel(document),
    true,
    documentProjectCrumbs(document, buildOrgPath)
  );
  return <DocumentDetailEditor {...props} onNotFound={documentNotFound} />;
}
