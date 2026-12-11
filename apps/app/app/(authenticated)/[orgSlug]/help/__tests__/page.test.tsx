import { LABS_NAV_SECTION_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { HELP_COMPLETE_SURFACE_FLAG_KEY } from "@repo/api/src/types/help-complete-surface-flag";
import { HELP_SURFACE_V2_PAGE_ERROR_TEST_ID } from "@repo/app/help/components/help-reader";
import {
  HELP_SURFACE_V2_NAV_INCOMPLETE_TEST_ID,
  HELP_SURFACE_V2_TEST_ID,
  HELP_SURFACE_V2_UNAVAILABLE_TEST_ID,
} from "@repo/app/help/lib/docs-help-test-ids";
import {
  DOCS_HELP_NAV_PATH,
  DOCS_HELP_PAGE_PATH,
  DOCS_HELP_SEARCH_PATH,
} from "@repo/app/help/lib/web-help-contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import HelpPage from "../page";

const { notFoundMock, useFeatureFlagMock } = vi.hoisted(() => ({
  notFoundMock: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useFeatureFlagMock: vi.fn(),
}));

const { useFeatureFlagsLoadedMock, usePostHogDistinctIdMock } = vi.hoisted(
  () => ({
    useFeatureFlagsLoadedMock: vi.fn(),
    usePostHogDistinctIdMock: vi.fn(),
  })
);

const { useUserMock } = vi.hoisted(() => ({ useUserMock: vi.fn() }));

vi.mock("next/navigation", () => ({ notFound: notFoundMock }));

vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: true,
  useFeatureFlag: (flag: string) => useFeatureFlagMock(flag),
  useFeatureFlagsLoaded: () => useFeatureFlagsLoadedMock(),
  usePostHogDistinctId: () => usePostHogDistinctIdMock(),
}));

vi.mock("@repo/auth/client", () => ({ useUser: () => useUserMock() }));

vi.mock("../../../components/header", () => ({
  Header: () => <div>Header chrome</div>,
}));

class ResizeObserverStub {
  observe() {
    return;
  }
  unobserve() {
    return;
  }
  disconnect() {
    return;
  }
}
globalThis.ResizeObserver ??=
  ResizeObserverStub as unknown as typeof ResizeObserver;

const IDENTIFIED_USER_ID = "user_identified_123";
const NAV_FIXTURE = {
  navGroups: [
    {
      group: "Mechanisms",
      pages: [
        { group: "Mechanisms", path: "mechanisms/loops", title: "Loops" },
      ],
    },
    {
      group: "Concepts",
      pages: [{ group: "Concepts", path: "concepts/judges", title: "Judges" }],
    },
  ],
};

const PAGE_FIXTURE = {
  body: "Loops run until the work is correct.",
  group: "Mechanisms",
  headings: [
    { level: 2, slug: "ghost-loop-detection", text: "Ghost loop detection" },
  ],
  path: "mechanisms/loops",
  renderBody: "Loops run until the work is correct.\n\n## Ghost loop detection",
  title: "Loops",
};

const HEADING_HIT = {
  excerpt: PAGE_FIXTURE.body,
  group: PAGE_FIXTURE.group,
  headingSlug: "ghost-loop-detection",
  matchField: "heading",
  path: PAGE_FIXTURE.path,
  score: 3,
  title: PAGE_FIXTURE.title,
};

function settledIdentifiedState() {
  useUserMock.mockReturnValue({
    isLoaded: true,
    user: { id: IDENTIFIED_USER_ID },
  });
  useFeatureFlagsLoadedMock.mockReturnValue(true);
  usePostHogDistinctIdMock.mockReturnValue(IDENTIFIED_USER_ID);
}

function renderHelp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <HelpPage />
    </QueryClientProvider>,
    { wrapper: WebFeatureFlagProvider }
  );
}

