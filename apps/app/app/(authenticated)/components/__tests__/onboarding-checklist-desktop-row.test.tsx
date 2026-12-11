// @vitest-environment jsdom

import {
  ChecklistItemId,
  type OnboardingChecklistItem,
} from "@repo/api/src/types/onboarding";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabledFlags: new Set<string>(),
  unresolvedFlags: new Set<string>(),
  status: null as unknown,
  statusOptions: undefined as Record<string, unknown> | undefined,
  dismiss: vi.fn(),
  detectedOs: null as string | null,
}));

vi.mock("@repo/analytics/client", () => ({
  useFeatureFlag: (key: string) =>
    mocks.unresolvedFlags.has(key)
      ? undefined
      : { enabled: mocks.enabledFlags.has(key) },
}));
vi.mock("@repo/app/onboarding/hooks/use-onboarding", () => ({
  useOnboardingStatus: (options?: Record<string, unknown>) => {
    mocks.statusOptions = options;
    return { data: mocks.status };
  },
  useDismissChecklist: () => ({ mutate: mocks.dismiss }),
}));
vi.mock("@repo/app/onboarding/hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => mocks.detectedOs,
}));
vi.mock("@repo/navigation/link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { OnboardingChecklist } from "../onboarding-checklist";

const DOWNLOAD_LABEL = "Download the desktop app";
const FIXTURE_RELEASE_PAGE_URL =
  "https://github.com/closedloop-ai/closedloop-ai/releases/tag/desktop-latest";
const LEGACY_FIXTURE_DMG_URL =
  "https://github.com/closedloop-ai/closedloop-ai/releases/download/desktop-latest/Closedloop-universal.dmg";

function item(
  id: ChecklistItemId,
  overrides: Partial<OnboardingChecklistItem> = {}
): OnboardingChecklistItem {
  return {
    id,
    label: id,
    description: `${id} description`,
    completed: false,
    href: "/settings",
    ...overrides,
  };
}

function setStatus(checklist: OnboardingChecklistItem[]) {
  mocks.status = {
    wizardCompleted: true,
    checklistDismissed: false,
    checklist,
  };
}

function fullChecklist() {
  return [
    item(ChecklistItemId.CreateTeam, { completed: true }),
    item(ChecklistItemId.CreateProject, { completed: true }),
    item(ChecklistItemId.DownloadDesktop, {
      label: DOWNLOAD_LABEL,
      href: FIXTURE_RELEASE_PAGE_URL,
      external: true,
    }),
    item(ChecklistItemId.ConnectGitHub),
    item(ChecklistItemId.ConnectGoogle),
    item(ChecklistItemId.InviteMembers),
  ];
}

describe("OnboardingChecklist — desktop download row", () => {
  beforeEach(() => {
    mocks.enabledFlags.clear();
    mocks.unresolvedFlags.clear();
    mocks.statusOptions = undefined;
    mocks.dismiss.mockReset();
    mocks.detectedOs = "mac";
    setStatus(fullChecklist());
  });

  it("carries the download the wizard stopped asking for", () => {
    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByText(DOWNLOAD_LABEL)).toBeTruthy();
    expect(screen.getByText("2 of 5 tasks completed")).toBeTruthy();
  });

  it("leaves the app for the download instead of routing inside the SPA", () => {
    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    const link = screen.getByText(DOWNLOAD_LABEL).closest("a");
    expect(link?.getAttribute("href")).toBe(FIXTURE_RELEASE_PAGE_URL);
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noreferrer");
  });

  it("warns that the download row leaves the app", () => {
    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByText("(opens in a new tab)")).toBeTruthy();
  });

  it("announces the task count so completing a step is not silent", () => {
    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(
      screen.getByText("2 of 5 tasks completed").getAttribute("aria-live")
    ).toBe("polite");
  });

  it("hides the Google row until its own flag is on", () => {
    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.queryByText(ChecklistItemId.ConnectGoogle)).toBeNull();
  });

  it("re-checks the desktop row on every return to the tab, not only when stale", () => {
    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(mocks.statusOptions?.refetchOnWindowFocus).toBe("always");
  });

  it("stops linking the download row once it is complete", () => {
    setStatus(
      fullChecklist().map((entry) =>
        entry.id === ChecklistItemId.DownloadDesktop
          ? { ...entry, completed: true }
          : entry
      )
    );

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByText(DOWNLOAD_LABEL).closest("a")).toBeNull();
  });
});

