import { composeStory } from "@storybook/react";
import { userEvent, within } from "storybook/test";
import { describe, expect, it } from "vitest";
import sidebarMeta, {
  GlobalNav as globalNavStory,
} from "../stories/sidebar.stories";

const GlobalNav = composeStory(globalNavStory, sidebarMeta);

const SESSIONS_ITEM = "Sessions";
const DASHBOARD_ITEM = "Dashboard";
const CASE_TIMEOUT_MS = 20_000;

function activeItems(): string[] {
  return within(document.body)
    .getAllByRole("link")
    .filter((link) => link.getAttribute("data-active") === "true")
    .map((link) => link.textContent?.trim() ?? "");
}

describe("sidebar GlobalNav demo", () => {
  it(
    "marks Sessions active before navigation and follows the path afterwards",
    async () => {
      await GlobalNav.run();
      expect(activeItems()).toEqual([SESSIONS_ITEM]);

      await userEvent.click(
        within(document.body).getByRole("link", { name: DASHBOARD_ITEM })
      );

      expect(activeItems()).toEqual([DASHBOARD_ITEM]);
    },
    CASE_TIMEOUT_MS
  );
});
