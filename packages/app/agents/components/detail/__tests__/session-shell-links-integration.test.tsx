import { SessionPrLifecycleStatus } from "@repo/api/src/types/agent-session";
import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const FEATURE_LINK = /FEA-3628 Pack-scanner worker/;
const PRD_LINK = /PRD-538 Usage insights/;
const PULL_REQUEST_LINK = /#1634 Session Trace PR/;
const SESSION = createAgentSessionDetailFixture({
  prs: [
    {
      num: 1634,
      status: SessionPrLifecycleStatus.Open,
      title: "Session Trace PR",
    },
  ],
});
const SOURCE = linkEndpoint({ id: SESSION.id, type: ArtifactType.Session });
const DOCUMENTS = [
  linkEndpoint({
    id: "feat-1",
    name: "Pack-scanner worker",
    slug: "FEA-3628",
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
  }),
  linkEndpoint({
    id: "prd-1",
    name: "Usage insights",
    slug: "PRD-538",
    subtype: ArtifactSubtype.Prd,
    type: ArtifactType.Document,
  }),
];

describe("Session shell associated-artifact wiring (ISS-10799, PLN-2175)", () => {
  it("uses the host's document hrefs and sends an unlinked PR directly to GitHub", async () => {
    await renderDetails(true);
    expect(
      await screen.findByRole("link", { name: FEATURE_LINK })
    ).toHaveAttribute("href", "/acme/features/FEA-3628");
    expect(screen.getByRole("link", { name: PRD_LINK })).toHaveAttribute(
      "href",
      "/acme/prds/PRD-538"
    );
    const pr = screen.getByRole("link", { name: PULL_REQUEST_LINK });
    expect(pr).toHaveAttribute(
      "href",
      "https://github.com/closedloop-ai/closedloop-ai/pull/1634"
    );
    expect(pr).toHaveAttribute("target", "_blank");
    expect(pr).toHaveTextContent("Open");
  });

  it("keeps resolved document labels without turning them into broken links when the host has no href", async () => {
    await renderDetails(false);
    expect(await screen.findByText("FEA-3628")).toBeVisible();
    expect(screen.getByText("PRD-538")).toBeVisible();
    expect(screen.queryByRole("link", { name: FEATURE_LINK })).toBeNull();
    expect(screen.queryByRole("link", { name: PRD_LINK })).toBeNull();
  });

  it("keeps every resolved document reachable instead of the retired six-pill cap", async () => {
    await renderDetails(false, 9);
    for (let index = 0; index < 9; index += 1) {
      expect(await screen.findByText(`DOC-${index}`)).toBeVisible();
    }
    expect(document.querySelector(".sd3-linked-overflow")).toBeNull();
  });
});

async function renderDetails(withHrefs: boolean, documentCount?: number) {
  const endpoints =
    documentCount === undefined
      ? DOCUMENTS
      : Array.from({ length: documentCount }, (_, index) =>
          linkEndpoint({
            id: `doc-${index}`,
            name: `Doc ${index}`,
            slug: `DOC-${index}`,
            subtype: ArtifactSubtype.Doc,
            type: ArtifactType.Document,
          })
        );
  const routes: FixtureRoute[] = [
    {
      method: "GET",
      path: "/artifact-links/resolved",
      respond: () =>
        endpoints.map((target, index) =>
          resolvedLink(`link-${index}`, LinkType.RelatesTo, SOURCE, target)
        ),
    },
  ];
  render(
    <AppCoreStoryProviders apiRoutes={routes}>
      <AgentSessionShellView
        backHref="/sessions"
        buildArtifactHref={
          withHrefs
            ? (artifact) =>
                `/acme/${artifact.documentType === ArtifactSubtype.Feature ? "features" : "prds"}/${artifact.slug}`
            : undefined
        }
        isLoading={false}
        session={SESSION}
      />
    </AppCoreStoryProviders>
  );
  await userEvent.setup().click(screen.getByRole("tab", { name: "Details" }));
}
