// @vitest-environment node
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const serverClient = vi.hoisted(() => ({
  get_property: vi.fn(),
  register: vi.fn(),
  capture: vi.fn(),
}));

vi.mock("@posthog/next", () => ({ usePostHog: () => serverClient }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PostHogPersistenceGuard on the server", () => {
  it("imports and renders to nothing where there is no browser", async () => {
    const { PostHogPersistenceGuard } = await import(
      "./posthog-persistence-guard"
    );

    const html = renderToString(<PostHogPersistenceGuard />);

    expect(html).toBe("");
  });

  it("never touches the client it was handed", async () => {
    const { PostHogPersistenceGuard } = await import(
      "./posthog-persistence-guard"
    );

    renderToString(<PostHogPersistenceGuard />);

    expect(serverClient.get_property).not.toHaveBeenCalled();
    expect(serverClient.register).not.toHaveBeenCalled();
    expect(serverClient.capture).not.toHaveBeenCalled();
  });

  it("has no browser global to read at import time", () => {
    expect(globalThis.window).toBeUndefined();
  });
});
