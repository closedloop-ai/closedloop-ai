import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const navigate = vi.fn();
vi.mock("@repo/navigation/link", () => ({
  Link: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        navigate(href);
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}));

vi.mock("@repo/design-system/components/ui/sidebar", () => ({
  SidebarTrigger: () => null,
}));
vi.mock("../mobile-search-overlay", () => ({
  MobileSearchOverlay: () => null,
}));

import { Header } from "../header";

const SESSIONS_HREF = "/acme/sessions";

describe("Header breadcrumb back affordance (FEA-4260)", () => {
  it("renders the parent crumb as a navigation-port link and navigates on click", () => {
    render(
      <Header
        breadcrumbs={[
          { label: "Sessions", href: SESSIONS_HREF },
          { label: "My Session" },
        ]}
      >
        <button type="button">Refresh</button>
      </Header>
    );

    const nav = screen.getByRole("navigation", { name: "breadcrumb" });

    const current = within(nav).getByText("My Session");
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.tagName).not.toBe("A");

    const parentCrumb = within(nav).getByRole("link", { name: "Sessions" });
    expect(parentCrumb.tagName).toBe("A");
    expect(parentCrumb.getAttribute("href")).toBe(SESSIONS_HREF);

    fireEvent.click(parentCrumb);
    expect(navigate).toHaveBeenCalledWith(SESSIONS_HREF);
  });

  it("keeps the primary action in the right-hand slot, outside the breadcrumb cluster", () => {
    render(
      <Header breadcrumbs={[{ label: "Branches" }]}>
        <button type="button">Refresh</button>
      </Header>
    );

    const refresh = screen.getByRole("button", { name: "Refresh" });
    const nav = screen.getByRole("navigation", { name: "breadcrumb" });

    expect(nav.contains(refresh)).toBe(false);

    const header = nav.closest("header");
    expect(header).not.toBeNull();
    const rightSlot = header?.lastElementChild ?? null;
    expect(rightSlot).not.toBeNull();
    expect(rightSlot?.contains(refresh)).toBe(true);
    expect(rightSlot?.contains(nav)).toBe(false);
  });

  it("ISS-14138 caps the back crumb at half the trail only when nothing follows the trail", () => {
    const breadcrumbs = [
      { label: "Sessions", href: SESSIONS_HREF },
      { label: "My Session" },
    ];
    const { rerender } = render(<Header breadcrumbs={breadcrumbs} />);
    const parentItem = () =>
      within(screen.getByRole("navigation", { name: "breadcrumb" }))
        .getByRole("link", { name: "Sessions" })
        .closest('[data-slot="breadcrumb-item"]');
    expect(screen.getByRole("navigation", { name: "breadcrumb" })).toHaveClass(
      "flex-1"
    );
    expect(parentItem()).toHaveClass("max-w-1/2");

    rerender(
      <Header
        afterBreadcrumbs={<button type="button">Favorite</button>}
        breadcrumbs={breadcrumbs}
      />
    );
    expect(
      screen.getByRole("navigation", { name: "breadcrumb" })
    ).not.toHaveClass("flex-1");
    expect(parentItem()).not.toHaveClass("max-w-1/2");
  });
});
