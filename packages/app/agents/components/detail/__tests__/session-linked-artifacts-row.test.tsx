import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import {
  type ArtifactLinkEndpoint,
  ArtifactType,
} from "@repo/api/src/types/artifact";
import {
  DOCUMENT_ROUTE_PREFIX,
  DocumentType,
} from "@repo/api/src/types/document";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  getDocumentTypeRoute,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import { linkEndpoint } from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  createSessionResolvedDocumentLinks,
  manySessionDocumentEndpoints,
  sessionDocumentEndpoints,
} from "../session-linked-documents-fixture";
import { SessionShellDetails } from "../session-shell-details";

const ISSUE_LINK = /ISS-4544 Name of ISS-4544/;
const UNRESOLVED_DOCUMENT = /SES-7/;
const ABSOLUTE_HREF = "https://app.closedloop.ai/acme/documents/ISS-4544";
const SESSION = createAgentSessionDetailFixture();

describe("canonical Session associated documents (ISS-4793, ISS-4898, PLN-2175)", () => {
  it.each([
    ["ISS-4544", DocumentType.Feature],
    ["FEA-4375", DocumentType.Feature],
    ["PRD-538", DocumentType.Prd],
    ["PLN-988", DocumentType.ImplementationPlan],
    ["DOC-1", DocumentType.Doc],
  ])(
    "uses the production route builder for %s (%s)",
    async (slug, documentType) => {
      expect(
        sessionDocumentEndpoints.find((endpoint) => endpoint.slug === slug)
          ?.subtype
      ).toBe(documentType);
      renderDocuments({ href: webBuildArtifactHref });
      const link = await screen.findByRole("link", { name: new RegExp(slug) });
      expect(link).toHaveAttribute(
        "href",
        `/acme/${DOCUMENT_ROUTE_PREFIX}/${slug}`
      );
      expect(link).not.toHaveAttribute("target");
      expect(link.tabIndex).toBe(0);
    }
  );

  it("keeps an unresolvable document named without a dead link", async () => {
    renderDocuments({
      documents: [
        linkEndpoint({
          id: "unsupported",
          name: "Name of SES-7",
          slug: "SES-7",
          subtype: null,
          type: ArtifactType.Document,
        }),
      ],
      href: webBuildArtifactHref,
    });
    expect(await screen.findByText("SES-7")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: UNRESOLVED_DOCUMENT })
    ).toBeNull();
    expect(screen.getByText("Name of SES-7")).toBeVisible();
  });

  it("keeps settled labels when a host has no href builder", async () => {
    renderDocuments();
    expect(await screen.findByText("ISS-4544")).toBeVisible();
    expect(screen.queryByRole("link", { name: ISSUE_LINK })).toBeNull();
    expect(screen.getByText("Name of ISS-4544")).toBeVisible();
  });

  it("keeps external document destinations external", async () => {
    renderDocuments({ href: () => ABSOLUTE_HREF });
    const link = await screen.findByRole("link", { name: ISSUE_LINK });
    expect(link).toHaveAttribute("href", ABSOLUTE_HREF);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });

  it("keeps a document keyboard reachable with its full accessible name", async () => {
    const user = userEvent.setup();
    renderDocuments({ href: webBuildArtifactHref });
    const link = await screen.findByRole("link", { name: ISSUE_LINK });
    for (
      let index = 0;
      index < 50 && document.activeElement !== link;
      index += 1
    ) {
      await user.tab();
    }
    expect(link).toHaveFocus();
    expect(link).not.toHaveAttribute("title");
  });

  it("exposes every resolved document instead of a six-pill disclosure", async () => {
    renderDocuments({
      documents: manySessionDocumentEndpoints,
      href: webBuildArtifactHref,
    });
    for (const endpoint of manySessionDocumentEndpoints) {
      expect(
        await screen.findByRole("link", {
          name: new RegExp(endpoint.slug ?? endpoint.id),
        })
      ).toHaveAttribute(
        "href",
        `/acme/${DOCUMENT_ROUTE_PREFIX}/${endpoint.slug}`
      );
    }
  });
});

function webBuildArtifactHref(artifact: SessionLinkedArtifact): string | null {
  return withOrgSlug(
    "acme",
    getDocumentTypeRoute(artifact.documentType, artifact.slug)
  );
}

function renderDocuments({
  documents = sessionDocumentEndpoints,
  href,
}: {
  documents?: ArtifactLinkEndpoint[];
  href?: (artifact: SessionLinkedArtifact) => string | null;
} = {}) {
  return render(
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "GET",
          path: "/artifact-links/resolved",
          respond: () =>
            createSessionResolvedDocumentLinks(SESSION.id, documents),
        },
      ]}
    >
      <SessionShellDetails
        buildArtifactHref={href}
        displayedStatus={SESSION_STATUS.INACTIVE}
        session={SESSION}
      />
    </AppCoreStoryProviders>
  );
}
