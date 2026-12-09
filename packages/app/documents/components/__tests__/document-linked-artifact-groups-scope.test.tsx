import {
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { BranchProductEligibility } from "@repo/api/src/types/branch-product-eligibility";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import { ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  collaboratorsRoute,
  DOCUMENT_ID,
  DocumentShellDetailsHarness,
  documentDetail,
  pickerRoutes,
} from "./document-shell-details-fixtures";

const PRD_9_ROW = /PRD-9/;
const SES_7_ROW = /SES-7/;
const DEP_4_ROW = /DEP-4/;
const FEAT_LINKED_ROW = /feat\/linked/;

const ORG_PREFIX = "/org-test";

const PAGE = linkEndpoint({ id: DOCUMENT_ID, type: ArtifactType.Document });
const LINKS: ArtifactLinkWithEndpoints[] = [
  resolvedLink(
    "to-prd",
    LinkType.Produces,
    PAGE,
    linkEndpoint({
      id: "prd-9",
      name: "Linked PRD",
      slug: "PRD-9",
      subtype: ArtifactSubtype.Prd,
      type: ArtifactType.Document,
    })
  ),
  resolvedLink(
    "to-session",
    LinkType.RelatesTo,
    linkEndpoint({
      id: "session 7",
      name: "Linked session",
      slug: "SES-7",
      type: ArtifactType.Session,
    }),
    PAGE
  ),
  resolvedLink(
    "to-branch",
    LinkType.Produces,
    PAGE,
    linkEndpoint({
      hasCompatibilityProviderFallback: true,
      id: "branch-3",
      name: "feat/linked",
      productEligibility: BranchProductEligibility.Eligible,
      slug: "BR-3",
      type: ArtifactType.Branch,
    })
  ),
  resolvedLink(
    "to-deployment",
    LinkType.RelatesTo,
    PAGE,
    linkEndpoint({
      externalUrl: "https://preview.example.test",
      id: "deployment-4",
      name: "Preview",
      slug: "DEP-4",
      type: ArtifactType.Deployment,
    })
  ),
];

function resolvedRoute(reads: string[]): FixtureRoute {
  return {
    method: "GET",
    path: "/artifact-links/resolved",
    respond: ({ searchParams }) => {
      reads.push(searchParams.get("artifactId") ?? "");
      return { items: LINKS };
    },
  };
}

function details({
  active = true,
  enabledFlags = [],
  reads,
}: {
  active?: boolean;
  enabledFlags?: readonly string[];
  reads: string[];
}) {
  return (
    <AppCoreStoryProviders
      apiRoutes={[resolvedRoute(reads), collaboratorsRoute(), ...pickerRoutes]}
      enabledFlags={enabledFlags}
    >
      <TooltipProvider>
        <DocumentShellDetailsHarness
          active={active}
          document={documentDetail()}
        />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
}

describe("DocumentLinkedArtifactGroupsScope (ISS-12860)", () => {
  it("draws the document's links on its Details, each at its own destination", async () => {
    render(details({ reads: [] }));

    expect(
      await screen.findByRole("link", { name: PRD_9_ROW })
    ).toHaveAttribute("href", `${ORG_PREFIX}/documents/PRD-9`);
    expect(screen.getByRole("link", { name: SES_7_ROW })).toHaveAttribute(
      "href",
      `${ORG_PREFIX}/sessions/session%207`
    );
    expect(screen.getByRole("link", { name: DEP_4_ROW })).toHaveAttribute(
      "href",
      "https://preview.example.test"
    );
  });

  it("opens a branch on its compatibility route while branch navigation is off", async () => {
    render(details({ reads: [] }));

    expect(
      await screen.findByRole("link", { name: FEAT_LINKED_ROW })
    ).toHaveAttribute("href", `${ORG_PREFIX}/build/branch-3`);
  });

  it("opens a branch on Branch Details once branch navigation is on", async () => {
    render(
      details({
        enabledFlags: [ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY],
        reads: [],
      })
    );

    expect(
      await screen.findByRole("link", { name: FEAT_LINKED_ROW })
    ).toHaveAttribute("href", `${ORG_PREFIX}/branches/branch-3`);
  });

  it("holds the links read until Details is shown, then reads on the same mount", async () => {
    const reads: string[] = [];
    const view = render(details({ active: false, reads }));
    await screen.findByText("Checkout redesign");

    expect(reads).toEqual([]);
    expect(screen.queryByRole("link", { name: PRD_9_ROW })).toBeNull();

    view.rerender(details({ active: true, reads }));

    expect(await screen.findByRole("link", { name: PRD_9_ROW })).toBeVisible();
    await waitFor(() => expect(reads).toEqual([DOCUMENT_ID]));
  });
});