function stubFetch(handler: (url: string) => Response | Promise<Response>) {
  vi.stubGlobal("fetch", (input: RequestInfo | URL) =>
    Promise.resolve(handler(String(input)))
  );
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

describe("web Help route", () => {
  beforeEach(() => {
    notFoundMock.mockClear();
    useFeatureFlagMock.mockReset();
    useFeatureFlagsLoadedMock.mockReset();
    usePostHogDistinctIdMock.mockReset();
    useUserMock.mockReset();
    settledIdentifiedState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("404s when help-complete-surface is OFF", () => {
    useFeatureFlagMock.mockImplementation((flag: string) => ({
      enabled: flag === LABS_NAV_SECTION_FEATURE_FLAG_KEY,
    }));
    stubFetch(() => jsonResponse(NAV_FIXTURE));

    expect(() => renderHelp()).toThrow("NEXT_NOT_FOUND");

    expect(useFeatureFlagMock).toHaveBeenCalledWith(
      HELP_COMPLETE_SURFACE_FLAG_KEY
    );
    expect(
      screen.queryByTestId(HELP_SURFACE_V2_TEST_ID)
    ).not.toBeInTheDocument();
  });

  it("mounts the shared surface and shows the corpus when the flag is ON", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    const seen: string[] = [];
    stubFetch((url) => {
      seen.push(url);
      return jsonResponse(NAV_FIXTURE);
    });

    renderHelp();

    expect(
      await screen.findByRole("button", { name: "Loops" })
    ).toBeInTheDocument();
    expect(seen).toContain(DOCS_HELP_NAV_PATH);
    expect(
      screen.queryByTestId(HELP_SURFACE_V2_UNAVAILABLE_TEST_ID)
    ).not.toBeInTheDocument();
  });

  it("reads a 200 that carried no navGroups as an unreadable index, not as an empty one", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch(() => jsonResponse({}));

    renderHelp();

    expect(
      await screen.findByTestId(HELP_SURFACE_V2_NAV_INCOMPLETE_TEST_ID)
    ).toHaveTextContent("The docs index couldn't be read");
  });

  it("still reads a 200 carrying an EMPTY navGroups array as an empty index", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch(() => jsonResponse({ navGroups: [] }));

    renderHelp();

    expect(
      await screen.findByText(
        "No documentation sections came back with this response."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId(HELP_SURFACE_V2_NAV_INCOMPLETE_TEST_ID)
    ).not.toBeInTheDocument();
  });

  it("does not answer a query nothing has searched yet with 'No results'", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch((url) =>
      url.startsWith(DOCS_HELP_SEARCH_PATH)
        ? jsonResponse({ hits: [] })
        : jsonResponse(NAV_FIXTURE)
    );

    renderHelp();
    const box = await screen.findByLabelText("Search documentation");

    fireEvent.change(box, { target: { value: "aaa" } });
    expect(
      await screen.findByText('No results for "aaa".')
    ).toBeInTheDocument();

    vi.useFakeTimers();
    fireEvent.change(box, { target: { value: "aaab" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText("Searching…")).toBeInTheDocument();
    expect(
      screen.queryByText('No results for "aaab".')
    ).not.toBeInTheDocument();
  });

  it("reports a failed nav read as unavailable, not as a docs set with no pages", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch(() => new Response("nope", { status: 503 }));

    renderHelp();

    await waitFor(() => {
      expect(
        screen.getByTestId(HELP_SURFACE_V2_UNAVAILABLE_TEST_ID)
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: "Loops" })
    ).not.toBeInTheDocument();
  });

  it("adds no second page heading around the reader's own h1", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch((url) =>
      url.startsWith(DOCS_HELP_PAGE_PATH)
        ? jsonResponse({ page: PAGE_FIXTURE })
        : jsonResponse(NAV_FIXTURE)
    );

    renderHelp();

    const headings = await screen.findAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Loops");
  });

  it("shows every group it was given, not only the first", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch((url) =>
      url.startsWith(DOCS_HELP_PAGE_PATH)
        ? jsonResponse({ page: PAGE_FIXTURE })
        : jsonResponse(NAV_FIXTURE)
    );

    renderHelp();

    expect(await screen.findByRole("button", { name: "Loops" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Judges" })).toBeVisible();
  });

  it("keeps 'no such page' apart from 'the read failed'", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch((url) =>
      url.startsWith(DOCS_HELP_PAGE_PATH)
        ? new Response("gone", { status: 404 })
        : jsonResponse(NAV_FIXTURE)
    );

    const { unmount } = renderHelp();
    expect(
      await screen.findByRole("heading", { name: "Page not found" })
    ).toBeVisible();
    expect(
      screen.queryByTestId(HELP_SURFACE_V2_PAGE_ERROR_TEST_ID)
    ).not.toBeInTheDocument();
    unmount();

    stubFetch((url) =>
      url.startsWith(DOCS_HELP_PAGE_PATH)
        ? new Response("nope", { status: 503 })
        : jsonResponse(NAV_FIXTURE)
    );
    renderHelp();
    expect(
      await screen.findByTestId(HELP_SURFACE_V2_PAGE_ERROR_TEST_ID)
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Page not found" })
    ).not.toBeInTheDocument();
  });

  it("scrolls the heading a search hit promised into view", async () => {
    useFeatureFlagMock.mockReturnValue({ enabled: true });
    stubFetch((url) => {
      if (url.startsWith(DOCS_HELP_SEARCH_PATH)) {
        return jsonResponse({ hits: [HEADING_HIT] });
      }
      return url.startsWith(DOCS_HELP_PAGE_PATH)
        ? jsonResponse({ page: PAGE_FIXTURE })
        : jsonResponse(NAV_FIXTURE);
    });
    const scrollIntoView = vi.fn();
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(
      scrollIntoView
    );

    renderHelp();
    await userEvent.type(
      await screen.findByLabelText("Search documentation"),
      "ghost"
    );
    const results = await screen.findByRole("list", {
      name: "Search results",
    });
    await userEvent.click(within(results).getByText(PAGE_FIXTURE.title));

    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
    expect(
      (scrollIntoView.mock.instances[0] as HTMLElement | undefined)?.id
    ).toBe("ghost-loop-detection");
  });
});
