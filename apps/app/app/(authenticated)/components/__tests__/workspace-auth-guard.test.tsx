import {
  AuthErrorCode,
  ORG_UNVERIFIABLE_MESSAGE,
} from "@repo/api/src/types/auth-error";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  clearAuthRejection,
  publishAuthRejectionIfAuthError,
} from "@repo/app/shared/query/auth-rejection-store";
import { userKeys } from "@repo/app/users/hooks/use-users";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_LOGIN_CANCEL_SIGN_IN_URL } from "@/lib/desktop-login-cancel";
import { WorkspaceAuthGuard } from "../workspace-auth-guard";

const mockUseCurrentUser = vi.fn();
const mockSignOut = vi.fn(() => Promise.resolve());
const mockInvalidateQueries = vi.fn();

vi.mock("@repo/app/users/hooks/use-users", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/users/hooks/use-users")
  >("@repo/app/users/hooks/use-users");
  return {
    ...actual,
    useCurrentUser: (options?: unknown) => mockUseCurrentUser(options),
  };
});

vi.mock("@repo/auth/client", () => ({
  useClerk: () => ({ signOut: mockSignOut }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

const CHILD_TEXT = "workspace content";
const SIGN_IN_BUTTON_RE = /sign in/i;
const RETRY_BUTTON_RE = /retry/i;
const SESSION_EXPIRED_RE = /session expired/i;
const ORG_UNCONFIRMED_RE = /couldn't confirm your organization/i;
const ORG_UNCHECKED_RE = /couldn't check your organization/i;
const SIGN_OUT_FAILED_RE = /couldn't start the sign-in flow/i;

function renderGuard() {
  return render(
    <WorkspaceAuthGuard>
      <div>{CHILD_TEXT}</div>
    </WorkspaceAuthGuard>
  );
}

describe("WorkspaceAuthGuard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignOut.mockReturnValue(Promise.resolve());
  });

  afterEach(() => {
    cleanup();
    clearAuthRejection();
  });

  it("renders children when there is no error", () => {
    mockUseCurrentUser.mockReturnValue({ error: null, isError: false });
    renderGuard();
    expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders the recovery surface (not blank children) on a 401", () => {
    mockUseCurrentUser.mockReturnValue({
      error: new ApiError("Unauthorized", 401),
      isError: true,
    });
    renderGuard();

    expect(screen.queryByText(CHILD_TEXT)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(SESSION_EXPIRED_RE)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: SIGN_IN_BUTTON_RE })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RETRY_BUTTON_RE })
    ).toBeInTheDocument();
  });

  it("renders the same recovery surface on a /me 403 (one voice, not three)", () => {
    mockUseCurrentUser.mockReturnValue({
      error: new ApiError("Forbidden", 403),
      isError: true,
    });
    renderGuard();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(CHILD_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText(SESSION_EXPIRED_RE)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: SIGN_IN_BUTTON_RE })
    ).toBeInTheDocument();
  });

  it("trips on a cross-query auth rejection even when /me is not in error", () => {
    mockUseCurrentUser.mockReturnValue({ error: null, isError: false });
    renderGuard();
    expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();

    act(() => {
      publishAuthRejectionIfAuthError(new ApiError("Unauthorized", 401));
    });

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(SESSION_EXPIRED_RE)).toBeInTheDocument();
    expect(screen.queryByText(CHILD_TEXT)).not.toBeInTheDocument();
  });

  it("keeps rendering the workspace on a cross-query 403 (a forbidden resource is not a dead session)", () => {
    mockUseCurrentUser.mockReturnValue({ error: null, isError: false });
    renderGuard();
    expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();

    act(() => {
      publishAuthRejectionIfAuthError(new ApiError("Forbidden", 403));
    });

    expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(SESSION_EXPIRED_RE)).not.toBeInTheDocument();
  });

  it("names the org failure instead of claiming an expired session on a tagged 403", () => {
    mockUseCurrentUser.mockReturnValue({ error: null, isError: false });
    renderGuard();

    act(() => {
      publishAuthRejectionIfAuthError(
        new ApiError("Forbidden", 403, { code: AuthErrorCode.OrgForbidden })
      );
    });

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(CHILD_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText(ORG_UNCONFIRMED_RE)).toBeInTheDocument();
    expect(screen.queryByText(SESSION_EXPIRED_RE)).not.toBeInTheDocument();
    const buttons = screen.getAllByRole("button");
    expect(buttons[0]).toHaveTextContent(RETRY_BUTTON_RE);
    expect(
      screen.getByRole("button", { name: SIGN_IN_BUTTON_RE })
    ).toBeInTheDocument();
  });

  it("offers only Retry, and never claims a dead session, on an unverifiable org", () => {
    mockUseCurrentUser.mockReturnValue({ error: null, isError: false });
    renderGuard();

    act(() => {
      publishAuthRejectionIfAuthError(
        new ApiError(ORG_UNVERIFIABLE_MESSAGE, 503, {
          code: AuthErrorCode.OrgUnverifiable,
        })
      );
    });

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(CHILD_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText(ORG_UNCHECKED_RE)).toBeInTheDocument();
    expect(screen.queryByText(SESSION_EXPIRED_RE)).not.toBeInTheDocument();
    expect(screen.queryByText(ORG_UNCONFIRMED_RE)).not.toBeInTheDocument();

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent(RETRY_BUTTON_RE);
    expect(
      screen.queryByRole("button", { name: SIGN_IN_BUTTON_RE })
    ).not.toBeInTheDocument();
  });

  it("leads with Sign in for a genuinely expired session", () => {
    mockUseCurrentUser.mockReturnValue({
      error: new ApiError("Unauthorized", 401),
      isError: true,
    });
    renderGuard();
    expect(screen.getAllByRole("button")[0]).toHaveTextContent(
      SIGN_IN_BUTTON_RE
    );
  });

  it("falls through to children on a non-auth API error", () => {
    mockUseCurrentUser.mockReturnValue({
      error: new ApiError("Server error", 500),
      isError: true,
    });
    renderGuard();
    expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("falls through to children on a bare network error", () => {
    mockUseCurrentUser.mockReturnValue({
      error: new TypeError("Failed to fetch"),
      isError: true,
    });
    renderGuard();
    expect(screen.getByText(CHILD_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Sign in clears the session and routes to the sign-in page", () => {
    mockUseCurrentUser.mockReturnValue({
      error: new ApiError("Unauthorized", 401),
      isError: true,
    });
    renderGuard();

    fireEvent.click(screen.getByRole("button", { name: SIGN_IN_BUTTON_RE }));
    expect(mockSignOut).toHaveBeenCalledWith({
      redirectUrl: DESKTOP_LOGIN_CANCEL_SIGN_IN_URL,
    });
  });

  it("surfaces feedback when Sign in fails instead of a dead button", async () => {
    mockUseCurrentUser.mockReturnValue({
      error: new ApiError("Unauthorized", 401),
      isError: true,
    });
    mockSignOut.mockReturnValue(Promise.reject(new Error("clerk down")));
    renderGuard();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: SIGN_IN_BUTTON_RE }));
      await Promise.resolve();
    });

    expect(screen.getByText(SIGN_OUT_FAILED_RE)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RETRY_BUTTON_RE })
    ).toBeInTheDocument();
  });

  it("Retry invalidates the current-user query", () => {
    mockUseCurrentUser.mockReturnValue({
      error: new ApiError("Unauthorized", 401),
      isError: true,
    });
    renderGuard();

    fireEvent.click(screen.getByRole("button", { name: RETRY_BUTTON_RE }));
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: userKeys.currentUser(),
    });
  });
});
