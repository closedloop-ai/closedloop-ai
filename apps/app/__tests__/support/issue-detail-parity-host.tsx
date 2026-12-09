import type { DocumentWithProject } from "@repo/api/src/types/document";
import {
  DocumentDetailHeader,
  type DocumentDetailHeaderProps,
} from "@repo/app/documents/components/document-detail-header";
import { artifactFavoriteKeys } from "@repo/app/documents/hooks/artifact-favorite-keys";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import { vi } from "vitest";

export function IssueDetailParityHost({
  breadcrumbRoot,
  document,
  navigationAdapter,
}: Readonly<{
  breadcrumbRoot?: DocumentDetailHeaderProps["breadcrumbRoot"];
  document: DocumentWithProject;
  navigationAdapter: NavigationAdapter;
}>) {
  return (
    <AppCoreStoryProviders
      navigationAdapter={navigationAdapter}
      queryData={[[artifactFavoriteKeys.list(), []]]}
    >
      <DocumentDetailHeader
        breadcrumbRoot={breadcrumbRoot}
        commentsToggle={null}
        document={document}
        isViewingHistorical={false}
        onCopyMarkdown={vi.fn()}
        onDelete={vi.fn()}
        onExportMarkdown={vi.fn()}
        onMoveToProject={vi.fn()}
        onRestoreVersion={vi.fn()}
      />
    </AppCoreStoryProviders>
  );
}
