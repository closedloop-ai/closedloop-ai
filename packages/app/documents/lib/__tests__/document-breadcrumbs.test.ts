import { describe, expect, it } from "vitest";
import {
  buildDocumentBreadcrumbs,
  DOCUMENTS_BREADCRUMB_LABEL,
} from "../document-breadcrumbs";

const buildOrgPath = (path: string) => `/acme${path}`;

const ORG_DOCUMENT = { slug: "DOC-7", title: "Release notes", project: null };
const PROJECT_DOCUMENT = {
  slug: "PRD-12",
  title: "Checkout redesign",
  project: {
    id: "p-1",
    name: "Q4 launch",
    teams: [{ id: "t-1", name: "Platform" }],
  },
};

describe("buildDocumentBreadcrumbs", () => {
  it("leads back to Documents and ends on the slug and title", () => {
    expect(buildDocumentBreadcrumbs(ORG_DOCUMENT, buildOrgPath)).toEqual([
      { label: DOCUMENTS_BREADCRUMB_LABEL, href: "/acme/documents" },
      { label: "DOC-7 Release notes" },
    ]);
  });

  it("puts the team and project between Documents and the document", () => {
    expect(buildDocumentBreadcrumbs(PROJECT_DOCUMENT, buildOrgPath)).toEqual([
      { label: DOCUMENTS_BREADCRUMB_LABEL, href: "/acme/documents" },
      { label: "Platform", href: "/acme/teams/t-1/projects" },
      { label: "Q4 launch", href: "/acme/teams/t-1/projects/p-1" },
      { label: "PRD-12 Checkout redesign" },
    ]);
  });

  it("shows no project crumbs for a project with no team", () => {
    const document = {
      ...PROJECT_DOCUMENT,
      project: { ...PROJECT_DOCUMENT.project, teams: [] },
    };
    expect(buildDocumentBreadcrumbs(document, buildOrgPath)).toEqual([
      { label: DOCUMENTS_BREADCRUMB_LABEL, href: "/acme/documents" },
      { label: "PRD-12 Checkout redesign" },
    ]);
  });
});
