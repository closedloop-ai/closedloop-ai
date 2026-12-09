import { composeStory } from "@storybook/react";
import { expect, screen } from "storybook/test";
import { it } from "vitest";
import { narrowStoryViewport } from "../stories/surfaces-v2/live-route";
import meta, {
  LiveSortedPages,
} from "../stories/surfaces-v2/v2-issues-list.stories";
import {
  resolveStorySweepTimeoutMs,
  storySweepCoverageFactor,
} from "./helpers/story-sweep-budget";

const LIVE_SORTED_PAGES_TIMEOUT_MS = 9000;

it(
  "runs the sorted Issues story through the compact View menu",
  async () => {
    const restoreViewport = narrowStoryViewport();
    try {
      await composeStory(LiveSortedPages, meta).run();
      await expect(screen.getByRole("button", { name: "View" })).toBeVisible();
    } finally {
      restoreViewport();
    }
  },
  resolveStorySweepTimeoutMs(
    { timeoutMs: LIVE_SORTED_PAGES_TIMEOUT_MS },
    storySweepCoverageFactor(process.env)
  )
);
