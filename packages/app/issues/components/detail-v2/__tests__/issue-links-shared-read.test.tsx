// @vitest-environment jsdom

import { documentDetail } from "@repo/app/documents/components/__tests__/document-shell-details-fixtures";
import { DocumentLinkedArtifactGroupsScope } from "@repo/app/documents/components/document-linked-artifact-groups-scope";
import { ISSUE_CANVAS_LINKS_READ } from "@repo/app/documents/hooks/use-artifact-links";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IssueV2CanvasSections } from "../issue-v2-canvas";

const DOCUMENT = documentDetail();
const DETAILS_DRAWN = "details-drawn";

function routes(resolvedReads: URLSearchParams[]): FixtureRoute[] {
  return [
    {
      method: "GET",
      path: "/artifact-links/resolved",
      respond: ({ searchParams }) => {
        resolvedReads.push(searchParams);
        return { items: [] };
      },
    },
    {
      method: "GET",
      path: `/documents/${DOCUMENT.id}/activity`,
      respond: () => ({ items: [] }),
    },
  ];
}

describe("Issue detail links read (ISS-13609 review)", () => {
  it("serves the canvas and the Details tab from one links read", async () => {
    const resolvedReads: URLSearchParams[] = [];
    render(
      <AppCoreStoryProviders apiRoutes={routes(resolvedReads)}>
        <IssueV2CanvasSections document={DOCUMENT} onShowActivity={vi.fn()} />
        <DocumentLinkedArtifactGroupsScope
          active
          artifactId={DOCUMENT.id}
          read={ISSUE_CANVAS_LINKS_READ}
        >
          {() => <span>{DETAILS_DRAWN}</span>}
        </DocumentLinkedArtifactGroupsScope>
      </AppCoreStoryProviders>
    );

    await waitFor(() => expect(resolvedReads.length).toBeGreaterThan(0));
    await screen.findByText(DETAILS_DRAWN);
    await waitFor(() => expect(resolvedReads).toHaveLength(1));
    expect(resolvedReads[0]?.get("branchMeasurements")).toBe("true");
  });
});
