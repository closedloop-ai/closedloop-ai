import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearStorybookIndexCache,
  readStorybookComponentStories,
} from "./storybook-index";

const INDEX = {
  v: 5,
  entries: {
    "card--a": { type: "story", id: "card--a", name: "A", title: "Card" },
    "card--docs": {
      type: "docs",
      id: "card--docs",
      name: "Docs",
      title: "Card",
    },
    "card-group--a": {
      type: "story",
      id: "card-group--a",
      name: "A",
      title: "Card Group",
    },
  },
};

describe("readStorybookComponentStories (ISS-14843)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T00:00:00Z"));
    clearStorybookIndexCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("lists only the component's stories, not a component sharing its prefix", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(INDEX));
    expect(
      await readStorybookComponentStories(PRODUCTION_STORYBOOK_BASE_URL, "card")
    ).toEqual([{ storyId: "card--a", name: "A" }]);
  });

  it("never fetches from a base outside the public Storybook", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(
      await readStorybookComponentStories("https://evil.test/storybook", "card")
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reads each index once while fresh and again once it expires", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(Response.json(INDEX)));
    await readStorybookComponentStories(PRODUCTION_STORYBOOK_BASE_URL, "card");
    await readStorybookComponentStories(
      PRODUCTION_STORYBOOK_BASE_URL,
      "card-group"
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    await readStorybookComponentStories(PRODUCTION_STORYBOOK_BASE_URL, "card");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("answers null for an unreadable index and retries it sooner", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(new Response("{}", { status: 500 }))
      );
    expect(
      await readStorybookComponentStories(PRODUCTION_STORYBOOK_BASE_URL, "card")
    ).toBeNull();
    vi.advanceTimersByTime(30 * 1000 + 1);
    await readStorybookComponentStories(PRODUCTION_STORYBOOK_BASE_URL, "card");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("answers null for a body that is not a Storybook index", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ entries: [1] })
    );
    expect(
      await readStorybookComponentStories(PRODUCTION_STORYBOOK_BASE_URL, "card")
    ).toBeNull();
  });
});
