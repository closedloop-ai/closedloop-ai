import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IssueParentLine } from "../issue-parent-line";

describe("IssueParentLine (ISS-13436)", () => {
  it("opens the parent issue through the surface's navigation, not a page load", () => {
    const navigation = createMemoryNavigation({
      initialPath: "/documents/ISS-81",
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <IssueParentLine
          parent={{
            href: "/documents/ISS-80",
            slug: "ISS-80",
            title: "Checkout epic",
          }}
        />
      </NavigationProvider>
    );

    fireEvent.click(screen.getByRole("link", { name: "ISS-80 Checkout epic" }));

    expect(navigation.getCurrentHref()).toBe("/documents/ISS-80");
  });

  it("names the parent without a link when it has no page", () => {
    render(
      <NavigationProvider adapter={createMemoryNavigation().adapter}>
        <IssueParentLine
          parent={{ href: null, slug: "ISS-80", title: "Checkout epic" }}
        />
      </NavigationProvider>
    );

    expect(screen.getByText("Checkout epic")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
