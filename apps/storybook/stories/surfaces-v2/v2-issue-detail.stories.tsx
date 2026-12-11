import { IssueStatus } from "@repo/api/src/types/document";
import { ACTIVITY_QUERY_DATA } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import { ARTIFACT_EDIT_BAR_LABEL } from "@repo/app/documents/components/artifact-canvas-toolbar";
import { documentPageCrumbLabel } from "@repo/app/documents/lib/document-breadcrumbs";
import { IssueCanvasRegion } from "@repo/app/issues/components/detail-v2/issue-canvas-sections";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { DocumentEditorContainer } from "@/app/(authenticated)/[orgSlug]/documents/[slug]/document-editor-container";
import { DocumentRoutePage, documentRoute } from "./document-route-page";
import {
  artifactLinksFixture,
  documentTabRoute,
  issueAttachmentFixture,
  olderVersionOf,
  pendingBySlugRoute,
} from "./fixtures/document-detail-fixtures";
import {
  ISSUE_BRANCHES,
  ISSUE_COMMENTED_PASSAGE,
  ISSUE_PARENT,
  issueBody,
  issueFixture,
  issueScenarioRoutes,
  issueTextComment,
  issueWholeComment,
} from "./fixtures/issue-detail-fixtures";
import { withLiveRoute } from "./live-route";

// No controls: each story is a fixture state of the composed page.

