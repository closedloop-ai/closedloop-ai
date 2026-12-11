import {
  type DocsHelpHostFixture,
  HELP_BOTH_HOST_CONTRACT,
} from "@repo/app/help/__tests__/help-both-host-contract";
import {
  DESKTOP_HOST,
  runBothHostContract,
} from "@repo/app/shared/testing/both-host-render-contract";
import { render } from "@testing-library/react";
import { afterEach, vi } from "vitest";

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) =>
    key === "help-complete-surface" || key === "docsHelp" || key === "labsNav",
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));

vi.mock(
  "@closedloop-ai/design-system/components/ui/primitives/markdown-content",
  () => ({
    MarkdownContent: ({ text }: { text: string }) => <div>{text}</div>,
  })
);

import { HelpView } from "../help-view";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

afterEach(() => {
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

function installDocsHelp(fixture: DocsHelpHostFixture): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      docsHelp: {
        getPage: vi.fn(() =>
          fixture.pageRejects
            ? Promise.reject(new Error("docs-help getPage failed"))
            : Promise.resolve(fixture.page)
        ),
        nav: vi.fn(() => Promise.resolve({ groups: fixture.navGroups })),
        search: vi.fn(() =>
          fixture.searchRejects
            ? Promise.reject(new Error("docs-help search failed"))
            : Promise.resolve({ hits: [], query: "" })
        ),
        status: vi.fn(() =>
          Promise.resolve({
            available: fixture.available,
            docsSiteUrl: "https://closedloop.ai/docs",
            generatedAt: new Date(0).toISOString(),
            pageCount: 2,
            sourceCommit: "abc123",
          })
        ),
      },
    },
  });
}

runBothHostContract({
  contract: HELP_BOTH_HOST_CONTRACT,
  host: DESKTOP_HOST,
  mount: (fixture) => {
    installDocsHelp(fixture);
    render(<HelpView />);
  },
});
