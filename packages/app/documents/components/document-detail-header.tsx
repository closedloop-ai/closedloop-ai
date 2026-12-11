"use client";

import type { DocumentWithProject } from "@repo/api/src/types/document";
import { FavoriteButton } from "@repo/app/documents/components/favorite-button";
import {
  type BreadcrumbEntry,
  Header,
} from "@repo/app/documents/editors/shared/header";
import { buildDocumentBreadcrumbs } from "@repo/app/documents/lib/document-breadcrumbs";
import { DocumentDetailActionLabel } from "@repo/app/documents/lib/document-detail-actions";
import { MoveToProjectBulkActionIcon } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { useArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import {
  NAV_FROM_PARAM,
  NavReferrerSurface,
  resolveNavReferrerSurface,
} from "@repo/app/shared/lib/nav-referrer";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import {
  CopyIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  TrashIcon,
} from "lucide-react";
import type { ReactNode } from "react";

export type DocumentDetailActionsMenuProps = {
  isViewingHistorical: boolean;
  onExportMarkdown: () => void;
  onCopyMarkdown: () => void;
  onRestoreVersion: () => void;
  onMoveToProject: () => void;
  onDelete: () => void;
};

export type DocumentDetailHeaderProps = DocumentDetailActionsMenuProps & {
  document: DocumentWithProject;
  breadcrumbRoot?: BreadcrumbEntry;
  commentsToggle: ReactNode;
};

export function DocumentDetailHeader({
  breadcrumbRoot,
  document,
  isViewingHistorical,
  commentsToggle,
  onExportMarkdown,
  onCopyMarkdown,
  onRestoreVersion,
  onMoveToProject,
  onDelete,
}: Readonly<DocumentDetailHeaderProps>) {
  const contentOnly = useArtifactDetailContentOnly();
  const buildOrgPath = useOrgPath();
  const documentBreadcrumbs = buildDocumentBreadcrumbs(document, buildOrgPath);
  const fromInbox =
    resolveNavReferrerSurface(useSearchParamsValue().get(NAV_FROM_PARAM)) ===
    NavReferrerSurface.Inbox;
  const breadcrumbs = documentCrumbs({
    breadcrumbRoot,
    documentBreadcrumbs,
    inboxHref: fromInbox ? buildOrgPath("/inbox") : null,
  });

  if (contentOnly) {
    return null;
  }

  return (
    <Header
      afterBreadcrumbs={<FavoriteButton artifactId={document.id} />}
      breadcrumbs={breadcrumbs}
      moreMenu={
        <DocumentDetailActionsMenu
          isViewingHistorical={isViewingHistorical}
          onCopyMarkdown={onCopyMarkdown}
          onDelete={onDelete}
          onExportMarkdown={onExportMarkdown}
          onMoveToProject={onMoveToProject}
          onRestoreVersion={onRestoreVersion}
        />
      }
    >
      {commentsToggle}
    </Header>
  );
}

export function DocumentDetailActionsMenu({
  isViewingHistorical,
  onExportMarkdown,
  onCopyMarkdown,
  onRestoreVersion,
  onMoveToProject,
  onDelete,
}: Readonly<DocumentDetailActionsMenuProps>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button aria-label="More options" size="icon-sm" variant="ghost">
          <MoreHorizontalIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onExportMarkdown}>
          <DownloadIcon aria-hidden />
          {DocumentDetailActionLabel.ExportMarkdown}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onCopyMarkdown}>
          <CopyIcon aria-hidden />
          {DocumentDetailActionLabel.CopyMarkdown}
        </DropdownMenuItem>
        {isViewingHistorical ? (
          <DropdownMenuItem onClick={onRestoreVersion}>
            <RotateCcwIcon aria-hidden />
            {DocumentDetailActionLabel.RestoreVersion}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={onMoveToProject}>
          <MoveToProjectBulkActionIcon />
          {DocumentDetailActionLabel.MoveToProject}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onDelete} variant="destructive">
          <TrashIcon aria-hidden />
          {DocumentDetailActionLabel.Delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function documentCrumbs({
  breadcrumbRoot,
  documentBreadcrumbs,
  inboxHref,
}: {
  breadcrumbRoot: BreadcrumbEntry | undefined;
  documentBreadcrumbs: BreadcrumbEntry[];
  inboxHref: string | null;
}): BreadcrumbEntry[] {
  const last = documentBreadcrumbs.at(-1);
  if (inboxHref && last) {
    return [{ label: "Inbox", href: inboxHref }, last];
  }
  return breadcrumbRoot
    ? [breadcrumbRoot, ...documentBreadcrumbs.slice(1)]
    : documentBreadcrumbs;
}
