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
  planDetailFixture,
} from "./fixtures/document-detail-fixtures";
import { withLiveRoute } from "./live-route";

const meta = {
  title: "Surfaces/Other Pages/Implementation Plans/Plan Detail",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => (
    <DocumentRoutePage
      activePath="/implementation-plans"
      container={DocumentEditorContainer}
      slug={planDetailFixture.slug}
    />
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: documentRoute("implementation-plans", planDetailFixture.slug),
    appCore: { apiRoutes: documentDetailRoutes(planDetailFixture) },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const titles = await canvas.findAllByRole(
      "heading",
      { level: 1, name: documentPageCrumbLabel(planDetailFixture) },
      { timeout: 10_000 }
    );
    await expect(titles[0]).toBeVisible();
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        pendingBySlugRoute(planDetailFixture),
        ...documentDetailRoutes(planDetailFixture),
      ],
    },
  },
};

export const Draft: Story = {
  parameters: {
    appCore: {
      apiRoutes: documentDetailRoutes({
        ...planDetailFixture,
        status: DocumentStatus.Draft,
      }),
    },
  },
};

export const HistoricalVersion: Story = {
  parameters: {
    liveRoute: documentRoute("implementation-plans", planDetailFixture.slug, 1),
    appCore: {
      apiRoutes: documentDetailRoutes(planDetailFixture, {
        versions: {
          1: olderVersionOf(
            planDetailFixture,
            1,
            "# Session trace timeline: implementation plan\n\n## Approach\nExtend the session trace to show a whole branch.\n"
          ),
        },
      }),
    },
  },
};
