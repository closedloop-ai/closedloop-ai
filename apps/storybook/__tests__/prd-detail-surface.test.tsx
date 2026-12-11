import { DOCUMENTS_BREADCRUMB_LABEL } from "@repo/app/documents/lib/document-breadcrumbs";
import { DocumentDetailActionLabel } from "@repo/app/documents/lib/document-detail-actions";
import { CommentsPaneToggleLabel } from "@repo/app/shared/components/comments/comments-pane-toggle";
import { CommentsPaneOpenKey } from "@repo/app/shared/components/comments/use-comments-pane-state";
import { composeStory } from "@storybook/react";
import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { describe, expect, it } from "vitest";
import prdDetailMeta, {
  Default as defaultStory,
  FreshlyGenerated as freshStory,
  HistoricalVersion as historicalStory,
} from "../stories/surfaces/prd-detail.stories";

const CASE_TIMEOUT_MS = 30_000;
const ACTIONS_LABEL = "Actions";
const MORE_OPTIONS_LABEL = "More options";
const PANEL_STATE_KEY = CommentsPaneOpenKey.DocumentArtifact;

const PRD_DEFAULT = prdDetailMeta.args.document;
const PROJECT = requireProject(PRD_DEFAULT);
const TEAM = PROJECT.teams?.[0];
if (!TEAM) {
  throw new Error("default PRD fixture carries no team");
}

function requireProject(document: typeof PRD_DEFAULT) {
  if (!document.project) {
    throw new Error(`${document.slug} fixture carries no project`);
  }
  return document.project;
}

async function mountEditor(story: ReturnType<typeof composeStory>) {
  await story.run();
  await screen.findByRole(
    "button",
    { name: MORE_OPTIONS_LABEL },
    { timeout: 15_000 }
  );
}

async function mountAndOpenOverflow(story: ReturnType<typeof composeStory>) {
  await mountEditor(story);
  await userEvent.click(
    screen.getByRole("button", { name: MORE_OPTIONS_LABEL })
  );
  await screen.findByRole("menu");
}

function menuItem(name: string) {
  return screen.getByRole("menuitem", { name });
}

describe("PRD Detail header", () => {
  it(
    "default: team/project crumbs and no Actions menu",
    async () => {
      await mountEditor(composeStory(defaultStory, prdDetailMeta));

      expect(screen.queryByRole("button", { name: ACTIONS_LABEL })).toBeNull();
      const crumbs = screen.getByRole("navigation", { name: "breadcrumb" });
      expect(
        within(crumbs).getByRole("link", { name: TEAM.name })
      ).toHaveAttribute("href", `/teams/${TEAM.id}/projects`);
      expect(
        within(crumbs).getByRole("link", { name: PROJECT.name })
      ).toHaveAttribute("href", `/teams/${TEAM.id}/projects/${PROJECT.id}`);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "overflow: the four latest-version actions; Restore is absent on the latest version",
    async () => {
      await mountAndOpenOverflow(composeStory(defaultStory, prdDetailMeta));
      expect(
        screen.getAllByRole("menuitem").map((item) => item.textContent)
      ).toEqual([
        DocumentDetailActionLabel.ExportMarkdown,
        DocumentDetailActionLabel.CopyMarkdown,
        DocumentDetailActionLabel.MoveToProject,
        DocumentDetailActionLabel.Delete,
      ]);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "freshly generated (no project): Documents crumb only",
    async () => {
      await mountEditor(composeStory(freshStory, prdDetailMeta));

      const crumbs = screen.getByRole("navigation", { name: "breadcrumb" });
      expect(
        within(crumbs).getByRole("link", { name: DOCUMENTS_BREADCRUMB_LABEL })
      ).toHaveAttribute("href", "/documents");
      expect(within(crumbs).queryAllByRole("link")).toHaveLength(1);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "historical version: the overflow offers Restore Version",
    async () => {
      await mountAndOpenOverflow(composeStory(historicalStory, prdDetailMeta));

      expect(menuItem(DocumentDetailActionLabel.RestoreVersion)).toBeVisible();
      await userEvent.click(menuItem(DocumentDetailActionLabel.RestoreVersion));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    },
    CASE_TIMEOUT_MS
  );

  it(
    "offers the comments toggle with no flags set, and each click flips the persisted panel state",
    async () => {
      await composeStory(defaultStory, prdDetailMeta).run();
      const toggles = await screen.findAllByRole(
        "button",
        { name: CommentsPaneToggleLabel.Hide },
        { timeout: 15_000 }
      );
      expect(toggles).toHaveLength(1);
      const [toggle] = toggles;
      if (!toggle) {
        throw new Error("expected exactly one comments toggle");
      }
      expect(globalThis.localStorage.getItem(PANEL_STATE_KEY)).toBeNull();
      await userEvent.click(toggle);
      await waitFor(() =>
        expect(globalThis.localStorage.getItem(PANEL_STATE_KEY)).toBe("false")
      );
      await userEvent.click(toggle);
      await waitFor(() =>
        expect(globalThis.localStorage.getItem(PANEL_STATE_KEY)).toBe("true")
      );
    },
    CASE_TIMEOUT_MS
  );
});
