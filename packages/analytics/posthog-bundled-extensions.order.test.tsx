import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const EXTERNAL_LOADING_REFUSED = "Loading of external scripts is disabled";

const { recorderEvaluations, reportClientFailure } = vi.hoisted(() => ({
  recorderEvaluations: { count: 0 },
  reportClientFailure: vi.fn(),
}));

vi.mock("./report-client-failure", () => ({ reportClientFailure }));
vi.mock("posthog-js-shipped/dist/tracing-headers", () => ({}));
vi.mock("posthog-js-shipped/dist/dead-clicks-autocapture", () => ({}));
vi.mock("posthog-js-shipped/dist/posthog-recorder", () => {
  recorderEvaluations.count += 1;
  return {};
});

type Loader = (
  posthog: unknown,
  kind: string,
  callback: (error?: unknown) => void
) => void;

type Extensions = { loadExternalDependency?: Loader };

function extensions(): Extensions {
  const existing: Extensions | undefined = Reflect.get(
    globalThis,
    "__PosthogExtensions__"
  );
  if (existing) {
    return existing;
  }
  const created: Extensions = {};
  Reflect.set(globalThis, "__PosthogExtensions__", created);
  return created;
}

function installPosthogLoader(): ReturnType<typeof vi.fn<Loader>> {
  const external = vi.fn<Loader>((_posthog, _kind, callback) =>
    callback(new Error(EXTERNAL_LOADING_REFUSED))
  );
  extensions().loadExternalDependency = external;
  return external;
}

async function renderExtensions(): Promise<void> {
  const { PostHogBundledExtensions } = await import(
    "./posthog-bundled-extensions"
  );
  render(<PostHogBundledExtensions />);
}

function request(kind: string): Promise<unknown> {
  return new Promise((resolve) => {
    const load = extensions().loadExternalDependency;
    if (!load) {
      resolve(new Error("no loader installed"));
      return;
    }
    load({}, kind, (error) => resolve(error ?? null));
  });
}

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "__PosthogExtensions__");
  vi.resetModules();
});

describe("bundled recorder loader ordering (ISS-13467 DT-30)", () => {
  it("loads nothing and asks for nothing until the recorder is requested", async () => {
    const external = installPosthogLoader();

    await renderExtensions();
    await vi.dynamicImportSettled();

    expect(recorderEvaluations.count).toBe(0);
    expect(external).not.toHaveBeenCalled();
  });

  it("serves the recorder from the bundle when posthog-js installs its loader after this component rendered", async () => {
    await renderExtensions();
    const external = installPosthogLoader();

    await expect(request("lazy-recorder")).resolves.toBeNull();
    expect(external).not.toHaveBeenCalled();
    expect(recorderEvaluations.count).toBe(1);
  });

  it("keeps serving the recorder from the bundle when posthog-js installs its loader again", async () => {
    installPosthogLoader();
    await renderExtensions();
    const reinstalled = installPosthogLoader();

    await expect(request("posthog-recorder")).resolves.toBeNull();
    expect(reinstalled).not.toHaveBeenCalled();
  });

  it("serves a recorder request made before posthog-js installed any loader", async () => {
    await renderExtensions();

    await expect(request("lazy-recorder")).resolves.toBeNull();
  });

  it("answers a non-recorder request with an error when posthog-js installed no loader", async () => {
    await renderExtensions();

    await expect(request("toolbar")).resolves.toEqual(
      new Error("posthog-js installed no loader for toolbar")
    );
  });

  it("passes every other request to the loader posthog-js installed last", async () => {
    await renderExtensions();
    installPosthogLoader();
    const latest = installPosthogLoader();

    const error = await request("toolbar");

    expect(latest).toHaveBeenCalledTimes(1);
    expect(error).toEqual(new Error(EXTERNAL_LOADING_REFUSED));
  });
});
