import { composeStory } from "@storybook/react";
import { screen, waitFor } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { describe, expect, it } from "vitest";
import onboardingMeta, {
  GuidedOnboardingSyncChoice as syncChoiceStory,
} from "../stories/surfaces/onboarding.stories";

const CASE_TIMEOUT_MS = 30_000;
const BACK = "Back";
const CONTINUE = "Continue";

describe("Guided onboarding dialog host", () => {
  it(
    "ignores Back with no history, then steps forward and back through the phases it visited",
    async () => {
      await composeStory(syncChoiceStory, onboardingMeta).run();
      const dialog = await screen.findByRole("dialog");
      const syncContinue = () => screen.getByRole("button", { name: CONTINUE });
      expect(syncContinue()).toBeVisible();

      await userEvent.click(screen.getByRole("button", { name: BACK }));
      expect(dialog).toBeVisible();
      expect(syncContinue()).toBeVisible();

      await userEvent.click(syncContinue());
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: CONTINUE })).toBeNull()
      );

      await userEvent.click(screen.getByRole("button", { name: BACK }));
      expect(
        await screen.findByRole("button", { name: CONTINUE })
      ).toBeVisible();
    },
    CASE_TIMEOUT_MS
  );
});
