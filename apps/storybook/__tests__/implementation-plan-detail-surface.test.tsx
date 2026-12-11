import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentDetailActionLabel } from "@repo/app/documents/lib/document-detail-actions";
import { CommentsPaneToggleLabel } from "@repo/app/shared/components/comments/comments-pane-toggle";
import { CommentsPaneOpenKey } from "@repo/app/shared/components/comments/use-comments-pane-state";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { composeStory } from "@storybook/react";
import { screen, waitFor } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import planDetailMeta, {
  Default as defaultStory,
} from "../stories/surfaces/implementation-plan-detail.stories";

type AppCoreParams = {
  apiRoutes: FixtureRoute[];
  queryData: readonly (readonly unknown[])[];
  enabledFlags?: readonly string[];
};

const CASE_TIMEOUT_MS = 30_000;
const MORE_OPTIONS_LABEL = "More options";

const PANEL_STATE_KEY = CommentsPaneOpenKey.DocumentArtifact;
const PLAN_APPROVED = planDetailMeta.args.document;
const DEFAULT_PARAMS = planDetailMeta.parameters.appCore as AppCoreParams;

async function openMenu(name: string) {
  await userEvent.click(screen.getByRole("button", { name }));
  return screen.findByRole("menu");
}

function menuItem(name: string | RegExp) {
  return screen.getByRole("menuitem", { name });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StoryPlanEditor through the stories", () => {
  it(
    "offers the comments toggle with no flags set, and each click flips the persisted panel state",
    async () => {
      await composeStory(defaultStory, planDetailMeta).run();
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
  it(
    "viewing a historical version: Restore Version posts that version's content back as a new version",
    async () => {
      const historical: DocumentDetail = { ...PLAN_APPROVED, latestVersion: 2 };
      const versionsPath = `/documents/${historical.id}/versions`;
      const bySlug = `/documents/by-slug/${historical.slug}`;
      const original = DEFAULT_PARAMS.apiRoutes.find(
        (route) => route.method === "POST" && route.path === versionsPath
      );
      if (!original) {
        throw new Error("story registers no versions route");
      }
      const posted = vi.fn(original.respond);
      const story = composeStory(
        {
          ...defaultStory,
          args: { ...defaultStory.args, document: historical, version: 1 },
          parameters: {
            ...defaultStory.parameters,
            appCore: {
              ...DEFAULT_PARAMS,
              apiRoutes: [
                ...DEFAULT_PARAMS.apiRoutes.map((route) => {
                  if (route === original) {
                    return { ...route, respond: posted };
                  }
                  if (route.method === "GET" && route.path === bySlug) {
                    return { ...route, respond: () => historical };
                  }
                  return route;
                }),
              ],
            },
          },
        },
        planDetailMeta
      );
      await story.run();
      await screen.findByRole(
        "button",
        { name: MORE_OPTIONS_LABEL },
        { timeout: 15_000 }
      );
      await openMenu(MORE_OPTIONS_LABEL);

      await userEvent.click(menuItem(DocumentDetailActionLabel.RestoreVersion));

      await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
      expect(posted.mock.calls[0]?.[0]).toMatchObject({
        body: { content: historical.version.content },
      });
    },
    CASE_TIMEOUT_MS
  );
});
