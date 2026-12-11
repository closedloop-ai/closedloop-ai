import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import AuthenticatedNotFound from "../not-found";

const { useOrgPathMock } = vi.hoisted(() => ({ useOrgPathMock: vi.fn() }));

vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => useOrgPathMock(),
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({
    children,
    href,
    className,
  }: {
    children: ReactNode;
    href: string;
    className?: string;
  }) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
}));

describe("AuthenticatedNotFound recovery state (flag-off direct-route landing)", () => {
  it("renders the in-shell Page not found state with a Back-to-dashboard link on the org Sessions path", () => {
    useOrgPathMock.mockReturnValue((path: string) => `/acme${path}`);

    render(<AuthenticatedNotFound />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeInTheDocument();
    expect(screen.getByText("This page isn't available.")).toBeInTheDocument();
    const recoveryLink = screen.getByRole("link", {
      name: "Back to dashboard",
    });
    expect(recoveryLink).toHaveAttribute("href", "/acme/dashboard");
  });

  it("renders the same recovery state with a Back-to-dashboard link on the non-org Sessions path", () => {
    useOrgPathMock.mockReturnValue((path: string) => path);

    render(<AuthenticatedNotFound />);

    expect(screen.getByText("Page not found")).toBeInTheDocument();
    const recoveryLink = screen.getByRole("link", {
      name: "Back to dashboard",
    });
    expect(recoveryLink).toHaveAttribute("href", "/dashboard");
  });
});
