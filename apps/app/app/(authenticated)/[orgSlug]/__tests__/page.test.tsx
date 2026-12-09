import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import OrgRootPage from "../page";

const DASHBOARD_HREF = "/acme/dashboard";

const redirectHrefs = vi.hoisted((): string[] => []);

vi.mock("@repo/app/shared/components/client-redirect", () => ({
  ClientRedirect: ({ href }: { href: string }) => {
    redirectHrefs.push(href);
    return <div data-href={href} data-testid="client-redirect" />;
  },
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

afterEach(() => {
  redirectHrefs.length = 0;
  cleanup();
});

describe("org root shell entry", () => {
  it("lands every workspace on Dashboard", () => {
    render(<OrgRootPage />);

    expect(screen.getByTestId("client-redirect")).toHaveAttribute(
      "data-href",
      DASHBOARD_HREF
    );
    expect(redirectHrefs).toEqual([DASHBOARD_HREF]);
  });
});
