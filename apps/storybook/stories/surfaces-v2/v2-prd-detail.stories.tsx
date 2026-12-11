import { DocumentStatus } from "@repo/api/src/types/document";
import { documentPageCrumbLabel } from "@repo/app/documents/lib/document-breadcrumbs";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { DocumentEditorContainer } from "@/app/(authenticated)/[orgSlug]/documents/[slug]/document-editor-container";
import { DocumentRoutePage, documentRoute } from "./document-route-page";
import {
  documentDetailRoutes,
  olderVersionOf,
  pendingBySlugRoute,
  prdDetailFixture,
} from "./fixtures/document-detail-fixtures";
import { withLiveRoute } from "./live-route";

const meta = {
  title: "Surfaces/Other Pages/PRDs/PRD Detail",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => (
    <DocumentRoutePage
      activePath="/prds"
      container={DocumentEditorContainer}
      slug={prdDetailFixture.slug}
    />
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: documentRoute("prds", prdDetailFixture.slug),
    appCore: { apiRoutes: documentDetailRoutes(prdDetailFixture) },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const titles = await canvas.findAllByRole(
      "heading",
      { level: 1, name: documentPageCrumbLabel(prdDetailFixture) },
      { timeout: 10_000 }
    );
    await expect(titles[0]).toBeVisible();
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        pendingBySlugRoute(prdDetailFixture),
        ...documentDetailRoutes(prdDetailFixture),
      ],
    },
  },
};

export const FreshlyGenerated: Story = {
  parameters: {
    appCore: {
      apiRoutes: documentDetailRoutes({
        ...prdDetailFixture,
        latestVersion: 1,
        status: DocumentStatus.Draft,
        version: { ...prdDetailFixture.version, version: 1 },
      }),
    },
  },
};

export const HistoricalVersion: Story = {
  parameters: {
    liveRoute: documentRoute("prds", prdDetailFixture.slug, 1),
    appCore: {
      apiRoutes: documentDetailRoutes(prdDetailFixture, {
        versions: {
          1: olderVersionOf(
            prdDetailFixture,
            1,
            "# Session trace timeline\n\n## Problem\nReviewers cannot see an agent branch in one place.\n"
          ),
        },
      }),
    },
  },
};