const WINDOWS_GAP_LINE = "Not available for Windows yet";

describe("OnboardingChecklist — desktop row on a platform with no installer", () => {
  beforeEach(() => {
    mocks.enabledFlags.clear();
    mocks.unresolvedFlags.clear();
    mocks.statusOptions = undefined;
    mocks.dismiss.mockReset();
    mocks.detectedOs = "mac";
    setStatus(fullChecklist());
  });

  it("withholds the download target from Windows and says why", () => {
    mocks.detectedOs = "windows";

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByText(DOWNLOAD_LABEL).closest("a")).toBeNull();
    expect(screen.getByText(WINDOWS_GAP_LINE)).toBeTruthy();
  });

  it("drops the leaves-the-app affordance with the link it described", () => {
    mocks.detectedOs = "windows";

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.queryByText("(opens in a new tab)")).toBeNull();
  });

  it("keeps the row in the checklist as an incomplete step", () => {
    mocks.detectedOs = "windows";

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByText(DOWNLOAD_LABEL)).toBeTruthy();
    expect(screen.getByText("2 of 5 tasks completed")).toBeTruthy();
  });

  it("leaves a macOS visitor on the target the service sent", () => {
    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(
      screen.getByText(DOWNLOAD_LABEL).closest("a")?.getAttribute("href")
    ).toBe(FIXTURE_RELEASE_PAGE_URL);
    expect(screen.queryByText(WINDOWS_GAP_LINE)).toBeNull();
  });

  it("offers nothing while the platform is still unknown", () => {
    mocks.detectedOs = null;

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.getByText(DOWNLOAD_LABEL).closest("a")).toBeNull();
    expect(screen.queryByText(WINDOWS_GAP_LINE)).toBeNull();
  });
});

describe("OnboardingChecklist — desktop row from a pre-fix payload", () => {
  beforeEach(() => {
    mocks.enabledFlags.clear();
    mocks.unresolvedFlags.clear();
    mocks.statusOptions = undefined;
    mocks.dismiss.mockReset();
    mocks.detectedOs = "mac";
    setStatus(fullChecklist());
  });

  it("still renders a working control from the pre-fix single-href payload", () => {
    setStatus(
      fullChecklist().map((entry) =>
        entry.id === ChecklistItemId.DownloadDesktop
          ? { ...entry, href: LEGACY_FIXTURE_DMG_URL }
          : entry
      )
    );

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    const link = screen.getByText(DOWNLOAD_LABEL).closest("a");
    expect(link?.getAttribute("href")).toBe(LEGACY_FIXTURE_DMG_URL);
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("(opens in a new tab)")).toBeTruthy();
  });
});

describe("OnboardingChecklist — desktop row on an unidentified platform", () => {
  beforeEach(() => {
    mocks.enabledFlags.clear();
    mocks.unresolvedFlags.clear();
    mocks.statusOptions = undefined;
    mocks.dismiss.mockReset();
    setStatus(fullChecklist());
  });

  it("keeps the download link rather than withholding it", () => {
    mocks.detectedOs = "unrecognized";

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(
      screen.getByText(DOWNLOAD_LABEL).closest("a")?.getAttribute("href")
    ).toBe(FIXTURE_RELEASE_PAGE_URL);
  });

  it("claims no gap for a platform it never identified", () => {
    mocks.detectedOs = "unrecognized";

    render(<OnboardingChecklist />, { wrapper: WebFeatureFlagProvider });

    expect(screen.queryByText(WINDOWS_GAP_LINE)).toBeNull();
  });
});
