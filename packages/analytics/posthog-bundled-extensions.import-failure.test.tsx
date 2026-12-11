import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PostHogBundledExtensions } from "./posthog-bundled-extensions";

const { reportClientFailure } = vi.hoisted(() => ({
  reportClientFailure: vi.fn(),
}));

vi.mock("./report-client-failure", () => ({ reportClientFailure }));
vi.mock("posthog-js-shipped/dist/tracing-headers", () => ({}));
vi.mock("posthog-js-shipped/dist/dead-clicks-autocapture", () => ({}));
vi.mock("posthog-js-shipped/dist/posthog-recorder", () => {
  throw new Error("recorder chunk failed to load");
});

type Loader = (
  posthog: unknown,
  kind: string,
  callback: (error?: unknown) => void
) => void;

describe("bundled loader failures (ISS-13467 DT-30)", () => {
  beforeEach(() => {
    reportClientFailure.mockClear();
  });

  it("reports a rejected recorder import and hands the same error to posthog-js's callback", async () => {
    const load = installedLoader();

    const received = await new Promise<unknown>((resolve) => {
      load({}, "lazy-recorder", (error) => resolve(error ?? null));
    });

    expect(received).toBeInstanceOf(Error);
    expect(reportClientFailure).toHaveBeenCalledTimes(1);
    expect(reportClientFailure).toHaveBeenCalledWith(received);
  });

  it("reports a non-recorder script requested while posthog-js installed no loader, and hands the same error to posthog-js's callback", async () => {
    const load = installedLoader();

    const received = await new Promise<unknown>((resolve) => {
      load({}, "tracing-headers", (error) => resolve(error ?? null));
    });

    expect(received).toBeInstanceOf(Error);
    expect(reportClientFailure).toHaveBeenCalledTimes(1);
    expect(reportClientFailure).toHaveBeenCalledWith(received);
  });
});

function installedLoader(): Loader {
  render(<PostHogBundledExtensions />);
  const load: Loader | undefined = Reflect.get(
    Reflect.get(globalThis, "__PosthogExtensions__"),
    "loadExternalDependency"
  );
  if (!load) {
    throw new Error("no loader installed");
  }
  return load;
}
