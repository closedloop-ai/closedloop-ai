import { composeStory } from "@storybook/react";
import { describe, expect, it } from "vitest";
import switchMeta, { Default as defaultStory } from "../stories/switch.stories";

const REACT_CONTAINER_KEY_PREFIX = "__reactContainer$";

const mountedContainers: Element[] = [];

function hasLiveReactRoot(node: Element): boolean {
  return Object.keys(node).some(
    (key) =>
      key.startsWith(REACT_CONTAINER_KEY_PREFIX) &&
      Reflect.get(node, key) != null
  );
}

function liveReactRoots(): Element[] {
  return mountedContainers.filter(hasLiveReactRoot);
}

describe("portable story root unmount (ISS-9661)", () => {
  it("mounts a portable story through the shared setup, on a live root", async () => {
    const Default = composeStory(defaultStory, switchMeta);

    await Default.run();
    mountedContainers.push(...document.body.children);

    expect(mountedContainers.length).toBeGreaterThan(0);
    expect(liveReactRoots().length).toBeGreaterThan(0);
  });

  it("leaves no live root behind once RTL's auto-cleanup has run", () => {
    expect(
      liveReactRoots(),
      "a portable story's React root was still mounted after RTL's auto-cleanup, so this file ends holding queued scheduler work that will fire against a torn-down jsdom and fail the job with a fully green suite (ISS-9661). Restore the `testingLibraryRender` annotation in apps/storybook/vitest.setup.ts."
    ).toEqual([]);
  });
});
