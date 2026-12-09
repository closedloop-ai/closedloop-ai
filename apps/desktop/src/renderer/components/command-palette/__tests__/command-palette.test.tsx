import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: vi.fn(),
}));

const navigateMock = vi.fn();
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: navigateMock }),
}));

import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../../../shared/desktop-docs-help-flag";
import type { DocsHelpSearchResult } from "../../../../shared/docs-help-contract";
import { CommandPalette } from "../command-palette";
import { DOCS_SEARCH_RETRY_LABEL } from "../docs-command-group";

const flagMock = vi.mocked(useFeatureFlagEnabled);

function enableDocsCorpusOnly() {
  flagMock.mockImplementation(
    (key: string) => key !== PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY
  );
}
const NO_MATCHES_RE = /No documentation matches/;

const HIT_RESULT: DocsHelpSearchResult = {
  query: "api key",
  hits: [
    {
      path: "getting-started/api-keys",
      title: "API keys",
      group: "Getting Started",
      matchField: "heading",
      score: 30,
      excerpt: "Create an API key to authenticate…",
      headingSlug: "create-a-key",
    },
    {
      path: "concepts/loops",
      title: "Loops",
      group: "Concepts",
      matchField: "title",
      score: 10,
      excerpt: "A loop runs your agents…",
    },
  ],
};

let originalDesktopApi: PropertyDescriptor | undefined;
let originalResizeObserver: PropertyDescriptor | undefined;
let originalScrollIntoView: PropertyDescriptor | undefined;

function installDocsHelp(
  search: ReturnType<typeof vi.fn> = vi.fn(
    async (): Promise<DocsHelpSearchResult> => HIT_RESULT
  )
) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { docsHelp: { search } },
  });
  return search;
}

function openPalette() {
  fireEvent.keyDown(window, { key: "k", metaKey: true });
}

function dispatchChordWithKey(key: unknown) {
  const event = new KeyboardEvent("keydown", { bubbles: true, metaKey: true });
  Object.defineProperty(event, "key", { configurable: true, value: key });
  window.dispatchEvent(event);
}

function captureUncaughtErrors() {
  const seen: string[] = [];
  const onError = (event: ErrorEvent) => {
    seen.push(event.message);
  };
  window.addEventListener("error", onError);
  return { seen, stop: () => window.removeEventListener("error", onError) };
}

const UNUSABLE_CHORD_KEYS: ReadonlyArray<readonly [string, unknown]> = [
  ["absent", undefined],
  ["null", null],
  ["a non-string", 42],
];

function typeQuery(value: string) {
  fireEvent.change(screen.getByPlaceholderText("Search documentation…"), {
    target: { value },
  });
}

beforeEach(() => {
  originalDesktopApi = Object.getOwnPropertyDescriptor(window, "desktopApi");
  originalResizeObserver = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  originalScrollIntoView = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollIntoView"
  );
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: ResizeObserverStub as unknown as typeof ResizeObserver,
  });
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value: () => {},
  });
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  restoreGlobal(globalThis, "ResizeObserver", originalResizeObserver);
  restoreGlobal(Element.prototype, "scrollIntoView", originalScrollIntoView);
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("desktop CommandPalette Docs group (FEA-3845)", () => {
  it("opens on ⌘K, surfaces docs hits, and Enter opens the Help view at the page + heading", async () => {
    enableDocsCorpusOnly();
    const search = installDocsHelp();
    render(<CommandPalette />);

    openPalette();
    typeQuery("api key");

    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(search.mock.calls[0][0]).toBe("api key");

    await screen.findByText("Docs");
    const hit = await screen.findByText("API keys");
    expect(screen.getByText("Loops")).toBeTruthy();
    expect(screen.getByText("Section")).toBeTruthy();

    fireEvent.click(hit);

    expect(navigateMock).toHaveBeenCalledWith(
      "/help?page=getting-started%2Fapi-keys&heading=create-a-key"
    );
  });

  it("shows the empty state when the query has no docs matches", async () => {
    enableDocsCorpusOnly();
    installDocsHelp(
      vi.fn(
        async (): Promise<DocsHelpSearchResult> => ({
          query: "zzz",
          hits: [],
        })
      )
    );
    render(<CommandPalette />);

    openPalette();
    typeQuery("zzz");

    expect(await screen.findByText(NO_MATCHES_RE)).toBeTruthy();
    expect(screen.queryByText("Docs")).toBeNull();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("says the search failed rather than that no docs match, when it rejects (ISS-10044)", async () => {
    enableDocsCorpusOnly();
    installDocsHelp(vi.fn(() => Promise.reject(new Error("index unreadable"))));
    render(<CommandPalette />);

    openPalette();
    typeQuery("zzz");

    expect(await screen.findByText("Couldn't search the docs.")).toBeTruthy();
    expect(screen.queryByText(NO_MATCHES_RE)).toBeNull();
    expect(
      screen.getByRole("option", { name: DOCS_SEARCH_RETRY_LABEL })
    ).toBeTruthy();
  });

  it("re-issues the rejected query when the palette retry is chosen (ISS-10044)", async () => {
    enableDocsCorpusOnly();
    const search = installDocsHelp(
      vi.fn(() => Promise.reject(new Error("index unreadable")))
    );
    render(<CommandPalette />);

    openPalette();
    typeQuery("zzz");
    await screen.findByText("Couldn't search the docs.");
    const callsBeforeRetry = search.mock.calls.length;

    fireEvent.click(
      screen.getByRole("option", { name: DOCS_SEARCH_RETRY_LABEL })
    );

    await waitFor(() =>
      expect(search.mock.calls.length).toBeGreaterThan(callsBeforeRetry)
    );
  });

  it.each(UNUSABLE_CHORD_KEYS)(
    "a Meta chord with %s key neither opens the palette nor throws",
    (_label, key) => {
      enableDocsCorpusOnly();
      installDocsHelp();
      render(<CommandPalette />);
      const errors = captureUncaughtErrors();

      try {
        dispatchChordWithKey(key);

        expect(errors.seen).toEqual([]);
        expect(
          screen.queryByPlaceholderText("Search documentation…")
        ).toBeNull();
      } finally {
        errors.stop();
      }

      openPalette();
      expect(screen.getByPlaceholderText("Search documentation…")).toBeTruthy();
    }
  );

  it("does not mount or bind ⌘K when the docsHelp flag is off", () => {
    flagMock.mockReturnValue(false);
    installDocsHelp();
    render(<CommandPalette />);

    openPalette();
    expect(screen.queryByPlaceholderText("Search documentation…")).toBeNull();
  });

  it("does not mount or bind ⌘K when docsHelp is on but the Labs container gate is off", () => {
    flagMock.mockImplementation(
      (key: string) => key === DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY
    );
    const search = installDocsHelp();
    render(<CommandPalette />);

    openPalette();
    expect(screen.queryByPlaceholderText("Search documentation…")).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });
});

function restoreGlobal(
  target: object,
  key: string,
  original: PropertyDescriptor | undefined
) {
  if (original) {
    Object.defineProperty(target, key, original);
  } else {
    Reflect.deleteProperty(target, key);
  }
}
