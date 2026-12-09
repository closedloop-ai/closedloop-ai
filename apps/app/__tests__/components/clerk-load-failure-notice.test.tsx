import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClerkLoadFailureNotice,
  HideWhenClerkFailed,
} from "@/app/(unauthenticated)/clerk-load-failure-notice";
import { RumErrorSource } from "@/lib/datadog-rum/error-source";

const FAILURE_HEADING = /couldn't finish loading/i;
const CLERK_LOAD_CODE = /failed_to_load/;
const SIGN_IN_FORM_COPY = /sign-in form/i;

const clerkStatus = vi.hoisted(() => ({ value: "error" }));

vi.mock("@repo/auth/client", () => ({
  useClerk: () => ({ status: clerkStatus.value }),
}));

const reportNextjsErrorMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/datadog-rum/report-error", () => ({
  reportNextjsError: reportNextjsErrorMock,
}));

beforeEach(() => {
  clerkStatus.value = "error";
  reportNextjsErrorMock.mockClear();
});

describe("ClerkLoadFailureNotice", () => {
  it("renders nothing while Clerk has not failed", () => {
    clerkStatus.value = "ready";
    const { container } = render(<ClerkLoadFailureNotice />);

    expect(container.firstChild).toBeNull();
    expect(reportNextjsErrorMock).not.toHaveBeenCalled();
  });

  it("renders nothing while Clerk is still loading", () => {
    clerkStatus.value = "loading";
    const { container } = render(<ClerkLoadFailureNotice />);

    expect(container.firstChild).toBeNull();
  });

  it("states the failure and offers a way out when Clerk has failed", () => {
    render(<ClerkLoadFailureNotice />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(FAILURE_HEADING)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("reports the condition under its own monitored source", () => {
    render(<ClerkLoadFailureNotice />);

    expect(reportNextjsErrorMock).toHaveBeenCalledTimes(1);
    const [error, context] = reportNextjsErrorMock.mock.calls[0];
    expect(context).toEqual({ source: RumErrorSource.ClerkLoad });
    expect((error as Error).message).not.toMatch(CLERK_LOAD_CODE);
  });

  it("reports once per mount, not once per render", () => {
    const { rerender } = render(<ClerkLoadFailureNotice />);
    rerender(<ClerkLoadFailureNotice />);
    rerender(<ClerkLoadFailureNotice />);

    expect(reportNextjsErrorMock).toHaveBeenCalledTimes(1);
  });
});

describe("HideWhenClerkFailed", () => {
  it("renders the page's own content while Clerk has not failed", () => {
    clerkStatus.value = "ready";
    render(
      <HideWhenClerkFailed>
        <div data-testid="page-content">panel</div>
      </HideWhenClerkFailed>
    );

    expect(screen.getByTestId("page-content")).toBeInTheDocument();
  });

  it("withholds the page's own content once Clerk has failed", () => {
    render(
      <HideWhenClerkFailed>
        <div data-testid="page-content">panel</div>
      </HideWhenClerkFailed>
    );

    expect(screen.queryByTestId("page-content")).not.toBeInTheDocument();
  });
});

describe("ClerkLoadFailureNotice — it is the only thing left on the screen", () => {
  it("owns the page's heading, because the page's own panel is gone", () => {
    render(<ClerkLoadFailureNotice />);

    expect(
      screen.getByRole("heading", { level: 1, name: FAILURE_HEADING })
    ).toBeInTheDocument();
  });

  it("names the page rather than a form only two of the four screens have", () => {
    render(<ClerkLoadFailureNotice />);

    expect(screen.queryByText(SIGN_IN_FORM_COPY)).not.toBeInTheDocument();
  });
});
