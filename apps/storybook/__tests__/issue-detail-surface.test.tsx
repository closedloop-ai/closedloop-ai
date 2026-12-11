import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  DOCUMENTS_BREADCRUMB_LABEL,
  documentPageCrumbLabel,
} from "@repo/app/documents/lib/document-breadcrumbs";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { composeStory } from "@storybook/react";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import issueDetailMeta, {
  Default as defaultStory,
  NoPlanYet as noPlanYetStory,
} from "../stories/surfaces/issue-detail.stories";

type AppCoreParams = {
  apiRoutes: FixtureRoute[];
  queryData: ReadonlyArray<readonly [readonly unknown[], unknown]>;
  enabledFlags?: readonly string[];
};

type StoryLike = typeof defaultStory;

const CASE_TIMEOUT_MS = 30_000;
const ACTIONS_LABEL = "Actions";
const MORE_OPTIONS_LABEL = "More options";

const ISSUE_DEFAULT = issueDetailMeta.args.document;

const ISSUE_NO_PLAN = noPlanYetStory.args?.document as DocumentDetail;
const NO_PLAN_PARAMS = noPlanYetStory.parameters?.appCore as AppCoreParams;

function composeWithParams(story: StoryLike, params: AppCoreParams) {
  return composeStory(
    { ...story, parameters: { ...story.parameters, appCore: params } },
    issueDetailMeta
  );
}

function servingDocument(
  params: AppCoreParams,
  document: DocumentDetail,
  extraRoutes: FixtureRoute[] = []
): AppCoreParams {
  const bySlug = `/documents/by-slug/${document.slug}`;
  return {
    ...params,
    apiRoutes: [
      ...params.apiRoutes.map((route) =>
        route.method === "GET" && route.path === bySlug
          ? { ...route, respond: () => document }
          : route
      ),
      ...extraRoutes,
    ],
  };
}

async function mountEditor(story: ReturnType<typeof composeStory>) {
  await story.run();
  await screen.findByRole(
    "button",
    { name: MORE_OPTIONS_LABEL },
    { timeout: 15_000 }
  );
}

describe("Issue Detail header", () => {
  it(
    "renders Documents, team and project breadcrumbs as links, with no Actions menu",
    async () => {
      const story = composeStory(defaultStory, issueDetailMeta);
      await mountEditor(story);

      const project = ISSUE_DEFAULT.project;
      const team = project?.teams?.[0];
      if (!(project && team)) {
        throw new Error("default issue fixture carries no team");
      }
      const header = screen.getByRole("banner");
      expect(
        within(header).getByRole("link", { name: DOCUMENTS_BREADCRUMB_LABEL })
      ).toHaveAttribute("href", "/documents");
      expect(
        within(header).getByRole("link", { name: team.name })
      ).toHaveAttribute("href", `/teams/${team.id}/projects`);
      expect(
        within(header).getByRole("link", { name: project.name })
      ).toHaveAttribute("href", `/teams/${team.id}/projects/${project.id}`);
      expect(
        within(header).queryByRole("button", { name: ACTIONS_LABEL })
      ).toBeNull();
    },
    CASE_TIMEOUT_MS
  );

  it(
    "without a project: only the Documents and page crumbs render",
    async () => {
      const orphan: DocumentDetail = {
        ...ISSUE_NO_PLAN,
        projectId: null,
        project: null,
      };
      const story = composeWithParams(
        noPlanYetStory,
        servingDocument(NO_PLAN_PARAMS, orphan)
      );
      await mountEditor(story);

      const crumbs = within(screen.getByRole("banner")).getByRole(
        "navigation",
        { name: "breadcrumb" }
      );
      expect(
        within(crumbs)
          .queryAllByRole("link")
          .map((link) => link.textContent)
      ).toEqual([DOCUMENTS_BREADCRUMB_LABEL]);
      expect(
        within(crumbs).getByText(documentPageCrumbLabel(orphan))
      ).toBeVisible();
    },
    CASE_TIMEOUT_MS
  );
});