const meta = {
  title: "Surfaces/Artifacts/Issues/Issue Detail",
  tags: ["preview"],
  decorators: [withLiveRoute],
  render: () => (
    <DocumentRoutePage
      activePath="/issues"
      container={DocumentEditorContainer}
      slug={issueFixture.slug}
    />
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: documentRoute("issues", issueFixture.slug),
    appCore: {
      apiRoutes: issueScenarioRoutes(),
      queryData: ACTIVITY_QUERY_DATA,
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

const COMMENTS_RAIL = { name: "Comments" } as const;
const SHOW_EVENTS_RE = /^Show \d+ events/;
const TOOLBAR = IssueCanvasRegion.Toolbar;
const RESTORE_VERSION = "Restore Version";
const PUBLISH = "Publish";
const SETTLED = { timeout: 10_000 } as const;

function findToolbar(canvasElement: HTMLElement) {
  return within(canvasElement).findByRole("region", { name: TOOLBAR }, SETTLED);
}

async function editorReady(canvasElement: HTMLElement) {
  await within(await findToolbar(canvasElement)).findByRole(
    "button",
    { name: RESTORE_VERSION },
    SETTLED
  );
}

function scenario(
  overrides: Parameters<typeof issueScenarioRoutes>[0]
): Pick<Story, "parameters"> {
  return {
    parameters: { appCore: { apiRoutes: issueScenarioRoutes(overrides) } },
  };
}

export const Default: Story = {
  parameters: { storySweep: { timeoutMs: 10_000 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const titles = await canvas.findAllByRole(
      "heading",
      { level: 1, name: documentPageCrumbLabel(issueFixture) },
      SETTLED
    );
    await expect(titles[0]).toBeVisible();
    const tablist = canvas.getByRole("tablist", {
      name: "Artifact detail sections",
    });
    await expect(
      within(tablist)
        .getAllByRole("tab")
        .map((tab) => tab.textContent)
    ).toEqual(["Artifact", "Sessions", "Details", "Activity"]);
    const restore = await within(await findToolbar(canvasElement)).findByRole(
      "button",
      { name: RESTORE_VERSION },
      SETTLED
    );
    for (const region of Object.values(IssueCanvasRegion)) {
      await expect(
        await canvas.findByRole("region", { name: region }, SETTLED)
      ).toBeVisible();
    }
    const toolbar = canvas.getByRole("region", { name: TOOLBAR });
    const publish = within(toolbar).getByRole("button", { name: PUBLISH });
    const editBar = within(toolbar).getByRole("toolbar", {
      name: ARTIFACT_EDIT_BAR_LABEL,
    });
    await expect(editBar).not.toContainElement(restore);
    await expect(editBar).not.toContainElement(publish);
    const rail = await canvas.findByRole(
      "complementary",
      COMMENTS_RAIL,
      SETTLED
    );
    await expect(
      await within(rail).findByText(ISSUE_COMMENTED_PASSAGE, {}, SETTLED)
    ).toBeVisible();
    await expect(
      within(rail).getByText(issueWholeComment.comments[0]?.body ?? "")
    ).toBeVisible();

    const [fold] = await canvas.findAllByRole(
      "button",
      { name: SHOW_EVENTS_RE },
      SETTLED
    );
    if (fold === undefined) {
      throw new Error("no fold row in the Activity brief");
    }
    await userEvent.click(fold);
    await expect(
      canvas.getByRole("tab", { name: "Activity", selected: true })
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
    await expect(canvas.queryByRole("region", { name: TOOLBAR })).toBeNull();
    await userEvent.click(canvas.getByRole("tab", { name: "Artifact" }));
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: [pendingBySlugRoute(issueFixture), ...issueScenarioRoutes()],
    },
  },
};

export const New: Story = {
  ...scenario({
    assignee: null,
    branches: [],
    status: IssueStatus.Triage,
    subIssues: [],
    threads: [],
  }),
  play: async ({ canvasElement }) => {
    await editorReady(canvasElement);
    const canvas = within(canvasElement);
    await waitFor(
      () => expect(canvas.getByText("No branch yet")).toBeVisible(),
      SETTLED
    );
    await expect(
      canvas.queryByRole("region", { name: IssueCanvasRegion.SubIssues })
    ).toBeNull();
  },
};

export const InProgressNoBranch: Story = scenario({
  branches: [],
  status: IssueStatus.InProgress,
  subIssues: [],
});

export const OneBranch: Story = scenario({
  branches: [ISSUE_BRANCHES.inReview],
  status: IssueStatus.InReview,
  subIssues: [],
});

export const SeveralBranches: Story = {
  ...scenario({
    branches: [ISSUE_BRANCHES.inProgress, ISSUE_BRANCHES.inReview],
    status: IssueStatus.InProgress,
  }),
  play: async ({ canvasElement }) => {
    await editorReady(canvasElement);
    await waitFor(
      () =>
        expect(
          within(canvasElement).getByRole("heading", {
            level: 3,
            name: "Branches",
          })
        ).toBeVisible(),
      SETTLED
    );
  },
};

export const ClosedNotMerged: Story = scenario({
  branches: [ISSUE_BRANCHES.closed],
  subIssues: [],
});

export const SubIssue: Story = {
  ...scenario({
    branches: [ISSUE_BRANCHES.inReview],
    parent: ISSUE_PARENT,
    status: IssueStatus.InReview,
    subIssues: [],
  }),
  play: async ({ canvasElement }) => {
    await editorReady(canvasElement);
    await waitFor(
      () =>
        expect(
          within(canvasElement).getByText("Sub-issue of", { exact: false })
        ).toBeVisible(),
      SETTLED
    );
  },
};

export const TextComment: Story = {
  ...scenario({ threads: [issueTextComment] }),
  play: async ({ canvasElement }) => {
    await editorReady(canvasElement);
    const rail = await within(canvasElement).findByRole(
      "complementary",
      COMMENTS_RAIL,
      SETTLED
    );
    await expect(
      await within(rail).findByText(ISSUE_COMMENTED_PASSAGE, {}, SETTLED)
    ).toBeVisible();
  },
};

export const IssueComment: Story = {
  ...scenario({ threads: [issueWholeComment] }),
  play: async ({ canvasElement }) => {
    await editorReady(canvasElement);
    const rail = await within(canvasElement).findByRole(
      "complementary",
      COMMENTS_RAIL,
      SETTLED
    );
    await expect(
      await within(rail).findByText(
        issueWholeComment.comments[0]?.body ?? "",
        {},
        SETTLED
      )
    ).toBeVisible();
    await expect(within(rail).queryByText(ISSUE_COMMENTED_PASSAGE)).toBeNull();
  },
};

export const NoPlanYet: Story = {
  parameters: {
    appCore: {
      apiRoutes: issueScenarioRoutes({ links: artifactLinksFixture }),
    },
  },
};

const issueWithTwoVersions = { ...issueFixture, latestVersion: 2 };

export const OlderVersion: Story = {
  parameters: {
    liveRoute: documentRoute("issues", issueFixture.slug, 1),
    appCore: {
      apiRoutes: issueScenarioRoutes({}, issueWithTwoVersions, {
        1: olderVersionOf(issueWithTwoVersions, 1, issueBody),
      }),
    },
  },
  play: async ({ canvasElement }) => {
    await editorReady(canvasElement);
    await waitFor(
      () =>
        expect(
          within(
            within(canvasElement).getByRole("region", { name: TOOLBAR })
          ).getByRole("button", { name: RESTORE_VERSION })
        ).toBeVisible(),
      SETTLED
    );
    await expect(
      within(canvasElement).queryByRole("toolbar", {
        name: ARTIFACT_EDIT_BAR_LABEL,
      })
    ).toBeNull();
  },
};

export const SessionsTab: Story = {
  parameters: {
    liveRoute: documentTabRoute(
      "issues",
      issueFixture.slug,
      ArtifactDetailTab.Sessions
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Sessions", selected: true },
        SETTLED
      )
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("region", { name: TOOLBAR })).toBeNull();
    await expect(
      await canvas.findByRole("complementary", COMMENTS_RAIL, SETTLED)
    ).toBeInTheDocument();
  },
};

export const DetailsTab: Story = {
  parameters: {
    liveRoute: documentTabRoute(
      "issues",
      issueFixture.slug,
      ArtifactDetailTab.Details
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Details", selected: true },
        SETTLED
      )
    ).toBeInTheDocument();
    for (const name of ["Artifact details", "Associated artifacts"]) {
      await expect(
        await canvas.findByRole("heading", { level: 2, name }, SETTLED)
      ).toBeVisible();
    }
    await expect(canvas.queryByRole("region", { name: TOOLBAR })).toBeNull();
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
  },
};

export const ActivityTab: Story = {
  parameters: {
    liveRoute: documentTabRoute(
      "issues",
      issueFixture.slug,
      ArtifactDetailTab.Activity
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "tab",
        { name: "Activity", selected: true },
        SETTLED
      )
    ).toBeInTheDocument();
    await expect(
      await canvas.findByRole("list", { name: "Activity" }, SETTLED)
    ).toBeVisible();
    await expect(canvas.queryByRole("complementary", COMMENTS_RAIL)).toBeNull();
  },
};

export const LiveWithAttachments: Story = {
  ...scenario({ attachments: [issueAttachmentFixture] }),
  play: async ({ canvasElement }) => {
    await editorReady(canvasElement);
    const canvas = within(canvasElement);
    await waitFor(
      () =>
        expect(
          canvas.getByRole("button", {
            name: `Download ${issueAttachmentFixture.filename}`,
          })
        ).toBeVisible(),
      SETTLED
    );
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
};
