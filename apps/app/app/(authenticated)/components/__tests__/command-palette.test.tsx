import { INSIGHTS_FEATURE_FLAG_KEY } from "@repo/api/src/types/insights";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  ArtifactFlag,
  INBOX_NAV_FEATURE_FLAG_KEY,
  TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { CommandPalette } from "../command-palette";
import { primaryNavTitle } from "./primary-nav-title.test-helpers";

const INSIGHTS_COMMAND_TITLE = "Insights";
const TOKEN_CAPITALIZATION_COMMAND_TITLE = "Token capitalization";

const flagResult = (flag: string, enabled: boolean) => ({
  key: flag,
  enabled,
  variant: undefined,
  payload: undefined,
});

const mockUseFeatureFlag = vi.fn((flag: string) => flagResult(flag, true));
const mockPush = vi.fn();

vi.mock("@repo/analytics/client", () => ({
  useFeatureFlag: (flag: string) => mockUseFeatureFlag(flag),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => "/acme/dashboard",
}));

vi.mock("@repo/design-system/components/ui/command", () => ({
  CommandDialog: ({
    open,
    children,
    title,
  }: {
    open?: boolean;
    children: React.ReactNode;
    title?: string;
  }) =>
    open ? (
      <div aria-label={title} role="dialog">
        {children}
      </div>
    ) : null,
  CommandInput: ({ placeholder }: { placeholder?: string }) => (
    <input placeholder={placeholder} />
  ),
  CommandList: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  CommandEmpty: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  CommandGroup: ({
    children,
    heading,
  }: {
    children: React.ReactNode;
    heading?: string;
  }) => (
    <div>
      {heading ? <span>{heading}</span> : null}
      {children}
    </div>
  ),
  CommandItem: ({
    children,
    onSelect,
    value,
  }: {
    children: React.ReactNode;
    onSelect?: () => void;
    value?: string;
  }) => (
    <button data-value={value} onClick={() => onSelect?.()} type="button">
      {children}
    </button>
  ),
  CommandSeparator: () => <hr />,
}));

const pressCommandK = () => {
  fireEvent.keyDown(document, { key: "k", metaKey: true });
};

const dispatchChordWithKey = (key: unknown) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, metaKey: true });
  Object.defineProperty(event, "key", { configurable: true, value: key });
  document.dispatchEvent(event);
};

const captureUncaughtErrors = () => {
  const seen: string[] = [];
  const onError = (event: ErrorEvent) => {
    seen.push(event.message);
  };
  window.addEventListener("error", onError);
  return {
    seen,
    stop: () => window.removeEventListener("error", onError),
  };
};

const UNUSABLE_CHORD_KEYS: ReadonlyArray<readonly [string, unknown]> = [
  ["absent", undefined],
  ["null", null],
  ["a non-string", 42],
];

describe("CommandPalette", () => {
  beforeEach(() => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    mockPush.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  test("opens on cmd+k with every feature flag off (ISS-4693, ungated)", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, false)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });

    pressCommandK();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  test("lists Inbox only while its own flag is on (ISS-13525)", () => {
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();
    expect(screen.getByRole("dialog")).toHaveTextContent("Inbox");
    cleanup();

    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag !== INBOX_NAV_FEATURE_FLAG_KEY)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Inbox");
    expect(screen.getByRole("dialog")).toHaveTextContent("Dashboard");
  });

  test("opens on cmd+k and lists navigation commands", () => {
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    pressCommandK();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.getByText("Sessions")).toBeInTheDocument();
  });

  test("does not surface the retired Loops destination (ISS-4477)", () => {
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText("Loops")).not.toBeInTheDocument();
  });

  test("hides destinations whose feature flag is disabled", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag !== INSIGHTS_FEATURE_FLAG_KEY)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.queryByText(INSIGHTS_COMMAND_TITLE)).not.toBeInTheDocument();
  });

  test("lists Labs destinations when their own flags are on", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByText(INSIGHTS_COMMAND_TITLE)).toBeInTheDocument();
  });

  test("lists Branches/Sessions even with their old nav flag off (FEA-4155)", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag !== ArtifactFlag.Branches)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByText("Sessions")).toBeInTheDocument();
    expect(screen.getByText("Branches")).toBeInTheDocument();
  });

  test("never lists Agent Monitoring (removed in FEA-3983/3970)", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText("Agent Monitoring")).not.toBeInTheDocument();
  });

  test("lists Documents and Issues without flag assignments", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, false)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByText(primaryNavTitle(ShellNavigationRouteId.Documents))
    ).toBeInTheDocument();
    expect(
      screen.getByText(primaryNavTitle(ShellNavigationRouteId.Issues))
    ).toBeInTheDocument();
  });

  test("keeps Documents available when other flags are enabled", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(
      screen.getByText(primaryNavTitle(ShellNavigationRouteId.Issues))
    ).toBeInTheDocument();
    expect(
      screen.queryByText(primaryNavTitle(ShellNavigationRouteId.Documents))
    ).not.toBeNull();
  });

  test("lists every primary-nav destination, sourced from the shared registry", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, true)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    for (const destination of PRIMARY_NAV_DESTINATIONS) {
      expect(screen.getByText(destination.title)).toBeInTheDocument();
    }
  });

  test("omits the Agents command when agentsNav is OFF", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag !== AGENTS_NAV_FEATURE_FLAG_KEY)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(
      screen.queryByText(primaryNavTitle(ShellNavigationRouteId.Agents))
    ).not.toBeInTheDocument();
    expect(screen.getByText("Sessions")).toBeInTheDocument();
  });

  test("offers the Agents command when agentsNav is ON", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag === AGENTS_NAV_FEATURE_FLAG_KEY)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByText("Agents")).toBeInTheDocument();
  });

  test("omits the Token capitalization command when its flag is OFF", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag !== TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(
      screen.queryByText(TOKEN_CAPITALIZATION_COMMAND_TITLE)
    ).not.toBeInTheDocument();
    expect(screen.getByText("Sessions")).toBeInTheDocument();
  });

  test("navigates to the report when its flag is ON", () => {
    mockUseFeatureFlag.mockImplementation((flag: string) =>
      flagResult(flag, flag === TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY)
    );
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    fireEvent.click(screen.getByText(TOKEN_CAPITALIZATION_COMMAND_TITLE));

    expect(mockPush).toHaveBeenCalledWith(
      "/acme/insights/token-capitalization"
    );
  });

  test("navigates to the org-scoped href and closes on select", () => {
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    fireEvent.click(screen.getByText("Dashboard"));

    expect(mockPush).toHaveBeenCalledWith("/acme/dashboard");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("scopes its copy to jumping between pages, not searching content", () => {
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
    pressCommandK();

    expect(screen.getByPlaceholderText("Jump to a page…")).toBeInTheDocument();
    expect(screen.getByText("No pages match")).toBeInTheDocument();
    expect(screen.getByText("Pages")).toBeInTheDocument();
  });

  test.each(UNUSABLE_CHORD_KEYS)(
    "a Meta chord with %s key neither opens the palette nor throws",
    (_label, key) => {
      render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });
      const errors = captureUncaughtErrors();

      try {
        dispatchChordWithKey(key);

        expect(errors.seen).toEqual([]);
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      } finally {
        errors.stop();
      }

      pressCommandK();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    }
  );

  test("toggles closed on a second cmd+k", () => {
    render(<CommandPalette />, { wrapper: WebFeatureFlagProvider });

    pressCommandK();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    pressCommandK();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
