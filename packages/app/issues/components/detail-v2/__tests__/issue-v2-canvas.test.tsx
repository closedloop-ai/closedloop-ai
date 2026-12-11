// @vitest-environment jsdom

import { documentDetail } from "@repo/app/documents/components/__tests__/document-shell-details-fixtures";
import { ISSUE_CANVAS_LINKS_READ } from "@repo/app/documents/hooks/use-artifact-links";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IssueV2CanvasSections } from "../issue-v2-canvas";

const mocks = vi.hoisted(() => ({
  useResolvedArtifactLinks: vi.fn(() => ({
    data: [],
    isError: false,
    isSuccess: true,
  })),
}));

vi.mock(
  "@repo/app/documents/hooks/use-artifact-links",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/hooks/use-artifact-links")
    >()),
    useResolvedArtifactLinks: mocks.useResolvedArtifactLinks,
  })
);

const DOCUMENT = documentDetail();

const MAX_PAGES = 20;
const ACTIVITY_LOADING = "Loading activity";

function page(showCanvas: boolean, onPage: () => void) {
  return (
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "GET",
          path: `/documents/${DOCUMENT.id}/activity`,
          respond: () => {
            onPage();
            return { items: [], nextCursor: "more" };
          },
        },
      ]}
    >
      {showCanvas ? (
        <IssueV2CanvasSections document={DOCUMENT} onShowActivity={vi.fn()} />
      ) : null}
    </AppCoreStoryProviders>
  );
}

async function pagingStopped() {
  await waitFor(() =>
    expect(screen.queryByLabelText(ACTIVITY_LOADING)).toBeNull()
  );
}

describe("IssueV2CanvasSections' activity read (ISS-13436, review A4)", () => {
  it("reads at most 20 pages of history for the summary, however many there are", async () => {
    let pages = 0;
    const onPage = () => {
      pages += 1;
    };
    render(page(true, onPage));

    await waitFor(() => expect(pages).toBe(MAX_PAGES));
    await pagingStopped();
    expect(pages).toBe(MAX_PAGES);
  });

  it("reads no more pages when the issue is opened again while its history is cached", async () => {
    let pages = 0;
    const onPage = () => {
      pages += 1;
    };
    const view = render(page(true, onPage));
    await waitFor(() => expect(pages).toBe(MAX_PAGES));

    await pagingStopped();

    view.rerender(page(false, onPage));
    view.rerender(page(true, onPage));

    expect(screen.queryByLabelText(ACTIVITY_LOADING)).toBeNull();
    await pagingStopped();
    expect(pages).toBe(MAX_PAGES);
  });
});

describe("IssueV2CanvasSections' links read (ISS-13609)", () => {
  it("asks the direct links read for branch measurements", async () => {
    render(page(true, vi.fn()));

    await pagingStopped();
    expect(mocks.useResolvedArtifactLinks).toHaveBeenCalledWith(
      DOCUMENT.id,
      ISSUE_CANVAS_LINKS_READ
    );
    expect(ISSUE_CANVAS_LINKS_READ.branchMeasurements).toBe(true);
  });
});
