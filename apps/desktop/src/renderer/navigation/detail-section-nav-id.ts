import {
  DocumentDetailSection,
  documentDetailSection,
} from "@repo/app/issues/lib/issues-v2-navigation";
import { projectNavOriginFromSearch } from "@repo/app/shared/lib/nav-project-origin";
import { NavId, type RouteMatch } from "./route-table";

const DOCUMENT_SECTION_NAV_ID: Readonly<Record<DocumentDetailSection, NavId>> =
  {
    [DocumentDetailSection.Documents]: NavId.Documents,
    [DocumentDetailSection.Issues]: NavId.Issues,
  };

export function documentNavId(slug: string | null): NavId {
  return DOCUMENT_SECTION_NAV_ID[documentDetailSection(slug)];
}

export function sidebarNav(
  route: RouteMatch | null,
  search: Pick<URLSearchParams, "get">,
  navId: NavId
): NavId | null {
  if (route?.kind === "project-context" || projectNavOriginFromSearch(search)) {
    return null;
  }
  return route?.kind === "document-detail" ? documentNavId(route.slug) : navId;
}
