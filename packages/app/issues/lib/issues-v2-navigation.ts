import { parseTypedArtifactSlug } from "@repo/api/src/types/artifact-slug-parse";
import {
  DOCUMENT_ROUTE_PREFIX,
  DocumentType,
} from "@repo/api/src/types/document";
import {
  ISSUES_NAV_TITLE,
  PRIMARY_NAV_DESTINATIONS,
} from "@repo/app/shared/lib/primary-nav-destinations";

export function isIssueDocumentSlug(slug: string | null | undefined): boolean {
  return parseTypedArtifactSlug(slug)?.documentType === DocumentType.Feature;
}

export const ISSUES_SECTION = {
  label: ISSUES_NAV_TITLE,
  path:
    PRIMARY_NAV_DESTINATIONS.find(
      (destination) => destination.title === ISSUES_NAV_TITLE
    )?.path ?? "/issues",
} as const;

const DOCUMENT_DETAIL_SEGMENT = `/${DOCUMENT_ROUTE_PREFIX}/`;

export const DocumentDetailSection = {
  Documents: "documents",
  Issues: "issues",
} as const;
export type DocumentDetailSection =
  (typeof DocumentDetailSection)[keyof typeof DocumentDetailSection];

export function documentDetailSlugFromPath(pathname: string): string | null {
  const at = pathname.indexOf(DOCUMENT_DETAIL_SEGMENT);
  if (at === -1) {
    return null;
  }
  return (
    pathname.slice(at + DOCUMENT_DETAIL_SEGMENT.length).split("/")[0] || null
  );
}

export function issueDetailPathInIssuesSection(pathname: string): string {
  const at = pathname.indexOf(DOCUMENT_DETAIL_SEGMENT);
  if (at === -1) {
    return pathname;
  }
  const rest = pathname.slice(at + DOCUMENT_DETAIL_SEGMENT.length);
  const slug = rest.split("/")[0];
  if (!isIssueDocumentSlug(slug)) {
    return pathname;
  }
  return `${pathname.slice(0, at)}${ISSUES_SECTION.path}/${rest}`;
}

export function documentDetailSection(
  slug: string | null | undefined
): DocumentDetailSection {
  return isIssueDocumentSlug(slug)
    ? DocumentDetailSection.Issues
    : DocumentDetailSection.Documents;
}
