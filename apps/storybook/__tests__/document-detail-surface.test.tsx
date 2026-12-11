import {
  DOCUMENTS_BREADCRUMB_LABEL,
  documentPageCrumbLabel,
} from "@repo/app/documents/lib/document-breadcrumbs";
import { DocumentDetailActionLabel } from "@repo/app/documents/lib/document-detail-actions";
import { CommentsPaneToggleLabel } from "@repo/app/shared/components/comments/comments-pane-toggle";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { composeStory } from "@storybook/react";
import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { describe, expect, it, vi } from "vitest";
import documentDetailMeta, {
  Default as defaultStory,
  HistoricalVersion as historicalStory,
} from "../stories/surfaces/document-detail.stories";

type AppCoreParams = {
  apiRoutes: FixtureRoute[];
  queryData: readonly (readonly unknown[])[];
  enabledFlags?: readonly string[];
};

const CASE_TIMEOUT_MS = 30_000;
const MORE_OPTIONS_LABEL = "More options";
const BODY_LINE = "Watch the first deploy.";

const DOCUMENT_HEADING = /Document/;
const DOCUMENT = documentDetailMeta.args.document;
const HISTORICAL = historicalStory.args?.document;

async function mountAndOpenOverflow(story: ReturnType<typeof composeStory>) {
  await story.run();
  const more = await screen.findByRole(
    "button",
    { name: MORE_OPTIONS_LABEL },
    { timeout: 15_000 }
  );
  await userEvent.click(more);
  await screen.findByRole("menu");
}

describe("Document Detail header", () => {
  it(
    "links the Documents crumb, offers the four latest-version actions, and no restore",
    async () => {
      await mountAndOpenOverflow(
        composeStory(defaultStory, documentDetailMeta)
      );

      expect(
        screen.getAllByRole("menuitem").map((item) => item.textContent)
      ).toEqual([
        DocumentDetailActionLabel.ExportMarkdown,
        DocumentDetailActionLabel.CopyMarkdown,
        DocumentDetailActionLabel.MoveToProject,
        DocumentDetailActionLabel.Delete,
      ]);
      await userEvent.keyboard("{Escape}");

      const crumbs = screen.getByRole("navigation", { name: "breadcrumb" });
      expect(
        within(crumbs).getByRole("link", { name: DOCUMENTS_BREADCRUMB_LABEL })
      ).toHaveAttribute("href", "/documents");
      expect(
        within(crumbs).getByText(documentPageCrumbLabel(DOCUMENT))
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: CommentsPaneToggleLabel.Hide })
      ).toBeVisible();
    },
    CASE_TIMEOUT_MS
  );

  it(
    "renders the document's body through the editor",
    async () => {
      expect(DOCUMENT.version.content).toContain(BODY_LINE);
      await composeStory(defaultStory, documentDetailMeta).run();

      expect(
        await screen.findByText(BODY_LINE, undefined, { timeout: 15_000 })
      ).toBeInTheDocument();
    },
    CASE_TIMEOUT_MS
  );

  it(
    "Delete opens the scaffold's delete dialog",
    async () => {
      await mountAndOpenOverflow(
        composeStory(defaultStory, documentDetailMeta)
      );

      await userEvent.click(
        screen.getByRole("menuitem", { name: DocumentDetailActionLabel.Delete })
      );

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("heading")).toHaveTextContent(
        DOCUMENT_HEADING
      );
    },
    CASE_TIMEOUT_MS
  );

  it(
    "on a historical version, Restore Version posts the old content as a new version",
    async () => {
      if (!HISTORICAL) {
        throw new Error("HistoricalVersion story has no document arg");
      }
      const params = historicalStory.parameters?.appCore as AppCoreParams;
      const versionsPath = `/documents/${HISTORICAL.id}/versions`;
      const original = params.apiRoutes.find(
        (route) => route.method === "POST" && route.path === versionsPath
      );
      if (!original) {
        throw new Error("story registers no versions route");
      }
      const posted = vi.fn(original.respond);
      const story = composeStory(
        {
          ...historicalStory,
          parameters: {
            ...historicalStory.parameters,
            appCore: {
              ...params,
              apiRoutes: params.apiRoutes.map((route) =>
                route === original ? { ...route, respond: posted } : route
              ),
            },
          },
        },
        documentDetailMeta
      );
      await mountAndOpenOverflow(story);

      await userEvent.click(
        screen.getByRole("menuitem", {
          name: DocumentDetailActionLabel.RestoreVersion,
        })
      );

      await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
      expect(posted.mock.calls[0]?.[0]).toMatchObject({
        body: { content: HISTORICAL.version.content },
      });
    },
    CASE_TIMEOUT_MS
  );

  it(
    "with no flags set: offers the comments toggle and reports its expanded state",
    async () => {
      await composeStory(defaultStory, documentDetailMeta).run();
      const toggle = await screen.findByRole(
        "button",
        { name: CommentsPaneToggleLabel.Hide },
        { timeout: 15_000 }
      );
      expect(toggle).toHaveAttribute("aria-expanded", "true");

      await userEvent.click(toggle);
      await waitFor(() =>
        expect(toggle).toHaveAttribute("aria-expanded", "false")
      );

      await userEvent.click(toggle);
      await waitFor(() =>
        expect(toggle).toHaveAttribute("aria-expanded", "true")
      );
    },
    CASE_TIMEOUT_MS
  );
});
