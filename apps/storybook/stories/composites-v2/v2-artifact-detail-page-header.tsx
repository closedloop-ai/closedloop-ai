import type { SessionDetailPageHeaderParts } from "@repo/app/agents/components/detail/detail-design/session-detail-design-preview";
import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import type { DocumentDetailPageHeaderParts } from "@repo/app/documents/components/detail-design/document-detail-design-shell";
import type { ReactNode } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import { LIVE_ORG_SLUG } from "../surfaces-v2/live-route";

export function SessionDetailPageHeader({
  commentsToggle,
  overflowMenu,
  status,
  title,
}: SessionDetailPageHeaderParts) {
  return (
    <Header
      afterBreadcrumbs={
        <div className="flex items-center gap-2.5">
          {overflowMenu}
          {status}
        </div>
      }
      breadcrumbs={[
        { label: BranchBackLabel.Sessions, href: `/${LIVE_ORG_SLUG}/sessions` },
        { label: title },
      ]}
    >
      {commentsToggle}
    </Header>
  );
}

export function BranchDetailPageHeader({
  commentsToggle,
  title,
}: BranchDetailPageHeaderParts) {
  return (
    <Header
      breadcrumbs={[
        { label: BranchBackLabel.Branches, href: `/${LIVE_ORG_SLUG}/branches` },
        { label: title },
      ]}
    >
      {commentsToggle}
    </Header>
  );
}

function HeaderComments({
  addComment,
  commentsToggle,
}: DocumentDetailPageHeaderParts) {
  return addComment ? (
    <div className="flex items-center gap-2">
      {addComment}
      {commentsToggle}
    </div>
  ) : (
    commentsToggle
  );
}

function documentCrumb({ slug, title }: DocumentDetailPageHeaderParts) {
  return `${slug} ${title}`;
}

function DocumentHeaderActions({
  actionsMenu,
  favorite,
}: DocumentDetailPageHeaderParts) {
  return (
    <div className="flex items-center gap-1">
      {favorite}
      {actionsMenu}
    </div>
  );
}

export function DocumentDetailPageHeader(parts: DocumentDetailPageHeaderParts) {
  return (
    <Header
      afterBreadcrumbs={<DocumentHeaderActions {...parts} />}
      breadcrumbs={[
        { label: "Documents", href: `/${LIVE_ORG_SLUG}/documents` },
        { label: documentCrumb(parts) },
      ]}
    >
      <HeaderComments {...parts} />
    </Header>
  );
}

export function IssueDetailPageHeader(parts: DocumentDetailPageHeaderParts) {
  return (
    <Header
      afterBreadcrumbs={<DocumentHeaderActions {...parts} />}
      breadcrumbs={[
        { label: "Issues", href: `/${LIVE_ORG_SLUG}/issues` },
        { label: documentCrumb(parts) },
      ]}
    >
      <HeaderComments {...parts} />
    </Header>
  );
}

type BranchDetailPageHeaderParts = {
  title: string;
  commentsToggle: ReactNode;
};
