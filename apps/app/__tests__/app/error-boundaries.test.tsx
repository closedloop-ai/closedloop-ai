import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ErrorBoundary,
  type ErrorComponent,
} from "next/dist/client/components/error-boundary";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AppError from "@/app/error";
import GlobalError from "@/app/global-error";
import { RumErrorSource } from "@/lib/datadog-rum/error-source";

const { reportNextjsError } = vi.hoisted(() => ({
  reportNextjsError: vi.fn(),
}));

vi.mock("@/lib/datadog-rum/report-error", () => ({ reportNextjsError }));

vi.mock("@repo/design-system/lib/fonts", () => ({ fonts: "test-font-class" }));

beforeEach(() => {
  reportNextjsError.mockClear();
});

describe("app/error.tsx mounted in Next's error boundary", () => {
  it("reports the thrown error with its digest and the nextjs-error-boundary source", async () => {
    const route = createControlledRoute();
    const error = digestError("route render failed", "digest-route-1");
    route.throwOnNextRender(error);

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    expect(
      await screen.findByRole("heading", { name: "Something went wrong" })
    ).toBeInTheDocument();
    expect(reportNextjsError).toHaveBeenCalledTimes(1);
    expect(reportNextjsError).toHaveBeenCalledWith(error, {
      digest: "digest-route-1",
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });

  it("re-attempts the failed render when the user activates Try again", async () => {
    const route = createControlledRoute();
    route.throwOnNextRender(digestError("transient", "digest-transient"));

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );
    await screen.findByRole("heading", { name: "Something went wrong" });

    route.stopThrowing();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(RECOVERED_TEXT)).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Something went wrong" })
    ).toBeNull();
  });

  it("reports a client-thrown error that carries no digest", async () => {
    const route = createControlledRoute();
    const error = new Error("client render failed");
    route.throwOnNextRender(error);

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    expect(
      await screen.findByRole("heading", { name: "Something went wrong" })
    ).toBeInTheDocument();
    expect(reportNextjsError).toHaveBeenCalledTimes(1);
    expect(reportNextjsError.mock.calls[0]?.[0]).toBe(error);
    expect(reportNextjsError.mock.calls[0]?.[1]).toEqual({
      digest: undefined,
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });

  it("re-reports a second distinct error but not a re-render of the same one", async () => {
    const route = createControlledRoute();
    const first = digestError("first failure", "digest-first");
    const second = digestError("second failure", "digest-second");
    route.throwOnNextRender(first);

    const view = render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );
    await screen.findByRole("heading", { name: "Something went wrong" });
    expect(reportNextjsError).toHaveBeenCalledTimes(1);

    view.rerender(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );
    expect(reportNextjsError).toHaveBeenCalledTimes(1);

    route.throwOnNextRender(second);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(reportNextjsError).toHaveBeenCalledTimes(2));
    expect(reportNextjsError).toHaveBeenLastCalledWith(second, {
      digest: "digest-second",
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });

  it("stays actionable for a production digest-only error with no message", async () => {
    const route = createControlledRoute();
    // biome-ignore lint/suspicious/useErrorMessage: the empty message IS the production shape under test — the digest is all the user's error carries.
    const error = Object.assign(new Error(""), { digest: "digest-prod-only" });
    route.throwOnNextRender(error);

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    expect(
      await screen.findByRole("heading", { name: "Something went wrong" })
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(reportNextjsError).toHaveBeenCalledWith(error, {
      digest: "digest-prod-only",
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });
});

describe("app/error.tsx given a value Next did not promise is an Error", () => {
  it("still renders its recovery UI when a bare string is thrown", async () => {
    const route = createControlledRoute();
    route.throwOnNextRender("thrown-string-with-user-text");

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    expect(
      await screen.findByRole("heading", { name: "Something went wrong" })
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(reportNextjsError).toHaveBeenCalledTimes(1);
    const [reported, context] = reportNextjsError.mock.calls[0] ?? [];
    expect(reported).toBeInstanceOf(Error);
    expect(reported.message).toBe("Non-Error value thrown (string)");
    expect(reported.message).not.toContain("thrown-string-with-user-text");
    expect(context).toEqual({
      digest: undefined,
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });

  it("does not crash inside the crash handler when null is thrown", async () => {
    const route = createControlledRoute();
    route.throwOnNextRender(null);

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    expect(
      await screen.findByRole("heading", { name: "Something went wrong" })
    ).toBeVisible();
    expect(reportNextjsError.mock.calls[0]?.[0]?.message).toBe(
      "Non-Error value thrown (null)"
    );
  });

  it("drops the digest a thrown object supplies, so a forged one cannot suppress the report", async () => {
    const route = createControlledRoute();
    route.throwOnNextRender({ digest: "digest-object-throw" });

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    await screen.findByRole("heading", { name: "Something went wrong" });
    const [reported, context] = reportNextjsError.mock.calls[0] ?? [];
    expect(reported.message).toBe("Non-Error value thrown (object)");
    expect(reported.digest).toBeUndefined();
    expect(context).toEqual({
      digest: undefined,
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });

  it("recovers the route when the user activates Try again after a non-Error throw", async () => {
    const route = createControlledRoute();
    route.throwOnNextRender("transient-non-error");

    render(
      <ErrorBoundary errorComponent={appErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );
    await screen.findByRole("heading", { name: "Something went wrong" });

    route.stopThrowing();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(RECOVERED_TEXT)).toBeInTheDocument();
  });
});

describe("app/global-error.tsx given a value Next did not promise is an Error", () => {
  it("renders its document shell instead of crashing on a non-Error throw", async () => {
    const route = createControlledRoute();
    route.throwOnNextRender({ code: 500 });

    render(
      <ErrorBoundary errorComponent={globalErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    expect(
      await screen.findByRole("heading", { name: "Oops, something went wrong" })
    ).toBeVisible();
    const [reported, context] = reportNextjsError.mock.calls[0] ?? [];
    expect(reported.message).toBe("Non-Error value thrown (object)");
    expect(context).toEqual({
      digest: undefined,
      source: RumErrorSource.GlobalError,
    });
  });
});

describe("error-boundary report effect dependency", () => {
  it("re-reports from app/error.tsx when the error prop changes identity", () => {
    const first = digestError("route render failed", "digest-dep-a");
    const second = digestError("route render failed", "digest-dep-a");

    const view = render(<AppError error={first} reset={noop} />);
    expect(reportNextjsError).toHaveBeenCalledTimes(1);
    expect(reportNextjsError.mock.calls[0]?.[0]).toBe(first);

    view.rerender(<AppError error={first} reset={noop} />);
    expect(reportNextjsError).toHaveBeenCalledTimes(1);

    view.rerender(<AppError error={second} reset={noop} />);
    expect(reportNextjsError).toHaveBeenCalledTimes(2);
    expect(reportNextjsError.mock.calls[1]?.[0]).toBe(second);
    expect(reportNextjsError.mock.calls[1]?.[1]).toEqual({
      digest: "digest-dep-a",
      source: RumErrorSource.NextjsErrorBoundary,
    });
  });

  it("re-reports from app/global-error.tsx when the error prop changes identity", () => {
    const first = digestError("root layout failed", "digest-dep-b");
    const second = digestError("root layout failed", "digest-dep-b");

    const view = render(<GlobalError error={first} retry={noop} />);
    expect(reportNextjsError).toHaveBeenCalledTimes(1);
    expect(reportNextjsError.mock.calls[0]?.[0]).toBe(first);

    view.rerender(<GlobalError error={first} retry={noop} />);
    expect(reportNextjsError).toHaveBeenCalledTimes(1);

    view.rerender(<GlobalError error={second} retry={noop} />);
    expect(reportNextjsError).toHaveBeenCalledTimes(2);
    expect(reportNextjsError.mock.calls[1]?.[0]).toBe(second);
    expect(reportNextjsError.mock.calls[1]?.[1]).toEqual({
      digest: "digest-dep-b",
      source: RumErrorSource.GlobalError,
    });
  });
});

describe("app/global-error.tsx mounted in Next's error boundary", () => {
  it("reports the thrown error with its digest and the global-error source", async () => {
    const route = createControlledRoute();
    const error = digestError("root layout failed", "digest-global-1");
    route.throwOnNextRender(error);

    render(
      <ErrorBoundary errorComponent={globalErrorComponent}>
        <route.Component />
      </ErrorBoundary>
    );

    expect(
      await screen.findByRole("heading", { name: "Oops, something went wrong" })
    ).toBeInTheDocument();
    expect(reportNextjsError).toHaveBeenCalledTimes(1);
    expect(reportNextjsError).toHaveBeenCalledWith(error, {
      digest: "digest-global-1",
      source: RumErrorSource.GlobalError,
    });
  });

  it("renders its own <html lang> and <body> document shell", () => {
    const markup = renderToStaticMarkup(
      <GlobalError
        error={digestError("root layout failed", "digest-global-2")}
        retry={noop}
      />
    );

    expect(HTML_ROOT_WITH_LANG.test(markup)).toBe(true);
    expect(BODY_TAG.test(markup)).toBe(true);
    expect(markup).toContain("Oops, something went wrong");
  });

  it("emits no script of its own, leaving only Next's nonced scripts on its document", () => {
    const markup = renderToStaticMarkup(
      <GlobalError
        error={digestError("root layout failed", "digest-global-4")}
        retry={noop}
      />
    );

    expect(markup).not.toContain("<script");
  });

  it("refreshes the server payload before re-rendering when the user activates Try again", async () => {
    const route = createControlledRoute();
    route.throwOnNextRender(digestError("transient", "digest-global-3"));
    const refresh = vi.fn(() => route.stopThrowing());

    render(
      <AppRouterContext.Provider value={routerWithRefresh(refresh)}>
        <ErrorBoundary errorComponent={globalErrorComponent}>
          <route.Component />
        </ErrorBoundary>
      </AppRouterContext.Provider>
    );
    await screen.findByRole("heading", { name: "Oops, something went wrong" });

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(RECOVERED_TEXT)).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Oops, something went wrong" })
    ).toBeNull();
  });
});

const RECOVERED_TEXT = "Route content rendered";
const NOTHING_PENDING = Symbol("nothing pending");
const HTML_ROOT_WITH_LANG = /^<html[^>]*\slang="en"[\s>]/;
const BODY_TAG = /<body[\s>]/;

type DigestError = Error & { digest?: string };

function digestError(message: string, digest: string): DigestError {
  return Object.assign(new Error(message), { digest });
}

function noop(): void {}

function createControlledRoute() {
  let pending: unknown = NOTHING_PENDING;

  return {
    Component: () => {
      if (pending !== NOTHING_PENDING) {
        throw pending;
      }
      return <p>{RECOVERED_TEXT}</p>;
    },
    throwOnNextRender(thrown: unknown) {
      pending = thrown;
    },
    stopThrowing() {
      pending = NOTHING_PENDING;
    },
  };
}

const appErrorComponent: ErrorComponent = AppError;
const globalErrorComponent: ErrorComponent = GlobalError;

function routerWithRefresh(refresh: () => void): AppRouterInstance {
  return {
    back: noop,
    forward: noop,
    refresh,
    push: noop,
    replace: noop,
    prefetch: noop,
    bfcacheId: "error-boundaries-test",
  };
}
