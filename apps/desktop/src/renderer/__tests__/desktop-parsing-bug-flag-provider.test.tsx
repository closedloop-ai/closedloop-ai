import { useCanFlagParsingBug } from "@repo/app/shared/components/session-trace/parsing-bug-flag-provider";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopAuthState } from "../types/desktop-api";

const { useDesktopAuthMock } = vi.hoisted(() => ({
  useDesktopAuthMock: vi.fn(),
}));

vi.mock("../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));

const { DesktopParsingBugFlagProvider } = await import(
  "../shared-agent-sessions/desktop-parsing-bug-flag-provider"
);

const AUTHENTICATED: DesktopAuthState = {
  status: "authenticated",
  userId: "user-1",
  organizationId: "org-1",
};
const AUTHENTICATED_CUSTOMER: DesktopAuthState = {
  status: "authenticated",
  userId: "user-2",
  organizationId: "org-2",
};
const SIGNED_OUT: DesktopAuthState = {
  status: "signed_out",
  userId: null,
  organizationId: null,
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);
const originalOnLine = Object.getOwnPropertyDescriptor(
  window.navigator,
  "onLine"
);

function setOnLine(value: boolean): void {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value,
  });
}

function stubIdentity(email: string | undefined, userId = "user-1"): void {
  const getDesktopIdentity = vi.fn(() =>
    Promise.resolve(
      email
        ? {
            userId,
            organizationId: "org-1",
            email,
            firstName: null,
            lastName: null,
            organizationName: null,
          }
        : null
    )
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getDesktopIdentity },
  });
}

function CanFlagProbe() {
  return <span data-testid="can-flag">{String(useCanFlagParsingBug())}</span>;
}

function renderProvider(): ReturnType<typeof render> {
  return render(
    <DesktopParsingBugFlagProvider>
      <CanFlagProbe />
    </DesktopParsingBugFlagProvider>
  );
}

afterEach(() => {
  cleanup();
  useDesktopAuthMock.mockReset();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
  if (originalOnLine) {
    Object.defineProperty(window.navigator, "onLine", originalOnLine);
  }
});

describe("DesktopParsingBugFlagProvider (desktop adapter, FEA-4347)", () => {
  it("enables the flag for a signed-in staff (@closedloop.ai) identity", async () => {
    useDesktopAuthMock.mockReturnValue({ state: AUTHENTICATED });
    stubIdentity("dev@closedloop.ai");
    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId("can-flag").textContent).toBe("true")
    );
  });

  it("keeps the flag disabled for a customer identity", async () => {
    useDesktopAuthMock.mockReturnValue({ state: AUTHENTICATED });
    stubIdentity("user@acme.com");
    renderProvider();

    await waitFor(() =>
      expect(window.desktopApi.getDesktopIdentity).toHaveBeenCalled()
    );
    expect(screen.getByTestId("can-flag").textContent).toBe("false");
  });

  it("keeps the flag disabled when signed out (no identity fetched)", () => {
    useDesktopAuthMock.mockReturnValue({ state: SIGNED_OUT });
    stubIdentity("dev@closedloop.ai");
    renderProvider();

    expect(screen.getByTestId("can-flag").textContent).toBe("false");
    expect(window.desktopApi.getDesktopIdentity).not.toHaveBeenCalled();
  });

  it("retries the staff lookup when connectivity returns (started offline)", async () => {
    useDesktopAuthMock.mockReturnValue({ state: AUTHENTICATED });
    stubIdentity("dev@closedloop.ai");
    setOnLine(false);
    renderProvider();

    expect(screen.getByTestId("can-flag").textContent).toBe("false");
    expect(window.desktopApi.getDesktopIdentity).not.toHaveBeenCalled();

    setOnLine(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() =>
      expect(screen.getByTestId("can-flag").textContent).toBe("true")
    );
    expect(window.desktopApi.getDesktopIdentity).toHaveBeenCalled();
  });

  it("drops the staff flag immediately on a staff→customer account switch", async () => {
    useDesktopAuthMock.mockReturnValue({ state: AUTHENTICATED });
    stubIdentity("dev@closedloop.ai", "user-1");
    const { rerender } = renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId("can-flag").textContent).toBe("true")
    );

    useDesktopAuthMock.mockReturnValue({ state: AUTHENTICATED_CUSTOMER });
    stubIdentity("user@acme.com", "user-2");
    rerender(
      <DesktopParsingBugFlagProvider>
        <CanFlagProbe />
      </DesktopParsingBugFlagProvider>
    );

    expect(screen.getByTestId("can-flag").textContent).toBe("false");
    await waitFor(() =>
      expect(window.desktopApi.getDesktopIdentity).toHaveBeenCalled()
    );
    expect(screen.getByTestId("can-flag").textContent).toBe("false");
  });

  it("ignores a late identity reply that belongs to a prior account", async () => {
    let resolveStaff: ((v: unknown) => void) | undefined;
    const getDesktopIdentity = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStaff = resolve;
          })
      )
      .mockImplementation(() =>
        Promise.resolve({
          userId: "user-2",
          organizationId: "org-2",
          email: "user@acme.com",
          firstName: null,
          lastName: null,
          organizationName: null,
        })
      );
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getDesktopIdentity },
    });

    useDesktopAuthMock.mockReturnValue({ state: AUTHENTICATED });
    const { rerender } = renderProvider();

    useDesktopAuthMock.mockReturnValue({ state: AUTHENTICATED_CUSTOMER });
    rerender(
      <DesktopParsingBugFlagProvider>
        <CanFlagProbe />
      </DesktopParsingBugFlagProvider>
    );

    act(() => {
      resolveStaff?.({
        userId: "user-1",
        organizationId: "org-1",
        email: "dev@closedloop.ai",
        firstName: null,
        lastName: null,
        organizationName: null,
      });
    });

    await waitFor(() =>
      expect(window.desktopApi.getDesktopIdentity).toHaveBeenCalledTimes(2)
    );
    expect(screen.getByTestId("can-flag").textContent).toBe("false");
  });
});
