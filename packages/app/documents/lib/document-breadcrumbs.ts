import type { DocumentWithProject } from "@repo/api/src/types/document";
import type { BreadcrumbEntry } from "@repo/app/documents/editors/shared/header";
import type { OrgPathBuilder } from "@repo/navigation/navigation-adapter";

export const DOCUMENTS_BREADCRUMB_LABEL = "Documents" as const;

export function documentPageCrumbLabel(
  document: Pick<DocumentWithProject, "slug" | "title">
): string {
  return `${document.slug} ${document.title}`;
}

export function documentProjectCrumbs(
  document: Pick<DocumentWithProject, "project">,
  buildOrgPath: OrgPathBuilder
): BreadcrumbEntry[] {
  const project = document.project;
  const team = project?.teams?.[0];
  if (!(project && team)) {
    return [];
  }
  return [
    { label: team.name, href: buildOrgPath(`/teams/${team.id}/projects`) },
    {
      label: project.name,
      href: buildOrgPath(`/teams/${team.id}/projects/${project.id}`),
    },
  ];
}

export function buildDocumentBreadcrumbs(
  document: Pick<DocumentWithProject, "slug" | "title" | "project">,
  buildOrgPath: OrgPathBuilder
): BreadcrumbEntry[] {
  return [
    { label: DOCUMENTS_BREADCRUMB_LABEL, href: buildOrgPath("/documents") },
    ...documentProjectCrumbs(document, buildOrgPath),
    { label: documentPageCrumbLabel(document) },
  ];
}
