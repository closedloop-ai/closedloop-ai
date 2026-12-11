import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { AppNavigationProvider } from "@/lib/navigation/next-adapter";
import { Search } from "../search";

vi.unmock("@repo/navigation/use-org-path");

const routerPushMock = vi.fn();
const routerReplaceMock = vi.fn();

let pathname = `/acme${MY_ARTIFACTS_NAV_PATH}`;
let searchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => pathname,
  useRouter: () => ({
    back: vi.fn(),
    push: routerPushMock,
    refresh: vi.fn(),
    replace: routerReplaceMock,
  }),
  useSearchParams: () => searchParams,
}));

let navOrgSlug = "acme";

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "craft-five",
  useNavOrgSlug: () => navOrgSlug,
}));

vi.mock("@repo/app/search/hooks/use-search", () => ({
  useUnifiedSearch: () => ({ data: undefined, isLoading: false }),
}));

vi.mock("@repo/app/search/hooks/use-search-intellisense", () => ({
  useSearchIntellisense: () => ({
    isOpen: false,
    mode: "free-text",
    rows: [],
    isLoading: false,
    isError: false,
    commitRow: () => null,
  }),
}));

describe("Search", () => {
  beforeEach(() => {
    navOrgSlug = "acme";
    pathname = `/acme${MY_ARTIFACTS_NAV_PATH}`;
    searchParams = new URLSearchParams();
    routerPushMock.mockClear();
    routerReplaceMock.mockClear();
  });

  test("hydrates the sidebar input from the active search query", () => {
    pathname = "/acme/search";
    searchParams = new URLSearchParams("q=alpha");

    render(<Search />, { wrapper: AppNavigationProvider });

    expect(screen.getByRole("combobox", { name: "Search" })).toHaveValue(
      "alpha"
    );
    expect(
      screen.getByRole("button", { name: "Clear search" })
    ).toBeInTheDocument();
  });

  test("clears active text search back to My Artifacts", async () => {
    pathname = "/acme/search";
    searchParams = new URLSearchParams("q=alpha");
    const user = userEvent.setup();

    render(<Search />, { wrapper: AppNavigationProvider });

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(screen.getByRole("combobox", { name: "Search" })).toHaveValue("");
    expect(routerReplaceMock).toHaveBeenCalledWith(
      `/acme${MY_ARTIFACTS_NAV_PATH}`,
      {
        scroll: false,
      }
    );
    expect(routerReplaceMock.mock.calls[0]?.[0]).not.toContain("?");
  });

  test("clears active tag search back to My Artifacts", async () => {
    pathname = "/acme/search";
    searchParams = new URLSearchParams("tagId=tag-123");
    const user = userEvent.setup();

    render(<Search />, { wrapper: AppNavigationProvider });

    expect(screen.getByRole("combobox", { name: "Search" })).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(routerReplaceMock).toHaveBeenCalledWith(
      `/acme${MY_ARTIFACTS_NAV_PATH}`,
      {
        scroll: false,
      }
    );
    expect(routerReplaceMock.mock.calls[0]?.[0]).not.toContain("?");
  });

  test("ignores similar query keys when hydrating and deciding active search", () => {
    pathname = "/acme/search";
    searchParams = new URLSearchParams("query=alpha&qish=beta&tag=tag-123");

    render(<Search />, { wrapper: AppNavigationProvider });

    expect(screen.getByRole("combobox", { name: "Search" })).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Clear search" })
    ).not.toBeInTheDocument();
  });

  test("clears a draft search without leaving the current page", async () => {
    const user = userEvent.setup();

    render(<Search />, { wrapper: AppNavigationProvider });

    const input = screen.getByRole("combobox", { name: "Search" });
    await user.type(input, "draft search");
    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(input).toHaveValue("");
    expect(routerReplaceMock).not.toHaveBeenCalled();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  test("submitting whitespace resets without creating an empty query URL", async () => {
    const user = userEvent.setup();

    render(<Search />, { wrapper: AppNavigationProvider });

    const input = screen.getByRole("combobox", { name: "Search" });
    await user.type(input, "   ");
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    expect(input).toHaveValue("");
    expect(routerReplaceMock).not.toHaveBeenCalled();
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  test("submitting text navigates to encoded search results", async () => {
    const user = userEvent.setup();

    render(<Search />, { wrapper: AppNavigationProvider });

    const input = screen.getByRole("combobox", { name: "Search" });
    await user.type(input, "alpha beta");
    fireEvent.submit(input.closest("form") as HTMLFormElement);

    expect(routerPushMock).toHaveBeenCalledWith("/acme/search?q=alpha+beta");
    expect(routerReplaceMock).not.toHaveBeenCalled();
  });

  test("pressing Enter with a query submits and navigates to search results", async () => {
    const user = userEvent.setup();

    render(<Search />, { wrapper: AppNavigationProvider });

    const input = screen.getByRole("combobox", { name: "Search" });
    await user.type(input, "alpha beta");
    await user.keyboard("{Enter}");

    expect(routerPushMock).toHaveBeenCalledWith("/acme/search?q=alpha+beta");
    expect(routerReplaceMock).not.toHaveBeenCalled();
  });

  test("renders native search form target for pre-hydration submissions", () => {
    render(<Search />, { wrapper: AppNavigationProvider });

    const input = screen.getByRole("combobox", { name: "Search" });
    const form = input.closest("form");

    expect(form).not.toBeNull();
    expect(form).toHaveAttribute("action", "/acme/search");
    expect(form).toHaveAttribute("method", "get");
    expect(input).toHaveAttribute("name", "q");
  });

  test("holds a submit made before the active org resolves, then sends it", async () => {
    navOrgSlug = "";
    const user = userEvent.setup();

    const { rerender } = render(<Search />, { wrapper: AppNavigationProvider });

    const input = screen.getByRole("combobox", { name: "Search" });
    await user.type(input, "alpha beta");
    await user.keyboard("{Enter}");

    expect(routerPushMock).not.toHaveBeenCalled();

    navOrgSlug = "acme";
    rerender(<Search />);

    await waitFor(() =>
      expect(routerPushMock).toHaveBeenCalledWith("/acme/search?q=alpha+beta")
    );
    expect(routerPushMock).toHaveBeenCalledTimes(1);
  });

  test("drops a held query when the search box is cleared before the org resolves", async () => {
    navOrgSlug = "";
    const user = userEvent.setup();

    const { rerender } = render(<Search />, { wrapper: AppNavigationProvider });

    const input = screen.getByRole("combobox", { name: "Search" });
    await user.type(input, "alpha beta");
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Clear search" }));

    navOrgSlug = "acme";
    rerender(<Search />);

    await waitFor(() => expect(input).toHaveValue(""));
    expect(routerPushMock).not.toHaveBeenCalled();
  });

  test("keeps a submittable native form target while the org is unresolved", () => {
    navOrgSlug = "";

    render(<Search />, { wrapper: AppNavigationProvider });

    const form = screen
      .getByRole("combobox", { name: "Search" })
      .closest("form");

    expect(form).toHaveAttribute("action", "/search");
  });

  test('leaves a document slugged "search" out of the search route', () => {
    pathname = "/acme/issues/search";
    searchParams = new URLSearchParams("q=alpha");

    render(<Search />, { wrapper: AppNavigationProvider });

    expect(screen.getByRole("combobox", { name: "Search" })).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Clear search" })
    ).not.toBeInTheDocument();
  });

  test("recognizes the search route before the active org resolves", () => {
    navOrgSlug = "";
    pathname = "/craft-five/search";
    searchParams = new URLSearchParams("q=alpha");

    render(<Search />, { wrapper: AppNavigationProvider });

    expect(screen.getByRole("combobox", { name: "Search" })).toHaveValue(
      "alpha"
    );
  });
});
