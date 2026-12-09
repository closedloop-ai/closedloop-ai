import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PostHogBundledExtensions } from "./posthog-bundled-extensions";

const { recorderEvaluations } = vi.hoisted(() => ({
  recorderEvaluations: { count: 0 },
}));

vi.mock("posthog-js-shipped/dist/posthog-recorder", () => {
  recorderEvaluations.count += 1;
  return {};
});

type Loader = (
  posthog: unknown,
  kind: string,
  callback: (error?: unknown) => void
) => void;

function currentLoader(): Loader | undefined {
  return Reflect.get(
    Reflect.get(globalThis, "__PosthogExtensions__") ?? {},
    "loadExternalDependency"
  );
}

describe("bundled recorder with posthog-js's core evaluated after render (ISS-13467 DT-30)", () => {
  it("serves the recorder from the bundle after the real core assigns its loader", async () => {
    render(<PostHogBundledExtensions />);
    const beforeCore = currentLoader();

    const { default: posthog } = await import("posthog-js-shipped");

    expect(posthog.version).toBe("1.359.1");
    const load = currentLoader();
    expect(load).toBe(beforeCore);
    if (!load) {
      throw new Error("no loader installed");
    }

    const received = await new Promise<unknown>((resolve) => {
      load(posthog, "lazy-recorder", (error) => resolve(error ?? null));
    });

    expect(received).toBeNull();
    expect(recorderEvaluations.count).toBe(1);
  });
});
