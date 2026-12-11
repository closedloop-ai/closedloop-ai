import {
  DocumentType,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { DOCUMENT_HEADER_PROJECT_DOCUMENT } from "@repo/app/documents/components/document-detail-header-fixtures";
import { DocumentDetailSection } from "@repo/app/issues/lib/issues-v2-navigation";

export const ISSUE_DETAIL_PARITY_DOCUMENT = {
  ...DOCUMENT_HEADER_PROJECT_DOCUMENT,
  slug: "ISS-12",
  type: DocumentType.Feature,
} satisfies DocumentWithProject;

export const ISSUE_DETAIL_PARITY_TITLE = "ISS-12 Checkout redesign";
export const ISSUE_DETAIL_PARITY_PROJECT_TRAIL = [
  { label: "Platform", href: "/teams/t-1/projects" },
  { label: "Q4 launch", href: "/teams/t-1/projects/p-1" },
] as const;

export const ISSUE_DETAIL_PARITY_CASES = [
  {
    section: DocumentDetailSection.Issues,
    label: "Issues",
    rootPath: "/issues",
  },
  {
    section: DocumentDetailSection.Documents,
    label: "Documents",
    rootPath: "/documents",
  },
] as const;
